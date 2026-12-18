// Engrave the website's score studies directly from the downloadable Guitar Pro files.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importer, model, NotationElement, rendering, Settings, StaveProfile } from '@coderline/alphatab/core';
import { JSDOM } from 'jsdom';
import { WELCOME_SCORE_TIMING } from '@local-score/engine/welcome-score-info';

const output = join(import.meta.dirname, '../apps/website/public/works');
const fontDirectory = join(dirname(fileURLToPath(import.meta.resolve('@coderline/alphatab/core'))), 'font');
const [fontSource, fontLicense] = await Promise.all([
  readFile(join(fontDirectory, 'Bravura.svg'), 'utf8'), readFile(join(fontDirectory, 'Bravura-OFL.txt'), 'utf8'),
]);
const font = new JSDOM(fontSource, { contentType: 'image/svg+xml' }).window.document;
const glyphs = new Map(Array.from(font.querySelectorAll('glyph[unicode]'), glyph => [glyph.getAttribute('unicode'), glyph]));
const unitsPerEm = Number(font.querySelector('font-face').getAttribute('units-per-em'));
const defaultAdvance = Number(font.querySelector('font').getAttribute('horiz-adv-x'));
const ns = 'http://www.w3.org/2000/svg';

const excerpts = [
  { slug: 'watertower-last-train', start: 25, voice: '小号 · 远灯主题', profile: StaveProfile.Score },
];

function element(document, name, attributes = {}) {
  const node = document.createElementNS(ns, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

// alphaTab's SVG canvas emits positioned SMuFL text. Use the corresponding original
// Bravura outlines so an <img> displays those same glyphs without a separate webfont.
function outlineSymbols(fragment, defs, musicSize) {
  const document = fragment.ownerDocument;
  for (const text of fragment.querySelectorAll('g.at > text')) {
    const run = Array.from(text.textContent, char => {
      const glyph = glyphs.get(char);
      if (!glyph?.hasAttribute('d')) throw new Error(`Missing Bravura glyph U+${char.codePointAt(0).toString(16)}`);
      return { glyph, id: `g${char.codePointAt(0)}`, advance: Number(glyph.getAttribute('horiz-adv-x') ?? defaultAdvance) };
    });
    const percent = text.style.fontSize ? Number.parseFloat(text.style.fontSize) / 100 : 1;
    const scale = musicSize * percent / unitsPerEm;
    const group = element(document, 'g', { transform: `scale(${scale} -${scale})` });
    if (text.hasAttribute('fill')) group.setAttribute('fill', text.getAttribute('fill'));
    let x = text.getAttribute('text-anchor') === 'middle' ? -run.reduce((sum, glyph) => sum + glyph.advance, 0) / 2 : 0;
    for (const { glyph, id, advance } of run) {
      if (!defs.querySelector('#' + id)) defs.append(element(document, 'path', { id, d: glyph.getAttribute('d') }));
      group.append(element(document, 'use', { href: '#' + id, x }));
      x += advance;
    }
    text.replaceWith(group);
  }
}

const layouts = [
  { width: 420, barsPerRow: 2, suffix: '' },
  { width: 288, barsPerRow: 1, suffix: '-compact' },
];

function engrave(bytes, { slug, start, voice, profile, barCount = 2, displayPitch }, { width, barsPerRow, rowHeight }) {
  const settings = new Settings();
  settings.core.engine = 'svg';
  settings.core.enableLazyLoading = false;
  Object.assign(settings.display, { startBar: start, barCount, barsPerRow, padding: [8, 8], justifyLastSystem: true, staveProfile: profile });
  const resources = settings.display.resources;
  resources.barNumberColor = model.Color.fromJson('#81311e');
  resources.staffLineColor = model.Color.fromJson('#8c877b');
  if (rowHeight) {
    resources.barNumberColor = model.Color.fromJson('#176a59');
    resources.staffLineColor = model.Color.fromJson('#87918e');
    settings.notation.elements.set(NotationElement.EffectTempo, false);
    settings.notation.elements.set(NotationElement.EffectDynamics, false);
  }
  for (const name of ['ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic',
    'ScoreWordsAndMusic', 'ScoreCopyright', 'GuitarTuning', 'TrackNames', 'ChordDiagrams', 'EffectMarker']) {
    settings.notation.elements.set(NotationElement[name], false);
  }
  const score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  const track = score.tracks.find(item => item.name === voice);
  if (!track) throw new Error(`No track named "${voice}" in ${slug}`);
  if (displayPitch !== undefined) track.staves[0].displayTranspositionPitch = displayPitch;
  const renderer = new rendering.ScoreRenderer(settings);
  renderer.width = width;
  const document = new JSDOM('<svg xmlns="http://www.w3.org/2000/svg"/>', { contentType: 'image/svg+xml' }).window.document;
  const svg = document.documentElement;
  const metadata = element(document, 'metadata');
  metadata.textContent = `Guitar Pro SHA-256: ${createHash('sha256').update(bytes).digest('hex')}\n${voice} · bars ${start}–${start + barCount - 1}\n${fontLicense}`;
  const defs = element(document, 'defs');
  svg.append(metadata, defs);
  const renderedBars = new Set();
  renderer.partialRenderFinished.on(part => {
    // Equal-height rows let the player turn the page without loading a new image.
    let y = part.y;
    if (rowHeight) {
      if (part.firstMasterBarIndex < 0) return;
      if (part.height > rowHeight || part.lastMasterBarIndex - part.firstMasterBarIndex + 1 !== barsPerRow) {
        throw new Error(`Unexpected score row at bar ${part.firstMasterBarIndex + 1}`);
      }
      y = part.firstMasterBarIndex / barsPerRow * rowHeight + (rowHeight - part.height) / 2;
    }
    const page = new JSDOM(part.renderResult, { contentType: 'image/svg+xml' }).window.document;
    const group = element(document, 'g', { transform: `translate(${part.x} ${y})` });
    for (const child of page.documentElement.children) group.append(document.importNode(child, true));
    outlineSymbols(group, defs, resources.engravingSettings.musicFontSize);
    svg.append(group);
    if (part.firstMasterBarIndex >= 0) {
      for (let index = part.firstMasterBarIndex; index <= part.lastMasterBarIndex; index++) renderedBars.add(index);
    }
  });
  renderer.renderFinished.on(part => {
    const height = rowHeight ? rowHeight * barCount / barsPerRow : part.totalHeight;
    svg.setAttribute('viewBox', `0 0 ${part.totalWidth} ${height}`);
  });
  renderer.error.on(error => { throw error; });
  renderer.renderScore(score, [track.index]);
  if (renderedBars.size !== barCount || !renderedBars.has(start - 1) || !renderedBars.has(start + barCount - 2) || !svg.hasAttribute('viewBox')) {
    throw new Error(`Incomplete engraving for ${slug}`);
  }
  return { svg, bounds: renderer.boundsLookup };
}

export function engraveDemo(bytes) {
  const layout = { width: 464, rowHeight: 168, barsPerRow: 2 };
  const { measures } = WELCOME_SCORE_TIMING;
  const { svg, bounds } = engrave(bytes, {
    slug: 'daybreak-drive', start: 1, voice: '拨片贝斯 · Pick bass', profile: StaveProfile.ScoreTab, barCount: measures,
    // Use alphaTab's bass convention. Only the staff is written an octave above sounding pitch.
    displayPitch: -12,
  }, layout);
  // The first bar includes the clef and key signature. Half the image is not half the music.
  const bars = Array.from({ length: measures }, (_, index) => {
    const { x, w } = bounds.findMasterBarByIndex(index).visualBounds;
    // Snap both hit targets to the same barline even when bounds have fractional pixels.
    const last = (index + 1) % layout.barsPerRow === 0;
    const right = last ? x + w : bounds.findMasterBarByIndex(index + 1).visualBounds.x;
    return { left: Math.round(x), right: Math.round(right) };
  });
  return { svg: svg.outerHTML + '\n', map: JSON.stringify({ ...layout, bars }) + '\n' };
}

if (import.meta.main) {
  for (const excerpt of excerpts) {
    const bytes = await readFile(join(output, excerpt.slug + '.gp'));
    for (const layout of layouts) {
      const { svg } = engrave(bytes, excerpt, layout);
      await writeFile(join(output, excerpt.slug + '-score' + layout.suffix + '.svg'), svg.outerHTML + '\n');
      console.info(`${excerpt.slug}: ${excerpt.voice}, bars ${excerpt.start}–${excerpt.start + 1}, ${svg.getAttribute('viewBox')}`);
    }
  }
}

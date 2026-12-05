// Engrave two short passages directly from the Guitar Pro files served by the collection.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importer, model, NotationElement, rendering, Settings, StaveProfile } from '@coderline/alphatab/core';
import { JSDOM } from 'jsdom';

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
  { slug: 'stairwell-dust', start: 55, voice: '拨片贝斯 · 脚步', profile: StaveProfile.ScoreTab },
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

async function engrave({ slug, start, voice, profile }, { width, barsPerRow, suffix }) {
  const bytes = await readFile(join(output, slug + '.gp'));
  const settings = new Settings();
  settings.core.engine = 'svg';
  settings.core.enableLazyLoading = false;
  Object.assign(settings.display, { startBar: start, barCount: 2, barsPerRow, padding: [8, 8], justifyLastSystem: true, staveProfile: profile });
  const resources = settings.display.resources;
  resources.barNumberColor = model.Color.fromJson('#81311e');
  resources.staffLineColor = model.Color.fromJson('#8c877b');
  for (const name of ['ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic',
    'ScoreWordsAndMusic', 'ScoreCopyright', 'GuitarTuning', 'TrackNames', 'ChordDiagrams', 'EffectMarker']) {
    settings.notation.elements.set(NotationElement[name], false);
  }
  const score = importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  const track = score.tracks.find(item => item.name === voice);
  if (!track) throw new Error(`No track named "${voice}" in ${slug}`);
  const renderer = new rendering.ScoreRenderer(settings);
  renderer.width = width;
  const document = new JSDOM('<svg xmlns="http://www.w3.org/2000/svg"/>', { contentType: 'image/svg+xml' }).window.document;
  const svg = document.documentElement;
  const metadata = element(document, 'metadata');
  metadata.textContent = `Guitar Pro SHA-256: ${createHash('sha256').update(bytes).digest('hex')}\n${voice} · bars ${start}–${start + 1}\n${fontLicense}`;
  const defs = element(document, 'defs');
  svg.append(metadata, defs);
  const renderedBars = new Set();
  renderer.partialRenderFinished.on(part => {
    const page = new JSDOM(part.renderResult, { contentType: 'image/svg+xml' }).window.document;
    const group = element(document, 'g', { transform: `translate(${part.x} ${part.y})` });
    for (const child of page.documentElement.children) group.append(document.importNode(child, true));
    outlineSymbols(group, defs, resources.engravingSettings.musicFontSize);
    svg.append(group);
    if (part.firstMasterBarIndex >= 0) {
      for (let index = part.firstMasterBarIndex; index <= part.lastMasterBarIndex; index++) renderedBars.add(index);
    }
  });
  renderer.renderFinished.on(part => svg.setAttribute('viewBox', `0 0 ${part.totalWidth} ${part.totalHeight}`));
  renderer.error.on(error => { throw error; });
  renderer.renderScore(score, [track.index]);
  if (renderedBars.size !== 2 || !renderedBars.has(start - 1) || !renderedBars.has(start) || !svg.hasAttribute('viewBox')) {
    throw new Error(`Incomplete engraving for ${slug}`);
  }
  await writeFile(join(output, slug + '-score' + suffix + '.svg'), svg.outerHTML + '\n');
  console.info(`${slug}: ${voice}, bars ${start}–${start + 1}, ${svg.getAttribute('viewBox')}`);
}

for (const excerpt of excerpts) {
  for (const layout of layouts) await engrave(excerpt, layout);
}

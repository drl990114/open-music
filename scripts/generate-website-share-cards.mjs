// Run with Node 24 and Chrome or Chromium. Set CHROMIUM_PATH to override the browser executable.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { homeCopy } from '../apps/website/src/lib/home-copy.ts';
import { exampleTitles, works } from '../apps/website/src/lib/works.ts';

const publicDir = resolve(import.meta.dirname, '../apps/website/public');
const output = join(publicDir, 'share');
const width = 1200;
const height = 630;
const chrome = process.env.CHROMIUM_PATH ?? (
  process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chromium'
);

function asset(path) { return pathToFileURL(join(publicDir, path)).href; }
function fontFile(name, style = 'normal') {
  const root = dirname(fileURLToPath(import.meta.resolve(`@fontsource-variable/${name}/package.json`)));
  return pathToFileURL(join(root, 'files', `${name}-latin-standard-${style}.woff2`)).href;
}
function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function photo(path, className = '') { return `<img class="${className}" src="${asset(path)}" alt="">`; }
const brand = `<div class="brand">${photo('openmusic.svg')}OpenMusic</div>`;
const artwork = `<div class="record-art">
  <div class="record-disc"><div class="record-vinyl">${photo('art/vinyl-label.webp')}
    <div class="record-label daybreak-print">${photo('art/daybreak-live.webp')}
      <strong>${escape(exampleTitles.demo.en)}</strong><small>OpenMusic</small>
      <span class="record-catalog">OM–001 · STEREO</span>
    </div><div class="record-pin"></div>
  </div></div>
  <div class="arm-base"></div><div class="tonearm"></div></div>`;
const pages = [];
for (const locale of ['zh-CN', 'en']) {
  const language = locale === 'en' ? 'en' : 'zh';
  const copy = homeCopy[locale];
  const card = (id, content) => pages.push({ id: `${id}-${language}`, html: `<article lang="${locale}" class="${id}">${content}</article>` });

  const [first, second] = copy.title;
  card('home', `${brand}${artwork}<div class="home-copy"><p>${escape(copy.kicker)}</p>
    <h1>${escape(first)}<br><span>${escape(second)}</span></h1></div>`);

  card('works', `${brand}<div class="collection-copy"><h1>${escape(copy.collection)}</h1></div>
    <div class="covers">${works.map(work => photo(`works/${work.slug}.webp`)).join('')}</div>`);

  for (const work of works) {
    const note = work.notes[locale];
    card(work.slug, `${brand}${photo(`works/${work.slug}.webp`, 'cover')}
      <div class="track-copy"><h1>${escape(note.title)}</h1><p>${escape(note.genre)} <span>·</span> ${escape(work.duration)}</p></div>`);
  }
}

const css = `
  ${await readFile(join(publicDir, '../src/components/hero-recording.css'), 'utf8')}
  @font-face { font-family: Editorial; src: url('${fontFile('newsreader')}'); font-weight: 200 800; }
  @font-face { font-family: Editorial; src: url('${fontFile('newsreader', 'italic')}'); font-weight: 200 800; font-style: italic; }
  @font-face { font-family: EditorialSC; src: url('${asset('fonts/noto-serif-sc-editorial.woff2')}'); font-weight: 400 700; }
  @font-face { font-family: Inter; src: url('${fontFile('inter')}'); font-weight: 100 900; }
  :root { --font-sans: Inter, 'PingFang SC', sans-serif; --font-editorial: Editorial, EditorialSC, serif; --font-mono: monospace; }
  * { box-sizing: border-box; }
  html, body, h1, p { margin: 0; }
  article { width: ${width}px; height: ${height}px; position: relative; overflow: hidden; background: #101e22; color: #fff; font-family: var(--font-sans); }
  h1 { font: 550 90px/1.03 var(--font-sans); letter-spacing: -.053em; text-wrap: balance; }
  h1:lang(zh-CN) { font-size: 88px; line-height: 1.15; }
  p { color: #c6d9d3; font: 480 30px/1.3 var(--font-sans); }
  .brand { position: absolute; left: 51px; top: 43px; display: flex; align-items: center; gap: 8px; font: 650 40px/1 Inter, sans-serif; letter-spacing: -.065em; }
  .brand img { width: 53px; height: 53px; filter: invert(1); }
  .home-copy, .collection-copy, .track-copy { position: absolute; left: 57px; right: 54%; bottom: 57px; }
  .home { background: radial-gradient(ellipse 65% 130% at 84% 12%, #346752, #103e34 49%, transparent), #0a2822; color: #f7fbf5; }
  .home .record-art { position: absolute; width: 596px; top: 68px; left: 572px; animation: none; }
  .home .tonearm { background-image: url('${asset('art/tonearm.svg')}'); }
  .home-copy { left: 60px; right: 52%; bottom: 165px; }
  .home h1 { font: 430 82px/1.08 var(--font-editorial); letter-spacing: -.043em; white-space: nowrap; }
  .home h1:lang(zh-CN) { font-size: 92px; font-weight: 490; line-height: 1.21; letter-spacing: -.023em; }
  .home h1 span, .home p { color: #b7ebce; }
  .home h1:lang(en) span { font-style: italic; }
  .home p { font-size: 22px; font-weight: 520; letter-spacing: .018em; margin-bottom: 30px; }
  .collection-copy { right: 55%; bottom: 82px; }
  .covers { position: absolute; inset: 0 0 0 47%; }
  .covers img { position: absolute; width: 345px; height: 345px; object-fit: cover; }
  .covers img:first-child { top: 50px; left: 28px; }
  .covers img:last-child { bottom: 50px; right: 35px; border: 5px solid #101e22; }
  .cover { position: absolute; right: 0; top: 0; width: 627px; height: 630px; object-fit: cover; }
  .track-copy { right: 55%; bottom: 50px; }
  .track-copy h1 { font-size: 85px; }
  .track-copy h1:lang(zh-CN) { font-size: 84px; }
  .track-copy p { margin-top: 25px; font-size: 27px; }
  .track-copy p span { padding: 0 .16em; }
`;

const temp = await mkdtemp(join(tmpdir(), 'openmusic-share-cards-'));
try {
  const html = join(temp, 'cards.html');
  const sheet = join(temp, 'cards.png');
  await writeFile(html, `<!doctype html><meta charset="utf-8"><style>${css}</style>${pages.map(card => card.html).join('')}`);
  await promisify(execFile)(chrome, [
    '--headless', '--hide-scrollbars', '--disable-gpu', '--allow-file-access-from-files',
    '--force-device-scale-factor=1', '--virtual-time-budget=2500', `--user-data-dir=${join(temp, 'profile')}`,
    `--window-size=${width},${height * pages.length}`, `--screenshot=${sheet}`, pathToFileURL(html).href,
  ], { timeout: 30000 });
  const raster = await readFile(sheet);
  const size = await sharp(raster).metadata();
  if (size.width !== width || size.height !== height * pages.length) throw new Error('Unexpected browser image dimensions');
  await mkdir(output, { recursive: true });
  for (const [index, page] of pages.entries()) {
    await sharp(raster).extract({ left: 0, top: height * index, width, height })
      .jpeg({ quality: 88, mozjpeg: true }).toFile(join(output, page.id + '.jpg'));
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}

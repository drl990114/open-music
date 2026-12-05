// Run with Node 24 and Chrome or Chromium. Set CHROMIUM_PATH to override the browser executable.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { homeCopy } from '../apps/website/src/lib/home-copy.ts';
import { scoreWorks } from '../apps/website/src/lib/works.ts';

const publicDir = resolve(import.meta.dirname, '../apps/website/public');
const output = join(publicDir, 'share');
const width = 1200;
const height = 630;
const chrome = process.env.CHROMIUM_PATH ?? (
  process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chromium'
);

function asset(path) { return pathToFileURL(join(publicDir, path)).href; }
function fontFile(name) {
  const root = dirname(fileURLToPath(import.meta.resolve(`@fontsource-variable/${name}/package.json`)));
  return pathToFileURL(join(root, 'files', `${name}-latin-wght-normal.woff2`)).href;
}
function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function photo(path, className = '') { return `<img class="${className}" src="${asset(path)}" alt="">`; }
const brand = `<div class="brand">${photo('openmusic.svg')}OpenMusic</div>`;
const pages = [];
for (const locale of ['zh-CN', 'en']) {
  const language = locale === 'en' ? 'en' : 'zh';
  const copy = homeCopy[locale];
  const card = (id, content) => pages.push({ id: `${id}-${language}`, html: `<article lang="${locale}" class="${id}">${content}</article>` });

  card('home', `${photo('art/daybreak-panorama.webp', 'panorama')}<div class="shade"></div>
    ${brand}<div class="home-copy"><h1>${copy.title.map(escape).join('<br>')}</h1><p>${escape(copy.kicker)}</p></div>`);

  card('works', `${brand}<div class="collection-copy"><h1>${escape(copy.collection)}</h1></div>
    <div class="covers">${scoreWorks.map(work => photo(`works/${work.slug}.webp`)).join('')}</div>`);

  for (const work of scoreWorks) {
    const note = work.notes[locale];
    card(work.slug, `${brand}${photo(`works/${work.slug}.webp`, 'cover')}
      <div class="track-copy"><h1>${escape(note.title)}</h1><p>${escape(note.genre)} <span>·</span> ${escape(work.duration)}</p></div>`);
  }
}

const css = `
  @font-face { font-family: Editorial; src: url('${fontFile('newsreader')}'); font-weight: 200 800; }
  @font-face { font-family: EditorialSC; src: url('${asset('fonts/noto-serif-sc-editorial.woff2')}'); font-weight: 400 700; }
  @font-face { font-family: Inter; src: url('${fontFile('inter')}'); font-weight: 100 900; }
  * { box-sizing: border-box; }
  html, body, h1, p { margin: 0; }
  article { width: ${width}px; height: ${height}px; position: relative; overflow: hidden; background: #211b1d; color: #f7f2e7; }
  h1 { font: 475 98px/.99 Editorial, EditorialSC, serif; letter-spacing: -.053em; text-wrap: balance; }
  h1:lang(zh-CN) { font-family: EditorialSC, serif; font-size: 88px; font-weight: 580; line-height: 1.19; }
  p { color: #d8cbbc; font: 480 30px/1.3 Inter, EditorialSC, sans-serif; }
  .brand { position: absolute; left: 51px; top: 43px; display: flex; align-items: center; gap: 8px; font: 650 40px/1 Inter, sans-serif; letter-spacing: -.065em; }
  .brand img { width: 53px; height: 53px; filter: invert(1); }
  .panorama, .shade { position: absolute; width: 100%; height: 100%; inset: 0; }
  .panorama { object-fit: cover; object-position: 76% center; }
  .shade { background: linear-gradient(90deg, rgba(18,15,17,.73), rgba(18,15,17,.48) 42%, rgba(18,15,17,.04) 79%); }
  .home-copy, .collection-copy, .track-copy { position: absolute; left: 57px; right: 54%; bottom: 57px; }
  .home-copy { right: 41%; }
  .home h1 { font-size: 110px; }
  .home h1:lang(zh-CN) { font-size: 100px; }
  .home p { margin-top: 21px; color: #f0e5d1; }
  .works { background: #ede8dc; color: #261f22; }
  .works .brand img { filter: none; }
  .collection-copy { right: 55%; bottom: 82px; }
  .covers { position: absolute; inset: 0 0 0 47%; border-left: 1px solid #b9aea1; }
  .covers img { position: absolute; width: 345px; height: 345px; object-fit: cover; }
  .covers img:first-child { top: 50px; left: 28px; }
  .covers img:last-child { bottom: 50px; right: 35px; border: 5px solid #ede8dc; }
  .cover { position: absolute; right: 0; top: 0; width: 627px; height: 630px; object-fit: cover; }
  .track-copy { right: 55%; bottom: 50px; }
  .track-copy h1 { font-size: 85px; }
  .track-copy h1:lang(zh-CN) { font-size: 84px; }
  .watertower-last-train:lang(en) h1 { font-size: 74px; }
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

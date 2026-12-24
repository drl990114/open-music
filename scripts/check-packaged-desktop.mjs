import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { bundledSoundfont, matchesAsset } from './prepare-soundfonts.mjs';

// These resources live outside app.asar. Most are fetched only on playback.
export async function checkPlayerAssets(resources) {
  const assets = join(resources, 'assets');
  const source = join(import.meta.dirname, '..', 'public');
  function checkFile(path) {
    const file = readFileSync(join(assets, path));
    assert.ok(file.length && file.equals(readFileSync(join(source, path))), `Unexpected packaged asset: ${path}`);
    return file;
  }
  checkFile('assets/Bravura.woff2');
  checkFile('branding/openmusic.png');
  const recorded = JSON.parse(readFileSync(bundledSoundfont.manifestPath, 'utf8'));
  const { fonts } = JSON.parse(checkFile('soundfont/freepats/source.json'));
  const { samples } = JSON.parse(checkFile('audio/count-in/source.json'));
  const banks = [
    { ...recorded, path: `soundfont/recorded-gm/${recorded.filename}` },
    ...fonts,
    ...samples.map(sample => ({ ...sample, path: `audio/count-in/${sample.file}` })),
  ];
  for (const { path, bytes, sha256 } of banks)
    assert.ok(await matchesAsset(join(assets, path), bytes, sha256), `Missing or damaged packaged asset: ${path}`);
}

export async function checkPackagedDesktop({ executablePath, cwd, env, version }) {
  const profile = join(cwd, 'desktop profile');
  mkdirSync(profile);
  const desktop = await electron.launch({
    executablePath, cwd, env, timeout: 30_000,
    // Keep the automatic update check offline during first launch.
    args: [`--user-data-dir=${profile}`, '--proxy-server=http://127.0.0.1:1'],
  });
  try {
    const runtime = await desktop.evaluate(({ app }) => ({
      packaged: app.isPackaged, version: app.getVersion(), profile: app.getPath('userData'),
    }));
    assert.equal(runtime.packaged, true);
    assert.equal(runtime.version, version);
    assert.equal(realpathSync(runtime.profile), realpathSync(profile));

    const page = await desktop.firstWindow({ timeout: 30_000 });
    page.setDefaultTimeout(30_000);
    await page.waitForURL('openmusic://app/');
    // A visible window alone does not exercise the preload bridge, project
    // database, lazy player chunks or the first notation render.
    await page.locator('.om-workspace .score-fragment svg').first().waitFor({ state: 'visible' });
    const library = await page.evaluate(async () => {
      const settings = await window.openMusic.invoke('settings.get');
      const projects = await window.openMusic.invoke('projects.list');
      return {
        directory: settings.projectsDirectory, language: settings.language,
        demos: projects.filter(project => project.builtinDemo).map(project => project.title),
      };
    });
    assert.equal(realpathSync(library.directory), realpathSync(join(profile, 'projects')));
    assert.deepEqual(library.demos, ['破晓']);
    assert.equal(await page.locator('.om-project-heading h1').textContent(), library.language === 'en' ? 'Daybreak' : '破晓');
    console.log('Packaged desktop opened Daybreak and rendered the example score.');
  } finally {
    await desktop.close();
  }
}

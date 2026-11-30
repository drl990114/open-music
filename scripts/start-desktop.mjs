import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');

if (process.platform === 'darwin' && !process.env.ELECTRON_EXEC_PATH) {
  const electron = require('electron');
  const source = resolve(electron, '../../..');
  const sourcePlist = join(source, 'Contents', 'Info.plist');
  const icon = join(root, 'build', 'openmusic.icns');
  const productName = require('../package.json').build.productName;
  const executable = join('Contents', 'MacOS', basename(electron));
  const cacheKey = createHash('sha256')
    // Invalidate old copies when the branding recipe changes, not just its inputs.
    .update(readFileSync(new URL(import.meta.url)))
    .update(process.arch)
    .update(electron)
    .update(String(statSync(electron).mtimeMs))
    .update(readFileSync(sourcePlist))
    .update(readFileSync(icon))
    .update(productName)
    .digest('hex').slice(0, 16);
  const cache = join(root, '.cache', 'electron-dev', cacheKey);
  const bundle = join(cache, `${productName}.app`);
  const brandedElectron = join(bundle, executable);

  if (!existsSync(brandedElectron)) {
    mkdirSync(cache, { recursive: true });
    const staging = mkdtempSync(join(cache, '.prepare-'));
    const stagedApp = join(staging, `${productName}.app`);
    try {
      execFileSync('/bin/cp', ['-cR', source, stagedApp]);
      const contents = join(stagedApp, 'Contents');
      const plist = join(contents, 'Info.plist');
      // macOS uses CFBundleName for the application menu. Electron 45 checks
      // its original Electron Helper names first, so those bundles stay intact.
      execFileSync('/usr/bin/plutil', ['-replace', 'CFBundleName', '-string', productName, plist]);
      execFileSync('/usr/bin/plutil', ['-replace', 'CFBundleDisplayName', '-string', productName, plist]);
      execFileSync('/usr/bin/plutil', ['-replace', 'CFBundleIconFile', '-string', 'openmusic.icns', plist]);
      copyFileSync(icon, join(contents, 'Resources', 'openmusic.icns'));
      try {
        renameSync(stagedApp, bundle);
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) || !existsSync(brandedElectron)) throw error;
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  process.env.ELECTRON_EXEC_PATH = brandedElectron;
}

const electronVite = dirname(require.resolve('electron-vite/package.json'));
const cli = join(electronVite, 'bin', 'electron-vite.js');
process.argv[1] = cli;
await import(pathToFileURL(cli).href);

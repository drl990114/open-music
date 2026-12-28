import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { extractFile } from '@electron/asar';
import { checkArchiveDependencies, checkPackagedRuntime } from './packaged-dependencies.ts';
import { checkPackagedDesktop, checkPlayerAssets } from './check-packaged-desktop.mjs';
import { sparkleFeedName } from './sparkle-feed.mjs';

const root = resolve(import.meta.dirname, '..');
const { build, version, dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const layouts = {
  darwin: {
    app: join(process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${build.productName}.app`),
    resources: join('Contents', 'Resources'),
    runtime: join('Contents', 'MacOS', build.productName),
  },
  win32: { app: 'win-unpacked', resources: 'resources', runtime: `${build.productName}.exe` },
  linux: { app: 'linux-unpacked', resources: 'resources', runtime: 'openmusic-desktop' },
};
const layout = layouts[process.platform];
assert.ok(layout, `Unsupported release platform: ${process.platform}`);

const temporary = mkdtempSync(join(tmpdir(), 'OpenMusic check '));
try {
  // Relocate the whole app so missing runtime dependencies cannot resolve from
  // the checkout's node_modules. Preserve relative framework symlinks on macOS.
  const app = join(temporary, basename(layout.app));
  const resources = join(app, layout.resources);
  cpSync(join(root, build.directories.output, layout.app), app, {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
  });
  checkArchiveDependencies(join(resources, 'app.asar'), dependencies);
  checkPackagedRuntime(resources);
  const expectSparkle = process.platform === 'darwin' && !!process.env.SPARKLE_PUBLIC_KEY;
  if (expectSparkle) {
    const contents = join(app, 'Contents');
    const feed = `https://github.com/${process.env.UPDATE_REPOSITORY}/releases/latest/download/${sparkleFeedName(process.arch)}`;
    const manifest = JSON.parse(extractFile(join(resources, 'app.asar'), 'package.json').toString('utf8'));
    const info = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', join(contents, 'Info.plist')], { encoding: 'utf8' }));
    assert.equal(info.CFBundleVersion, version);
    assert.equal(info.SUPublicEDKey, process.env.SPARKLE_PUBLIC_KEY);
    assert.equal(info.SUFeedURL, feed);
    assert.equal(info.SURequireSignedFeed, true);
    assert.equal(info.SUVerifyUpdateBeforeExtraction, true);
    assert.equal(manifest.openMusicUpdates?.sparkleFeed, feed);
    assert.ok(statSync(join(contents, 'Frameworks/Sparkle.framework/Sparkle')).isFile());
    assert.ok(statSync(join(resources, 'app.asar.unpacked/node_modules/electron-sparkle-updater/native/build/Release/sparkle_bridge.node')).isFile());
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  }
  await checkPlayerAssets(resources);

  // Isolate the application's managed CLI launcher, project library and caches.
  const home = join(temporary, 'home');
  mkdirSync(home);
  const env = { ...process.env, HOME: home, CFFIXED_USER_HOME: home, USERPROFILE: home,
    APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home };
  for (const key of ['NODE_PATH', 'NODE_OPTIONS', 'ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'APPIMAGE', 'MUSIC_DATA_DIR'])
    delete env[key];
  const executablePath = join(app, layout.runtime);
  // CLI exports do not load the desktop service or its SQLite checkpointer.
  const probe = join(temporary, 'check-packaged-backend.mjs');
  copyFileSync(join(import.meta.dirname, 'check-packaged-backend.mjs'), probe);
  execFileSync(executablePath, [probe, resources], {
    cwd: temporary, env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 30_000, stdio: 'inherit',
  });
  await checkPackagedDesktop({ executablePath, cwd: temporary, env, version, expectSparkle });

  const cwd = join(temporary, 'score project');
  mkdirSync(cwd);
  copyFileSync(join(root, 'public/sample/stairwell-dust/song.json'), join(cwd, 'input score.json'));

  function run(...args) {
    const options = { cwd, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'inherit'] };
    if (process.platform === 'win32') {
      const launcher = join(resources, 'bin', 'openmusic.cmd');
      const command = [launcher, ...args].map(arg => `"${arg}"`).join(' ');
      return execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`],
        { ...options, windowsVerbatimArguments: true }).trim();
    }
    const launcher = process.platform === 'linux' ? join(app, 'openmusic') : join(resources, 'bin', 'openmusic');
    return execFileSync(launcher, args, options).trim();
  }

  const doctor = JSON.parse(run('doctor', '--json'));
  assert.equal(doctor.name, 'openmusic');
  assert.equal(doctor.runtime, 'desktop');
  assert.equal(doctor.version, version);
  assert.equal(doctor.apiVersion, 1);
  assert.ok(doctor.commands.includes('export'));
  const skillPath = run('skill-path');
  assert.ok(isAbsolute(skillPath));
  assert.equal(realpathSync(skillPath), realpathSync(doctor.skillPath));
  assert.match(readFileSync(join(skillPath, 'SKILL.md'), 'utf8'), /^name: open-music$/m);
  assert.ok(statSync(join(skillPath, 'references', 'score-cli.md')).isFile());

  // status loads the separate generation service and opens the checkpoint
  // database without calling a model or reading the user's credentials.
  const id = '00000000-0000-4000-8000-000000000001';
  const runDirectory = join(cwd, 'data', 'runs', id);
  mkdirSync(runDirectory, { recursive: true });
  writeFileSync(join(runDirectory, 'run.json'), JSON.stringify({ id, version: 1, status: 'completed' }));
  const status = JSON.parse(run('status', id, '--data-dir', 'data'));
  assert.equal(status.id, id);
  assert.equal(status.status, 'completed');
  assert.ok(statSync(join(cwd, 'data', 'checkpoints.sqlite')).isFile());

  const result = JSON.parse(run('export', '--input', 'input score.json', '--format', 'midi', '--output', 'output score.mid'));
  const midi = readFileSync(join(cwd, 'output score.mid'));
  assert.equal(result.bytes, midi.length);
  assert.equal(midi.toString('ascii', 0, 4), 'MThd');
  assert.equal(midi.readUInt32BE(4), 6);
  assert.equal(midi.toString('ascii', 14, 18), 'MTrk');
  console.log(`Packaged CLI ${version} passed on ${process.platform}-${process.arch}: skill and ${midi.length}-byte MIDI verified.`);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

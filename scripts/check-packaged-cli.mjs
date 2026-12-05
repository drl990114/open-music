import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const { build, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const layouts = {
  darwin: {
    app: join(process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${build.productName}.app`),
    resources: join('Contents', 'Resources'),
  },
  win32: { app: 'win-unpacked', resources: 'resources' },
  linux: { app: 'linux-unpacked', resources: 'resources' },
};
const layout = layouts[process.platform];
assert.ok(layout, `Unsupported release platform: ${process.platform}`);

const temporary = mkdtempSync(join(tmpdir(), 'OpenMusic CLI '));
try {
  // Relocate the whole app so missing runtime dependencies cannot resolve from
  // the checkout's node_modules. Preserve relative framework symlinks on macOS.
  const app = join(temporary, basename(layout.app));
  const resources = join(app, layout.resources);
  cpSync(join(root, build.directories.output, layout.app), app, {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
  });
  assert.ok(statSync(join(resources, 'app.asar')).isFile());
  const cwd = join(temporary, 'score project');
  mkdirSync(cwd);
  copyFileSync(join(root, 'public/sample/stairwell-dust/song.json'), join(cwd, 'input score.json'));

  function run(...args) {
    const options = { cwd, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'inherit'] };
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

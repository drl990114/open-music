import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, win32 } from 'node:path';
import { finished } from 'node:stream/promises';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { cliLauncher, installCliLauncher, packagedSkillPath } from '../apps/desktop/src/main/cli-launcher';
import manifest from '../package.json';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const temporary: string[] = [];
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "OpenMusic user's CLI "));
  temporary.push(directory);
  return directory;
}
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

it.skipIf(process.platform === 'win32')('preserves argv through a user launcher, repairs a moved app and protects unrelated commands', async () => {
  const home = await fixture();
  const options = { home, executable: '/runtime', resourcesPath: home, platform: 'darwin' as const };
  const launcher = cliLauncher(options).path;
  const command = join(home, 'bin', 'openmusic');
  await mkdir(dirname(command));
  await writeFile(command, '#!/bin/sh\nprintf "%s\\n" "$@"\nexit 17\n', { mode: 0o755 });
  await installCliLauncher(options);
  await expect(run(launcher, ['argument with spaces', "it's literal", '$variable'])).rejects.toMatchObject({
    code: 17, stdout: "argument with spaces\nit's literal\n$variable\n",
  });
  await installCliLauncher({ ...options, resourcesPath: '/Applications/Moved.app/Contents/Resources' });
  expect(await readFile(launcher, 'utf8')).toContain('/Applications/Moved.app/Contents/Resources/bin/openmusic');
  await writeFile(launcher, '#!/bin/sh\n# user command');
  await installCliLauncher(options);
  expect(await readFile(launcher, 'utf8')).toBe('#!/bin/sh\n# user command');
  await rm(launcher);
  await symlink(command, launcher);
  await installCliLauncher(options);
  expect(await readFile(launcher, 'utf8')).toContain('exit 17');
});

it('invokes the Windows runtime directly and escapes percent signs in installation paths', () => {
  const options = { home: 'C:\\Users\\Me', executable: 'D:\\Music %Tools%!\\OpenMusic.exe',
    resourcesPath: 'D:\\Music %Tools%!\\resources', platform: 'win32' as const, localAppData: 'E:\\Local Data' };
  const launcher = cliLauncher(options);
  expect(launcher.path).toBe(win32.join('E:\\Local Data', 'OpenMusic', 'bin', 'openmusic.cmd'));
  expect(launcher.command).toContain('setlocal DisableDelayedExpansion');
  expect(launcher.command).toContain('"D:\\Music %%Tools%%!\\OpenMusic.exe" "D:\\Music %%Tools%%!\\resources\\app.asar\\out\\main\\cli.js" %*');
});

it('keeps a complete skill directory readable after the AppImage mount disappears', async () => {
  const directory = await fixture();
  const mounted = join(directory, 'mount', 'resources');
  const source = join(mounted, 'skills', 'open-music');
  await mkdir(join(source, 'references'), { recursive: true });
  await writeFile(join(source, 'SKILL.md'), 'skill');
  await writeFile(join(source, 'references', 'guide.md'), 'guide');
  vi.stubEnv('XDG_DATA_HOME', join(directory, 'data'));
  vi.stubEnv('APPIMAGE', join(directory, 'OpenMusic.AppImage'));
  const paths = await Promise.all([packagedSkillPath(mounted, '1.0.0', 'linux'), packagedSkillPath(mounted, '1.0.0', 'linux')]);
  expect(paths[0]).toBe(paths[1]);
  expect(paths[0]).toBe(join(directory, 'data', 'openmusic', 'skills', '1.0.0', 'open-music'));
  expect(await packagedSkillPath(mounted, '1.0.0', 'darwin')).toBe(source);
  const options = { resourcesPath: mounted, home: directory, executable: '/mount/openmusic-desktop',
    appImage: process.env.APPIMAGE, platform: 'linux' as const };
  expect(cliLauncher(options).command).toContain('OPENMUSIC_CLI=1 exec');
  expect(cliLauncher(options).command).not.toContain(mounted);
  await rm(mounted, { recursive: true });
  expect(await readFile(join(paths[0], 'references', 'guide.md'), 'utf8')).toBe('guide');
});

it.skipIf(process.platform === 'win32')('routes Linux desktop arguments and headless commands through the original package entry', async () => {
  const directory = await fixture();
  await mkdir(join(directory, 'resources', 'bin'), { recursive: true });
  await copyFile(join(root, 'assets', 'cli', 'bin', 'openmusic'), join(directory, 'resources', 'bin', 'openmusic'));
  await writeFile(join(directory, 'openmusic'), '#!/bin/sh\nprintf "%s\\n" "${ELECTRON_RUN_AS_NODE:-gui}" "$@"', { mode: 0o755 });
  const { default: afterPack } = await import(resolve(root, manifest.build.afterPack));
  await afterPack({ electronPlatformName: 'linux', appOutDir: directory, packager: { executableName: 'openmusic' } });
  const executable = join(directory, 'system-link');
  await symlink(join(directory, 'openmusic'), executable);
  const cli = await run(executable, ['--no-sandbox', 'doctor', '--json']);
  expect(cli.stdout.split('\n')).toEqual(['1', expect.stringMatching(/\/app\.asar\/out\/main\/cli\.js$/), 'doctor', '--json', '']);
  const desktop = await run(executable, ['--no-sandbox', '/tmp/score.gp']);
  expect(desktop.stdout).toBe('gui\n--no-sandbox\n/tmp/score.gp\n');
});

// Optional native runtime for a disposable ASAR fixture. The release smoke
// suite separately runs the actual OpenMusic CLI from each packaged bundle.
it.skipIf(process.platform !== 'darwin' || !process.env.OPENMUSIC_TEST_ELECTRON)('runs an ESM entry in ASAR through the macOS launcher and Electron Node mode', async () => {
  const app = join(await fixture(), 'OpenMusic.app', 'Contents');
  const resources = join(app, 'Resources');
  const source = join(app, 'fixture');
  await mkdir(join(resources, 'bin'), { recursive: true });
  await mkdir(join(app, 'MacOS'));
  await mkdir(join(source, 'out', 'main'), { recursive: true });
  await symlink(process.env.OPENMUSIC_TEST_ELECTRON!, join(app, 'MacOS', 'OpenMusic'));
  const launcher = join(resources, 'bin', 'openmusic');
  await copyFile(join(root, 'assets', 'cli', 'bin', 'openmusic'), launcher);
  await writeFile(join(source, 'package.json'), '{"type":"module","version":"1.2.3"}');
  await writeFile(join(source, 'out', 'main', 'cli.js'), `
    import { readFileSync } from 'node:fs';
    const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    console.log(JSON.stringify({ version: manifest.version, args: process.argv.slice(2) }));
  `);
  const { createPackage } = await import('@electron/asar');
  await finished(await createPackage(source, join(resources, 'app.asar')));
  const result = await run(launcher, ['doctor', '--json', 'two words']);
  expect(JSON.parse(result.stdout)).toEqual({ version: '1.2.3', args: ['doctor', '--json', 'two words'] });
});

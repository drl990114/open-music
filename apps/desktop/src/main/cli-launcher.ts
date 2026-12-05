import { randomUUID } from 'node:crypto';
import { access, chmod, cp, link, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, win32 } from 'node:path';

const marker = 'OpenMusic managed CLI launcher';
const shellQuote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

interface LauncherOptions {
  resourcesPath: string;
  executable: string;
  home: string;
  platform: NodeJS.Platform;
  appImage?: string;
  localAppData?: string;
}

export function cliLauncher(options: LauncherOptions) {
  const { platform, resourcesPath, home } = options;
  if (platform === 'win32') {
    const directory = options.localAppData || win32.join(home, 'AppData', 'Local');
    const batchQuote = (path: string) => '"' + path.replaceAll('%', '%%') + '"';
    const cli = win32.join(resourcesPath, 'app.asar', 'out', 'main', 'cli.js');
    return {
      path: win32.join(directory, 'OpenMusic', 'bin', 'openmusic.cmd'),
      header: `@echo off\r\nrem ${marker}\r\n`,
      command: `setlocal DisableDelayedExpansion\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n${batchQuote(options.executable)} ${batchQuote(cli)} %*\r\nexit /b %errorlevel%\r\n`,
    };
  }
  const appImage = platform === 'linux' && options.appImage && isAbsolute(options.appImage) ? options.appImage : undefined;
  const executable = appImage ?? join(resourcesPath, 'bin', 'openmusic');
  return {
    path: join(home, '.local', 'bin', 'openmusic'),
    header: `#!/bin/sh\n# ${marker}\n`,
    command: `${appImage ? 'OPENMUSIC_CLI=1 ' : ''}exec ${shellQuote(executable)} "$@"\n`,
  };
}

// A launcher must never point into the temporary AppImage mount after exit.
// Preserve any unrelated file or symlink already installed under this name.
export async function installCliLauncher(options: LauncherOptions) {
  const { path, header, command } = cliLauncher(options);
  const content = header + command;
  let exists = false;
  try {
    if (!(await lstat(path)).isFile()) return;
    const previous = await readFile(path, 'utf8');
    if (!previous.startsWith(header)) return;
    if (previous === content) {
      if (options.platform !== 'win32') await chmod(path, 0o755);
      return;
    }
    exists = true;
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content, { flag: 'wx', mode: 0o755 });
    if (exists) await rename(temporary, path);
    else await link(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function packagedSkillPath(resourcesPath: string, version: string, platform = process.platform) {
  const source = join(resourcesPath, 'skills', 'open-music');
  await access(join(source, 'SKILL.md'));
  if (platform !== 'linux' || !isAbsolute(process.env.APPIMAGE || '')) return source;

  // AppImage unmounts on exit. Publish a complete version, even if two agents
  // request it at the same time, so they can use the returned path afterwards.
  const dataHome = process.env.XDG_DATA_HOME;
  const base = dataHome && isAbsolute(dataHome) ? dataHome : join(homedir(), '.local', 'share');
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(version)) throw new Error('Invalid OpenMusic version');
  const parent = join(base, 'openmusic', 'skills', version);
  const target = join(parent, 'open-music');
  const installedSkill = join(target, 'SKILL.md');
  try {
    await access(installedSkill);
    return target;
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(join(parent, '.install-'));
  try {
    await cp(source, temporary, { recursive: true });
    try {
      await rename(temporary, target);
    } catch (error) {
      // A concurrent installer may have published the directory first.
      try {
        await access(installedSkill);
      } catch {
        throw error;
      }
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return target;
}

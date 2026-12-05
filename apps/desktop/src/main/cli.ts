import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { runOpenMusicCli, reportCliError, version } from '@local-score/music-generation-node/cli';
import { packagedSkillPath } from './cli-launcher.ts';

const home = homedir();
const xdgData = process.env.XDG_DATA_HOME;
const dataRoot = process.platform === 'win32'
  ? join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'OpenMusic')
  : process.platform === 'darwin'
    ? join(home, 'Library', 'Application Support', 'OpenMusic')
    : join(xdgData && isAbsolute(xdgData) ? xdgData : join(home, '.local', 'share'), 'openmusic');

// This entry lives at Resources/app.asar/out/main/cli.js, including in Node mode.
const resources = resolve(import.meta.dirname, '../../..');
runOpenMusicCli(process.argv.slice(2), {
  runtime: 'desktop',
  skillPath: () => packagedSkillPath(resources, version),
  defaultDataDirectory: join(dataRoot, 'cli', 'music-generation'),
}).catch(reportCliError);

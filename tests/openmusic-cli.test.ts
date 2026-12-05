import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import manifest from '../package.json';
import { scoreFixture } from './score-fixture';

const root = resolve(import.meta.dirname, '..');
const entry = join(root, 'packages/music-generation-node/src/cli.ts');
const exec = promisify(execFile);
let workspace: string;

beforeEach(async () => { workspace = await realpath(await mkdtemp(join(tmpdir(), 'openmusic cli '))); });
afterEach(async () => { await rm(workspace, { recursive: true, force: true }); });

async function cli(...args: string[]) {
  const result = await exec(process.execPath, [entry, ...args], { cwd: workspace });
  return result.stdout.trim();
}

it('reports the CLI contract and installable skill from outside the checkout without creating a workspace', async () => {
  const [version, doctor, path, styles] = await Promise.all([
    cli('--version'), cli('doctor', '--json'), cli('skill-path'), cli('styles'),
  ]);
  expect(version).toBe(manifest.version);
  expect(JSON.parse(doctor)).toMatchObject({
    name: 'openmusic', runtime: 'source', apiVersion: 1, version, skillPath: path,
    commands: expect.arrayContaining(['skill-path', 'styles', 'export', 'generate', 'check-revision']),
  });
  expect(await readFile(join(path, 'SKILL.md'), 'utf8')).toMatch(/^name: open-music$/m);
  expect(JSON.parse(styles).styles.length).toBeGreaterThan(0);
  expect(await readdir(workspace)).toEqual([]);
});

it('exports a score to MIDI and preserves existing files on retry', async () => {
  const input = 'my score.json';
  const output = 'my export.mid';
  await writeFile(join(workspace, input), JSON.stringify(scoreFixture()));
  const args = ['export', '--input', input, '--format', 'midi', '--output', output];
  const metadata = JSON.parse(await cli(...args));
  const midi = await readFile(join(workspace, output));
  expect(midi.subarray(0, 4).toString('ascii')).toBe('MThd');
  expect(metadata).toMatchObject({ output: join(workspace, output), bytes: midi.length, warnings: expect.any(Array) });
  await writeFile(join(workspace, output), 'existing');
  await expect(cli(...args)).rejects.toMatchObject({ code: 1, stdout: '' });
  expect(await readFile(join(workspace, output), 'utf8')).toBe('existing');
  expect((await readdir(workspace)).sort()).toEqual([output, input].sort());
});

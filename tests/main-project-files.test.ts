import { mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectFileOperations, trashProjectDirectory } from '../apps/desktop/src/main/project-files';

const roots: string[] = [];
const id = '33333333-3333-4333-8333-333333333333';
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-trash-')); roots.push(root);
  const directory = join(root, `作品-${id}.openmusic`);
  await mkdir(directory);
  await writeFile(join(directory, 'project.json'), JSON.stringify({ id }));
  await writeFile(join(directory, 'project.sqlite'), 'owned project');
  return { root, directory };
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe('privileged project trash boundary', () => {
  it('moves only the managed directory through the supplied trash service and preserves the downloaded original', async () => {
    const { root, directory } = await fixture();
    const original = join(root, 'original.gp4'); await writeFile(original, 'source');
    const destination = join(root, 'simulated-trash');
    const trash = vi.fn((path: string) => rename(path, destination));
    await trashProjectDirectory(directory, trash);
    expect(trash).toHaveBeenCalledWith(directory);
    expect(await readFile(original, 'utf8')).toBe('source');
    expect(await readFile(join(destination, 'project.sqlite'), 'utf8')).toBe('owned project');
  });
  it('never falls back to permanent deletion if the operating system trash is unavailable', async () => {
    const { directory } = await fixture();
    await expect(trashProjectDirectory(directory, async () => { throw new Error('Trash unavailable'); })).rejects.toThrow('Trash unavailable');
    expect(await readFile(join(directory, 'project.sqlite'), 'utf8')).toBe('owned project');
  });
  it('rejects arbitrary paths and invalid project identities before invoking the trash service', async () => {
    const { root, directory } = await fixture(); const trash = vi.fn();
    await expect(trashProjectDirectory('.', trash)).rejects.toThrow('绝对路径');
    await expect(trashProjectDirectory(root, trash)).rejects.toThrow('作品目录');
    await writeFile(join(directory, 'project.json'), JSON.stringify({ id: 'not-a-project' }));
    await expect(trashProjectDirectory(directory, trash)).rejects.toThrow('身份无效');
    expect(trash).not.toHaveBeenCalled();
  });
  it.skipIf(process.platform === 'win32')('rejects a symlink instead of deleting its target', async () => {
    const { root, directory } = await fixture(); const trash = vi.fn();
    const link = join(root, 'shortcut.openmusic'); await symlink(directory, link);
    await expect(trashProjectDirectory(link, trash)).rejects.toThrow('身份无效');
    expect(trash).not.toHaveBeenCalled();
    expect(await readFile(join(directory, 'project.sqlite'), 'utf8')).toBe('owned project');
  });
});

describe('project deletion and external export delivery', () => {
  it('blocks deletion throughout file delivery and releases the gate after failure', async () => {
    const gate = new ProjectFileOperations(); let fail!: (error: Error) => void;
    const delivery = gate.export(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    const deletion = vi.fn(async () => {});
    await expect(gate.delete(deletion)).rejects.toThrow('导出完成');
    expect(deletion).not.toHaveBeenCalled();
    fail(new Error('Copy failed')); await expect(delivery).rejects.toThrow('Copy failed');
    await gate.delete(deletion); expect(deletion).toHaveBeenCalledOnce();
  });
  it('rejects duplicate deletes and export attempts until the trash operation finishes', async () => {
    const gate = new ProjectFileOperations(); let done!: () => void;
    const deletion = gate.delete(() => new Promise<void>(resolve => { done = resolve; }));
    await expect(gate.delete(async () => {})).rejects.toThrow('删除或导出完成');
    await expect(gate.export(async () => {})).rejects.toThrow('正在删除');
    done(); await deletion;
    expect(await gate.export(async () => 'delivered')).toBe('delivered');
  });
});

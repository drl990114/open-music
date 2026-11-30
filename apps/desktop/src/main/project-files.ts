import { lstat, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { requireAbsoluteDirectory } from '../shared/workspace-paths';

/** The privileged process accepts only an OpenMusic project directory. */
export async function trashProjectDirectory(directory: string, trashItem: (path: string) => Promise<void>) {
  const path = requireAbsoluteDirectory(directory);
  if (!basename(path).endsWith('.openmusic')) throw new Error('只能删除 OpenMusic 作品目录');
  const [folder, manifest, database] = await Promise.all([lstat(path), lstat(join(path, 'project.json')), lstat(join(path, 'project.sqlite'))]);
  if (!folder.isDirectory() || folder.isSymbolicLink() || !manifest.isFile() || manifest.isSymbolicLink() || !database.isFile() || database.isSymbolicLink()) throw new Error('作品目录身份无效，删除已停止');
  const project = JSON.parse(await readFile(join(path, 'project.json'), 'utf8')) as { id?: unknown };
  if (typeof project.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(project.id)) throw new Error('作品目录身份无效，删除已停止');
  await trashItem(path);
}

/** Export delivery holds a file outside the backend's operation lifetime. */
export class ProjectFileOperations {
  private exports = 0;
  private deleting = false;
  async export<T>(operation: () => Promise<T>): Promise<T> {
    if (this.deleting) throw new Error('正在删除作品，请稍后再导出');
    this.exports++;
    try { return await operation(); } finally { this.exports--; }
  }
  async delete(operation: () => Promise<void>): Promise<void> {
    if (this.deleting || this.exports) throw new Error('请等待当前删除或导出完成后再删除作品');
    this.deleting = true;
    try { await operation(); } finally { this.deleting = false; }
  }
}

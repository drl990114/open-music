import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AppSettings } from '../shared/contracts';
import { requireAbsoluteDirectory } from '../shared/workspace-paths';
import type { ProjectsDirectoryState } from '../backend/store';
import { atomicWrite } from './vault';

const schema = z.object({ projectsDirectory: z.string().min(1), theme: z.enum(['system', 'light', 'dark']), language: z.enum(['zh-CN', 'en']) });
/** Existing installations without settings retain the original Documents location. */
export async function defaultProjectsDirectory(dataRoot: string, legacyDirectory: () => string): Promise<string> {
  const root = requireAbsoluteDirectory(dataRoot);
  try {
    await stat(join(root, 'catalog.sqlite'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return join(root, 'projects');
  }
  return requireAbsoluteDirectory(legacyDirectory());
}

export async function readSettings(filename: string, defaultDirectory: () => string | Promise<string>, defaultLanguage: () => AppSettings['language'] = () => 'zh-CN'): Promise<AppSettings> {
  try {
    const saved = schema.parse(JSON.parse(await readFile(filename, 'utf8')));
    return { ...saved, projectsDirectory: requireAbsoluteDirectory(saved.projectsDirectory) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('设置文件无法读取；请检查应用数据目录中的 settings.json 和项目目录的绝对路径');
  }
  const initial: AppSettings = { projectsDirectory: requireAbsoluteDirectory(await defaultDirectory()), theme: 'system', language: defaultLanguage() };
  await atomicWrite(filename, initial);
  return initial;
}

interface SettingsStorage {
  save(settings: AppSettings): Promise<void>;
  changeDirectory(directory: string): Promise<ProjectsDirectoryState>;
  restoreDirectory(state: ProjectsDirectoryState): Promise<void>;
  commitDirectory(directory: string): void;
}

/** Settings, the running backend and its restart options must agree after a write. */
export class SettingsStore {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(public value: AppSettings, private readonly storage: SettingsStorage) {}
  private mutate(operation: () => Promise<void>) {
    const next = this.writes.then(operation);
    this.writes = next.catch(() => undefined);
    return next;
  }
  async settled() {
    let pending: Promise<unknown>;
    do { pending = this.writes; await pending; } while (pending !== this.writes);
  }
  update(input: Partial<Pick<AppSettings, 'theme' | 'language'>>) {
    return this.mutate(async () => {
      const next = { ...this.value, ...input };
      await this.storage.save(next);
      this.value = next;
    });
  }
  chooseDirectory(directory: string) {
    return this.mutate(async () => {
      const next = { ...this.value, projectsDirectory: requireAbsoluteDirectory(directory) };
      const previous = await this.storage.changeDirectory(next.projectsDirectory);
      try { await this.storage.save(next); }
      catch (error) {
        await this.storage.restoreDirectory(previous);
        throw error;
      }
      this.value = next;
      this.storage.commitDirectory(next.projectsDirectory);
    });
  }
}

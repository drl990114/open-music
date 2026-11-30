import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultProjectsDirectory, readSettings, SettingsStore } from '../apps/desktop/src/main/settings';
import type { AppSettings } from '../apps/desktop/src/shared/contracts';

const roots: string[] = [];
async function filename() {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-settings-')); roots.push(root);
  return join(root, 'settings.json');
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const initial: AppSettings = { projectsDirectory: resolve('/original'), theme: 'system', language: 'zh-CN' };
function fixture() {
  const storage = {
    save: vi.fn(async (_settings: AppSettings) => {}),
    changeDirectory: vi.fn(async (_directory: string) => ({ directory: initial.projectsDirectory, error: 'Previous directory is offline' })),
    restoreDirectory: vi.fn(async (_state: { directory: string; error?: string }) => {}),
    commitDirectory: vi.fn(),
  };
  return { storage, settings: new SettingsStore({ ...initial }, storage) };
}

describe('persisted workspace settings', () => {
  it('derives a fresh managed workspace from the system-provided data root without querying Documents', async () => {
    const file = await filename(), root = resolve(file, '..');
    const legacy = vi.fn(() => { throw new Error('Documents unavailable'); });
    expect(await defaultProjectsDirectory(root, legacy)).toBe(join(root, 'projects'));
    expect(legacy).not.toHaveBeenCalled();
  });
  it('keeps the legacy Documents location when a catalog predates settings', async () => {
    const file = await filename(), root = resolve(file, '..');
    await writeFile(join(root, 'catalog.sqlite'), 'existing catalog');
    expect(await defaultProjectsDirectory(root, () => initial.projectsDirectory)).toBe(initial.projectsDirectory);
    expect(await readSettings(file, () => defaultProjectsDirectory(root, () => initial.projectsDirectory))).toEqual(initial);
  });
  it('does not query a default path when a saved custom directory exists', async () => {
    const file = await filename(); await writeFile(file, JSON.stringify(initial));
    const fallback = vi.fn(() => { throw new Error('Documents unavailable'); });
    expect(await readSettings(file, fallback)).toEqual(initial);
    expect(fallback).not.toHaveBeenCalled();
  });
  it('persists the first chosen default so later launches retain it', async () => {
    const file = await filename();
    expect(await readSettings(file, () => initial.projectsDirectory)).toEqual(initial);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(initial);
    expect(await readSettings(file, () => resolve('/new-default'))).toEqual(initial);
  });
  it('uses the system language for fresh preferences and honors the saved language later', async () => {
    const file = await filename();
    const english = { ...initial, language: 'en' };
    expect(await readSettings(file, () => initial.projectsDirectory, () => 'en')).toEqual(english);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(english);
    const systemLanguage = vi.fn(() => 'zh-CN' as const);
    expect(await readSettings(file, () => initial.projectsDirectory, systemLanguage)).toEqual(english);
    expect(systemLanguage).not.toHaveBeenCalled();
  });
  it.each(['.', ' ', 'C:relative'])('preserves invalid saved data and refuses a cwd-relative path: %s', async directory => {
    const file = await filename(), contents = JSON.stringify({ ...initial, projectsDirectory: directory });
    await writeFile(file, contents);
    const fallback = vi.fn(() => initial.projectsDirectory);
    await expect(readSettings(file, fallback)).rejects.toThrow('绝对路径');
    expect(await readFile(file, 'utf8')).toBe(contents);
    expect(fallback).not.toHaveBeenCalled();
  });
  it('keeps corrupt JSON untouched instead of silently resetting the workspace', async () => {
    const file = await filename(); await writeFile(file, '{broken');
    await expect(readSettings(file, () => initial.projectsDirectory)).rejects.toThrow('settings.json');
    expect(await readFile(file, 'utf8')).toBe('{broken');
  });
});

describe('workspace switching', () => {
  it('restores backend state after a settings-write failure, including an offline previous directory', async () => {
    const { settings, storage } = fixture();
    storage.save.mockRejectedValueOnce(new Error('Disk full'));
    await expect(settings.chooseDirectory(resolve('/replacement'))).rejects.toThrow('Disk full');
    expect(storage.restoreDirectory).toHaveBeenCalledWith({ directory: initial.projectsDirectory, error: 'Previous directory is offline' });
    expect(settings.value).toEqual(initial);
    expect(storage.commitDirectory).not.toHaveBeenCalled();
    await settings.update({ language: 'en' });
    expect(settings.value).toEqual({ ...initial, language: 'en' });
  });
  it('does not save a new directory when preparation fails', async () => {
    const { settings, storage } = fixture();
    storage.changeDirectory.mockRejectedValueOnce(new Error('Read-only directory'));
    await expect(settings.chooseDirectory(resolve('/replacement'))).rejects.toThrow('Read-only');
    expect(settings.value).toEqual(initial);
    expect(storage.save).not.toHaveBeenCalled();
    expect(storage.commitDirectory).not.toHaveBeenCalled();
  });
  it('serializes concurrent preference and directory writes without losing either change', async () => {
    const { settings, storage } = fixture();
    let release!: () => void;
    storage.save.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
    const preference = settings.update({ theme: 'dark' });
    const directory = settings.chooseDirectory(resolve('/replacement'));
    await vi.waitFor(() => expect(storage.save).toHaveBeenCalledOnce());
    expect(storage.changeDirectory).not.toHaveBeenCalled();
    release(); await Promise.all([preference, directory]);
    expect(storage.save).toHaveBeenLastCalledWith({ ...initial, theme: 'dark', projectsDirectory: resolve('/replacement') });
    expect(settings.value.theme).toBe('dark');
    expect(storage.commitDirectory).toHaveBeenCalledWith(resolve('/replacement'));
    expect(storage.restoreDirectory).not.toHaveBeenCalled();
  });
  it('waits for a queued directory change before dependent project operations proceed', async () => {
    const { settings, storage } = fixture();
    let release!: () => void;
    storage.save.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
    const directory = settings.chooseDirectory(resolve('/replacement'));
    const observed = vi.fn();
    const ready = settings.settled().then(() => observed(settings.value.projectsDirectory));
    await vi.waitFor(() => expect(storage.save).toHaveBeenCalledOnce());
    expect(observed).not.toHaveBeenCalled();
    release(); await Promise.all([directory, ready]);
    expect(observed).toHaveBeenCalledWith(resolve('/replacement'));
  });
});

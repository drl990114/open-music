import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { MusicServiceVault } from '../apps/desktop/src/main/music-service-vault';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function fixture(available = true) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-music-vault-'));
  roots.push(root);
  const filename = join(root, 'music-service.json');
  const cipher = {
    available: vi.fn(async () => available),
    encrypt: vi.fn(async (value: string) => Buffer.from(value).reverse()),
    decrypt: vi.fn(async (value: Uint8Array) => Buffer.from(value).reverse().toString()),
  };
  const open = async () => { const vault = new MusicServiceVault(filename, cipher); await vault.load(); return vault; };
  return { filename, open, vault: await open() };
}

it('keeps the music key out of public settings and persists it only encrypted', async () => {
  const { vault, filename, open } = await fixture();
  expect(vault.get()).toBeNull();
  const apiKey = 'music-service-key';
  const baseURL = 'https://api.example.com/turbo';
  expect(await vault.save({ baseURL: `${baseURL}/`, apiKey, rememberKey: true })).toEqual({ baseURL, hasKey: true, keyStorage: 'encrypted' });
  expect(await readFile(filename, 'utf8')).not.toContain(apiKey);
  expect(await (await open()).resolve()).toEqual({ baseURL, apiKey });
  await vault.save({ baseURL });
  expect(await vault.resolve()).toEqual({ baseURL, apiKey });
  await vault.save({ baseURL: 'https://api.example.com/another-workspace' });
  expect(vault.get()).toMatchObject({ hasKey: false, keyStorage: 'none' });
  await expect(vault.resolve()).rejects.toThrow('API Key');
});

it('retains only session credentials when the OS store is unavailable and rejects unsafe connection input', async () => {
  const { vault, open } = await fixture(false);
  const baseURL = 'http://127.0.0.1:4311';
  await expect(vault.save({ baseURL: 'http://192.168.1.10:4311', apiKey: 'unsafe' })).rejects.toThrow('HTTPS');
  await expect(vault.save({ baseURL: 'https://alice:password@example.com', apiKey: 'unsafe' })).rejects.toThrow('凭据');
  await expect(vault.save({ baseURL, apiKey: 'a\rb' })).rejects.toThrow();
  expect(await vault.save({ baseURL, apiKey: 'current-session', rememberKey: true })).toMatchObject({ hasKey: true, keyStorage: 'session' });
  expect(await vault.resolve()).toEqual({ baseURL, apiKey: 'current-session' });
  await expect((await open()).resolve()).rejects.toThrow('API Key');
  vault.clearSessionKey();
  await expect(vault.resolve()).rejects.toThrow('API Key');
});

import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { ProviderVault, type SecretCipher } from '../apps/desktop/src/main/vault';
import type { ProviderInput } from '../apps/desktop/src/shared/contracts';
import { requiredModelRoles } from '../apps/desktop/src/shared/model-readiness';
import { PROVIDER_PRESETS } from '../apps/desktop/src/shared/provider-presets';
const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });
async function fixture(available = true) {
  const root = await mkdtemp(join(tmpdir(), 'openmusic-vault-')); folders.push(root);
  const filename = join(root, 'providers.json');
  const cipher: SecretCipher = { available: async () => available, encrypt: async value => Buffer.from(value).map(v => v ^ 0x55), decrypt: async value => Buffer.from(value.map(v => v ^ 0x55)).toString() };
  const vault = new ProviderVault(filename, cipher); await vault.load();
  return { vault, filename, cipher };
}
const input: ProviderInput = { id: 'personal', name: 'Personal model', provider: 'openai-compatible', model: 'my-model', baseURL: 'https://example.com/v1', outputMode: 'json', apiKey: 'test-secret-not-for-disk', rememberKey: true };
const clouds = PROVIDER_PRESETS.filter(preset => preset.provider === 'openai-compatible' && preset.keyRequired);
describe('main-process credential vault', () => {
  it('keeps secrets out of public responses and restores encrypted credentials', async () => {
    const { vault, filename, cipher } = await fixture();
    const publicProfile = await vault.save(input);
    expect(publicProfile).toMatchObject({ hasKey: true, keyStorage: 'encrypted' });
    expect(JSON.stringify(publicProfile)).not.toContain(input.apiKey);
    expect(await readFile(filename, 'utf8')).not.toContain(input.apiKey);
    const restarted = new ProviderVault(filename, cipher); await restarted.load();
    expect((await restarted.resolve('personal')).models.composer.apiKey).toBe(input.apiKey);
  });
  it('falls back to memory only when OS encryption is unavailable', async () => {
    const { vault, filename, cipher } = await fixture(false);
    expect((await vault.save(input)).keyStorage).toBe('session');
    expect(await readFile(filename, 'utf8')).not.toContain(input.apiKey);
    expect((await vault.resolve('personal')).models.planner.apiKey).toBe(input.apiKey);
    const restarted = new ProviderVault(filename, cipher); await restarted.load();
    expect(restarted.list()[0].hasKey).toBe(false);
    expect((await restarted.resolve('personal')).models.planner.apiKey).toBeUndefined();
  });
  it('resolves per-role profiles and preserves credentials when editing public settings', async () => {
    const { vault } = await fixture(); await vault.save(input);
    await vault.save({ ...input, id: 'review', model: 'review-model', apiKey: 'review-key' });
    const { apiKey: _key, ...publicFields } = input;
    await vault.save({ ...publicFields, name: 'Renamed', roleProfiles: { reviewer: 'review' } });
    const resolved = await vault.resolve('personal');
    expect(resolved.models.composer.apiKey).toBe(input.apiKey);
    expect(resolved.models.reviewer).toMatchObject({ model: 'review-model', apiKey: 'review-key' });
    await expect(vault.remove('review')).rejects.toThrow('引用');
  });
  it.each([true, false])('clears old credentials when switching cloud brands with OS encryption available=%s', async available => {
    const { vault, filename, cipher } = await fixture(available);
    const [first, second] = clouds;
    await vault.save({ ...input, provider: first.provider, baseURL: first.baseURL });
    const { apiKey: _key, ...publicFields } = input;
    const changed = await vault.save({ ...publicFields, provider: second.provider, baseURL: second.baseURL });
    expect(changed).toMatchObject({ hasKey: false, keyStorage: 'none' });
    await expect(vault.resolve(input.id)).rejects.toThrow('API Key');
    const restarted = new ProviderVault(filename, cipher); await restarted.load();
    expect(restarted.list()[0].hasKey).toBe(false);
    await expect(restarted.resolve(input.id)).rejects.toThrow('API Key');
    await vault.save({ ...publicFields, provider: second.provider, baseURL: second.baseURL, apiKey: 'second-brand-key' });
    expect((await vault.resolve(input.id)).models.composer.apiKey).toBe('second-brand-key');
  });
  it.each([true, false])('clears old credentials on custom endpoint changes with OS encryption available=%s', async available => {
    const { vault, filename, cipher } = await fixture(available);
    await vault.save(input);
    const { apiKey: _key, ...publicFields } = input;
    await vault.save({ ...publicFields, baseURL: 'http://localhost:11345/v1' });
    expect(vault.list()[0]).toMatchObject({ hasKey: false, keyStorage: 'none' });
    expect((await vault.resolve(input.id)).models.composer.apiKey).toBeUndefined();
    const restarted = new ProviderVault(filename, cipher); await restarted.load();
    expect((await restarted.resolve(input.id)).models.planner.apiKey).toBeUndefined();
  });
  it.each([true, false])('preserves same-target credentials across a trailing slash edit with OS encryption available=%s', async available => {
    const { vault } = await fixture(available);
    await vault.save(input);
    const { apiKey: _key, ...publicFields } = input;
    await vault.save({ ...publicFields, baseURL: `${input.baseURL}/`, model: 'different-model' });
    expect((await vault.resolve(input.id)).models.composer.apiKey).toBe(input.apiKey);
  });
  it.each([true, false])('preserves credentials across a declared service alias with OS encryption available=%s', async available => {
    const { vault } = await fixture(available);
    const preset = PROVIDER_PRESETS.find(item => item.id === 'deepseek')!;
    await vault.save({ ...input, provider: preset.provider, baseURL: preset.baseURL });
    const { apiKey: _key, ...publicFields } = input;
    await vault.save({ ...publicFields, provider: preset.provider, baseURL: 'https://api.deepseek.com/v1/' });
    expect((await vault.resolve(input.id)).models.composer.apiKey).toBe(input.apiKey);
  });
  it('blocks a keyless cloud role while allowing a keyless local role', async () => {
    const { vault } = await fixture();
    await vault.save(input);
    const preset = clouds[0];
    const { apiKey: _key, ...publicFields } = input;
    await vault.save({ ...publicFields, id: 'review', provider: preset.provider, baseURL: preset.baseURL });
    await vault.save({ ...publicFields, roleProfiles: { reviewer: 'review' } });
    await expect(vault.resolve(input.id, requiredModelRoles('compose'))).rejects.toThrow('API Key');
    for (const kind of ['ask', 'edit'] as const) {
      const { models } = await vault.resolve(input.id, requiredModelRoles(kind));
      expect(models.composer.apiKey).toBe(input.apiKey);
      expect(models.planner.apiKey).toBeUndefined();
      expect(models.reviewer.apiKey).toBeUndefined();
    }
    await vault.save({ ...publicFields, id: 'review', baseURL: 'http://localhost:11345/v1' });
    expect((await vault.resolve(input.id)).models.reviewer.apiKey).toBeUndefined();
  });
  it.each([true, false])('tests a draft without replacing a stored key or profile (OS encryption available=%s)', async available => {
    const { vault, filename } = await fixture(available);
    await vault.save(input);
    const before = await readFile(filename, 'utf8');
    const draft = { ...input, apiKey: undefined, model: 'draft-model', rememberKey: !available };
    expect((await vault.resolveTest({ kind: 'connection', draft })).model).toMatchObject({ model: 'draft-model', apiKey: input.apiKey });
    expect((await vault.resolveTest({ kind: 'connection', draft: { ...draft, baseURL: 'http://localhost:11434/v1' } })).model.apiKey).toBeUndefined();
    expect((await vault.resolveTest({ kind: 'connection', draft: { ...draft, apiKey: 'draft-only-key' } })).model.apiKey).toBe('draft-only-key');
    expect((await vault.resolveTest({ kind: 'connection', draft: { ...draft, id: 'new' } })).model.apiKey).toBeUndefined();
    expect(await readFile(filename, 'utf8')).toBe(before);
    expect(vault.list().map(profile => profile.model)).toEqual([input.model]);
    expect((await vault.resolve(input.id)).models.composer.apiKey).toBe(input.apiKey);
  });
  it('uses the assigned composer’s endpoint, mode and key for the score output check', async () => {
    const { vault } = await fixture();
    await vault.save({ ...input, id: 'composer', model: 'composer-model', apiKey: 'composer-key', baseURL: 'https://composer.example.com/v1', outputMode: 'schema' });
    const draft = { ...input, roleProfiles: { composer: 'composer', reviewer: 'missing' } };
    expect((await vault.resolveTest({ kind: 'connection', draft })).model).toMatchObject({ model: input.model, apiKey: input.apiKey });
    expect((await vault.resolveTest({ kind: 'score', draft })).model).toMatchObject({ model: 'composer-model', mode: 'schema', apiKey: 'composer-key', baseURL: 'https://composer.example.com/v1' });
    expect(vault.list()).toHaveLength(1);
  });
  it.each([true, false])('only reuses a matching local key for model discovery without saving the draft (encrypted=%s)', async available => {
    const { vault, filename } = await fixture(available);
    const target = { id: input.id, provider: input.provider, baseURL: 'http://localhost:1234/api/v1' };
    await vault.save({ ...input, ...target });
    const before = await readFile(filename, 'utf8');
    expect(await vault.resolveModelList({ ...target, baseURL: 'http://LOCALHOST:1234/api/v1/' })).toEqual({ provider: input.provider, baseURL: target.baseURL, apiKey: input.apiKey });
    expect((await vault.resolveModelList({ ...target, apiKey: ' draft-only ' })).apiKey).toBe('draft-only');
    for (const change of [{ id: 'other' }, { baseURL: 'http://localhost:1234/API/v1' }, { baseURL: 'http://localhost:11434/v1' }]) {
      expect((await vault.resolveModelList({ ...target, ...change })).apiKey).toBeUndefined();
    }
    expect((await vault.resolveModelList({ ...target, baseURL: 'https://example.com/v1' })).apiKey).toBeUndefined();
    await expect(vault.resolveModelList({ ...target, apiKey: 'Bearer my-key' })).rejects.toThrow();
    await expect(vault.resolveModelList({ ...target, path: '/chat/completions' })).rejects.toThrow();
    expect(await readFile(filename, 'utf8')).toBe(before);
    await vault.save({ ...input, ...target, provider: 'openai' });
    expect((await vault.resolveModelList(target)).apiKey).toBeUndefined();
  });
  it.each([true, false])('binds cloud model discovery to the draft or the matching saved key (encrypted=%s)', async available => {
    const { vault, filename } = await fixture(available);
    await vault.save(input);
    const before = await readFile(filename, 'utf8');
    const target = { id: input.id, provider: input.provider, baseURL: 'https://EXAMPLE.com:443/v1/' };
    expect(await vault.resolveModelList(target)).toEqual({ provider: input.provider, baseURL: input.baseURL, apiKey: input.apiKey });
    expect((await vault.resolveModelList({ ...target, apiKey: ' temporary ' })).apiKey).toBe('temporary');
    for (const change of [{ id: 'new' }, { baseURL: 'https://example.com/v2' }, { baseURL: 'https://example.com.other.test/v1' },
      { baseURL: 'https://example.com:4000/v1' }, { baseURL: 'http://127.0.0.1:8000/v1' }]) {
      expect((await vault.resolveModelList({ ...target, ...change })).apiKey).toBeUndefined();
    }
    await expect(vault.resolveModelList({ ...target, baseURL: 'http://example.com/v1', apiKey: 'test' })).rejects.toThrow();
    expect(await readFile(filename, 'utf8')).toBe(before);
    expect((await vault.resolveModelList(target)).apiKey).toBe(input.apiKey);
  });
  it.each([
    ['openai', 'https://api.openai.com/v1'],
    ['anthropic', 'https://api.anthropic.com/v1'],
    ['google', 'https://generativelanguage.googleapis.com/v1beta'],
  ] as const)('uses the native %s key only for the matching protocol, profile and API prefix', async (provider, baseURL) => {
    const { vault, filename } = await fixture();
    await vault.save({ ...input, provider, baseURL: undefined });
    const before = await readFile(filename, 'utf8');
    const target = { id: input.id, provider, baseURL };
    expect(await vault.resolveModelList(target)).toEqual({ provider, baseURL, apiKey: input.apiKey });
    expect((await vault.resolveModelList({ ...target, apiKey: 'draft-only' })).apiKey).toBe('draft-only');
    for (const change of [{ provider: 'openai-compatible' }, { provider: provider === 'google' ? 'openai' : 'google' },
      { id: 'other' }, { baseURL: baseURL + '/other' }, { baseURL: 'https://proxy.example/v1' }]) {
      expect((await vault.resolveModelList({ ...target, ...change })).apiKey).toBeUndefined();
    }
    await expect(vault.resolveModelList({ ...target, provider: 'other' })).rejects.toThrow();
    expect(await readFile(filename, 'utf8')).toBe(before);
  });
  it('rejects credential-bearing URLs and unknown profile fields', async () => {
    const { vault } = await fixture();
    await expect(vault.save({ ...input, baseURL: 'https://user:secret@example.com' })).rejects.toThrow();
    await expect(vault.save({ ...input, baseURL: 'https://example.com?api_key=secret' })).rejects.toThrow();
    await expect(vault.save({ ...input, extra: true } as ProviderInput)).rejects.toThrow();
  });
  it('retains the old profile and key when an atomic disk replacement fails', async () => {
    const { vault, filename } = await fixture(false);
    await vault.save(input);
    await rename(filename, `${filename}.backup`); await mkdir(filename);
    await expect(vault.save({ ...input, name: 'Unsaved', apiKey: 'replacement-key' })).rejects.toThrow();
    expect(vault.list()[0].name).toBe(input.name);
    expect((await vault.resolve(input.id)).models.composer.apiKey).toBe(input.apiKey);
    await expect(vault.remove(input.id)).rejects.toThrow();
    expect(vault.list()).toHaveLength(1);
    await rm(filename, { recursive: true }); await rename(`${filename}.backup`, filename);
    await vault.save({ ...input, name: 'Retry' });
    expect(vault.list()[0].name).toBe('Retry');
  });
});

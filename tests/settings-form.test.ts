import { describe, expect, it } from 'vitest';
import { fromProfile, validateProfile, withProfileName } from '../apps/desktop/src/renderer/settings-form';
import { PROVIDER_PRESETS } from '../apps/desktop/src/shared/provider-presets';
import type { ProviderInput, ProviderProfile } from '../apps/desktop/src/shared/contracts';

const form: ProviderInput = { id: 'new', name: '', provider: 'openai', model: 'my-model', outputMode: 'schema', apiKey: 'session-key', rememberKey: false };
const saved = (id: string, name: string): ProviderProfile => ({ ...form, id, name, hasKey: true, keyStorage: 'session' });
const clouds = PROVIDER_PRESETS.filter(preset => preset.provider === 'openai-compatible' && preset.keyRequired);
const t = (_zh: string, en: string) => en;

describe('automatic model profile names', () => {
  it.each([
    ['openai', 'OpenAI'],
    ['anthropic', 'Anthropic'],
    ['google', 'Google Gemini'],
    ['openai-compatible', 'OpenAI compatible'],
  ] as const)('labels an unnamed %s connection using its model', (provider, label) => {
    expect(withProfileName({ ...form, provider, name: '  ', model: '  my-model  ' }, []).name).toBe(`${label} · my-model`);
  });

  it('preserves custom names and all connection settings without mutating the draft', () => {
    const draft = { ...form, name: '  My composing model  ', roleProfiles: { reviewer: 'reviewer' } };
    const result = withProfileName(draft, [saved('other', 'My composing model')]);
    expect(result).toEqual({ ...draft, name: 'My composing model' });
    expect(draft.name).toBe('  My composing model  ');
  });

  it('uses the branded service name for an unnamed compatible connection', () => {
    const preset = clouds[0];
    expect(withProfileName({ ...form, provider: preset.provider, baseURL: preset.baseURL }, []).name).toBe(`${preset.label} · my-model`);
  });

  it('avoids occupied automatic names but ignores the profile being edited', () => {
    const profiles = [saved(form.id, 'OpenAI · my-model'), saved('other', 'OpenAI · my-model (2)')];
    expect(withProfileName(form, profiles).name).toBe('OpenAI · my-model');
    expect(withProfileName({ ...form, id: 'another' }, profiles).name).toBe('OpenAI · my-model (3)');
  });

  it('fits long automatic names and collision suffixes within the backend limit', () => {
    const draft = { ...form, model: 'm'.repeat(200) };
    const first = withProfileName(draft, []);
    const profiles = [saved('first', first.name)];
    for (let index = 2; index <= 10; index += 1) {
      const next = withProfileName(draft, profiles);
      expect(next.name).toHaveLength(100);
      expect(next.name).toMatch(new RegExp(` \\(${index}\\)$`));
      profiles.push(saved(`copy-${index}`, next.name));
    }
    expect(first.name).toHaveLength(100);
  });

  it('leaves invalid model IDs and explicit overlong names to existing validation', () => {
    expect(validateProfile(withProfileName({ ...form, model: '' }, []), [], t)).toHaveProperty('model');
    const invalidCustomName = withProfileName({ ...form, name: 'n'.repeat(101) }, []);
    expect(invalidCustomName.name).toHaveLength(101);
    expect(validateProfile(invalidCustomName, [], t)).toHaveProperty('name');
  });
});

describe('provider preset key validation', () => {
  it('allows saving an incomplete cloud profile but requires its key before testing', () => {
    const preset = clouds[0];
    const cloud = { ...form, name: 'Cloud', provider: preset.provider, baseURL: preset.baseURL, apiKey: '' };
    expect(validateProfile(cloud, [], t)).toEqual({});
    expect(validateProfile(cloud, [], t, 'connection').apiKey).toContain('before testing');
    expect(validateProfile({ ...cloud, apiKey: 'cloud-key' }, [], t, 'connection')).toEqual({});
  });

  it('requires a key for an old cloud alias and reuses an existing same-service key', () => {
    const preset = PROVIDER_PRESETS.find(item => item.id === 'deepseek')!;
    const cloud = { ...form, name: 'Cloud', provider: preset.provider, baseURL: 'https://api.deepseek.com/v1', apiKey: '' };
    expect(validateProfile(cloud, [], t, 'connection').apiKey).toContain('before testing');
    const stored = { ...saved(form.id, 'Cloud'), provider: preset.provider, baseURL: preset.baseURL };
    expect(validateProfile({ ...fromProfile(stored), baseURL: cloud.baseURL }, [stored], t, 'connection')).toEqual({});
  });

  it('does not reuse a saved cloud key across brands sharing the same protocol', () => {
    const [first, second] = clouds;
    const stored = { ...saved(form.id, 'Cloud'), provider: first.provider, baseURL: first.baseURL };
    const changed = { ...fromProfile(stored), baseURL: second.baseURL };
    expect(validateProfile(changed, [stored], t).apiKey).toContain('provider changed');
    expect(validateProfile({ ...changed, apiKey: 'replacement-key' }, [stored], t, 'connection')).toEqual({});
    expect(validateProfile({ ...fromProfile(stored), baseURL: `${first.baseURL}/`, rememberKey: false }, [stored], t, 'connection')).toEqual({});
  });

  it('permits changing a saved cloud connection to a keyless local endpoint', () => {
    const preset = clouds[0];
    const stored = { ...saved(form.id, 'Cloud'), provider: preset.provider, baseURL: preset.baseURL, keyStorage: 'encrypted' as const };
    const local = { ...fromProfile(stored), baseURL: 'http://localhost:1234/v1', rememberKey: false };
    expect(validateProfile(local, [stored], t, 'connection')).toEqual({});
  });

  it('requires missing keys for a cloud composer in the score check', () => {
    const preset = clouds[0];
    const role = { ...saved('reviewer', 'Reviewer'), provider: preset.provider, baseURL: preset.baseURL, hasKey: false, keyStorage: 'none' as const };
    const configured = { ...form, name: 'Main', roleProfiles: { composer: role.id } };
    expect(validateProfile(configured, [role], t, 'connection')).toEqual({});
    expect(validateProfile(configured, [role], t, 'score').roleProfiles).toContain('needs an API key');
    expect(validateProfile(configured, [{ ...role, baseURL: 'http://localhost:1234/v1' }], t, 'score')).toEqual({});
  });
});

import { describe, expect, it } from 'vitest';
import { credentialTarget, inferProviderPreset, normalizeEndpoint, PROVIDER_PRESETS, requiresApiKey, sameCredentialTarget } from '../apps/desktop/src/shared/provider-presets';
import type { ConnectionTarget } from '../apps/desktop/src/shared/provider-presets';

const clouds = PROVIDER_PRESETS.filter(preset => preset.provider === 'openai-compatible' && preset.keyRequired);

describe('provider preset inference and credential targets', () => {
  it('recognizes branded compatible services from old protocol-and-address profiles', () => {
    expect(clouds.length).toBeGreaterThan(1);
    for (const preset of clouds) {
      expect(inferProviderPreset({ provider: preset.provider, baseURL: `${preset.baseURL}/` })).toEqual({ preset, customEndpoint: false });
      expect(requiresApiKey(preset)).toBe(true);
    }
  });

  it.each([
    ['openai', 'https://api.openai.com/v1'],
    ['anthropic', 'https://api.anthropic.com/v1'],
    ['google', 'https://generativelanguage.googleapis.com/v1beta'],
  ] as const)('treats the %s adapter default and its explicit URL as one target', (provider, baseURL) => {
    const implicit = { provider };
    const explicit = { provider, baseURL: `${baseURL}/` };
    expect(sameCredentialTarget(implicit, explicit)).toBe(true);
    expect(inferProviderPreset(explicit).preset.id).toBe(provider);
    expect(inferProviderPreset(explicit).customEndpoint).toBe(false);
    expect(requiresApiKey(implicit)).toBe(true);
  });

  it('matches the Anthropic adapter normalization of its unversioned official address', () => {
    expect(sameCredentialTarget({ provider: 'anthropic' }, { provider: 'anthropic', baseURL: 'https://api.anthropic.com/' })).toBe(true);
    expect(inferProviderPreset({ provider: 'anthropic', baseURL: 'https://api.anthropic.com' }).customEndpoint).toBe(false);
  });

  it('recognizes declared service aliases without broadening them to other paths or hosts', () => {
    const preset = PROVIDER_PRESETS.find(item => item.id === 'deepseek')!;
    const alias = { provider: preset.provider, baseURL: 'https://api.deepseek.com/v1/' };
    expect(inferProviderPreset(alias)).toEqual({ preset, customEndpoint: false });
    expect(requiresApiKey(alias)).toBe(true);
    expect(sameCredentialTarget(preset, alias)).toBe(true);
    for (const baseURL of ['https://api.deepseek.com/V1', 'https://api.deepseek.com/v1/other', 'https://api.deepseek.com/v1?key=private', 'https://api.deepseek.com.example/v1']) {
      const different = { provider: preset.provider, baseURL };
      expect(inferProviderPreset(different).preset.id).toBe('openai-compatible');
      expect(sameCredentialTarget(preset, different)).toBe(false);
    }
  });

  it('normalizes host spelling, default ports and trailing slashes while preserving path identity', () => {
    expect(normalizeEndpoint('  HTTPS://EXAMPLE.COM:443/API/v1///  ')).toBe('https://example.com/API/v1');
    expect(normalizeEndpoint()).toBe('');
    expect(sameCredentialTarget({ provider: 'openai-compatible', baseURL: 'https://example.com/API/v1' }, { provider: 'openai-compatible', baseURL: 'https://example.com/api/v1' })).toBe(false);
    expect(credentialTarget({ provider: 'openai', baseURL: 'https://example.com/v1' })).not.toBe(credentialTarget({ provider: 'openai-compatible', baseURL: 'https://example.com/v1' }));
  });

  it('keeps unknown native gateways on their original protocol and custom compatible endpoints keyless', () => {
    for (const provider of ['openai', 'anthropic', 'google'] as const) {
      const inferred = inferProviderPreset({ provider, baseURL: 'https://gateway.example/v1' });
      expect(inferred.preset.id).toBe(provider);
      expect(inferred.customEndpoint).toBe(true);
    }
    for (const baseURL of ['http://localhost:11345/v1', 'https://private.example/v1']) {
      const custom: ConnectionTarget = { provider: 'openai-compatible', baseURL };
      expect(inferProviderPreset(custom).preset.id).toBe('openai-compatible');
      expect(inferProviderPreset(custom).customEndpoint).toBe(true);
      expect(requiresApiKey(custom)).toBe(false);
    }
    for (const preset of PROVIDER_PRESETS.filter(preset => !preset.keyRequired && preset.baseURL)) {
      expect(inferProviderPreset(preset)).toEqual({ preset, customEndpoint: false });
      expect(requiresApiKey(preset)).toBe(false);
    }
  });

  it('does not recognize credential-bearing, query-bearing or deceptive addresses as a brand', () => {
    const preset = clouds[0];
    const address = new URL(preset.baseURL!);
    for (const baseURL of [
      `${preset.baseURL}?key=private`, `${preset.baseURL}#fragment`,
      `${address.protocol}//user:password@${address.host}${address.pathname}`,
      `${address.protocol}//${address.hostname}.example${address.pathname}`,
      `${preset.baseURL}/other`, 'not-a-url',
    ]) {
      expect(inferProviderPreset({ provider: preset.provider, baseURL }).preset.id).toBe('openai-compatible');
      expect(sameCredentialTarget(preset, { provider: preset.provider, baseURL })).toBe(false);
    }
  });
});

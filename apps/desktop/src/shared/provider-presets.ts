import type { ProviderInput } from './contracts';
import { PROVIDER_PRESETS, type ProviderPreset } from './provider-catalog';

export { PROVIDER_PRESETS, type ProviderPreset } from './provider-catalog';
export type ConnectionTarget = Pick<ProviderInput, 'provider' | 'baseURL'>;

// Match the installed AI SDK adapters, including Anthropic's unversioned alias.
const defaultEndpoints: Partial<Record<ConnectionTarget['provider'], string>> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
};

export function defaultProviderEndpoint(provider: ConnectionTarget['provider']): string | undefined {
  return defaultEndpoints[provider];
}

/** Preserve path case and invalid input identity while normalizing URL spelling. */
export function normalizeEndpoint(value?: string): string {
  const address = value?.trim() ?? '';
  if (!address) return '';
  try {
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return `invalid:${address}`;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch { return `invalid:${address}`; }
}

export function isLoopbackHost(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

/** Discovery uses the configured API prefix, with HTTP allowed only on loopback. */
export function modelListBaseURL(target: ConnectionTarget): string | undefined {
  const address = target.baseURL?.trim();
  if (!address) return defaultProviderEndpoint(target.provider);
  if (address.length > 2048
      || !/^https?:\/\/[^/@]+(?:\/|$)/iu.test(address) || /[\\\s?#\p{Cc}]/u.test(address)) return;
  const endpoint = adapterEndpoint(target);
  if (endpoint.startsWith('invalid:')) return;
  if (endpoint.startsWith('https://') || isLoopbackHost(new URL(endpoint).hostname)) return endpoint;
}

function adapterEndpoint(target: ConnectionTarget): string {
  const address = normalizeEndpoint(target.baseURL) || defaultProviderEndpoint(target.provider) || '';
  return target.provider === 'anthropic' && address === 'https://api.anthropic.com'
    ? defaultEndpoints.anthropic! : address;
}

function effectiveEndpoint(target: ConnectionTarget): string {
  const endpoint = adapterEndpoint(target);
  if (endpoint.startsWith('invalid:')) return endpoint;
  const alias = PROVIDER_PRESETS.find(preset => preset.provider === target.provider
    && preset.baseURLAliases?.some(address => normalizeEndpoint(address) === endpoint));
  return alias ? adapterEndpoint(alias) : endpoint;
}

/** Infer existing profiles from their protocol and endpoint; no saved preset ID is needed. */
export function inferProviderPreset(target: ConnectionTarget): { preset: ProviderPreset; customEndpoint: boolean } {
  const endpoint = effectiveEndpoint(target);
  const match = PROVIDER_PRESETS.find(preset => preset.provider === target.provider
    && effectiveEndpoint(preset) === endpoint && !endpoint.startsWith('invalid:'));
  if (match) return { preset: match, customEndpoint: false };
  const fallback = PROVIDER_PRESETS.find(preset => preset.id === target.provider)!;
  return { preset: fallback, customEndpoint: !!target.baseURL?.trim() };
}

export function credentialTarget(target: ConnectionTarget): string {
  return `${target.provider}\n${effectiveEndpoint(target)}`;
}

export function sameCredentialTarget(left: ConnectionTarget, right: ConnectionTarget): boolean {
  return credentialTarget(left) === credentialTarget(right);
}

export function requiresApiKey(target: ConnectionTarget): boolean {
  return inferProviderPreset(target).preset.keyRequired;
}

/** Some compatible gateways publish a public catalog even when inference requires a key. */
export function requiresModelListKey(target: ConnectionTarget): boolean {
  return inferProviderPreset(target).preset.modelList?.keyRequired ?? target.provider !== 'openai-compatible';
}

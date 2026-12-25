import { z } from 'zod';
import type { ModelListInput, ModelListResult } from '../shared/contracts.ts';
import { isLoopbackHost, modelListBaseURL, requiresModelListKey } from '../shared/provider-presets.ts';

type Target = Omit<ModelListInput, 'id'>;
type Page = { models: string[]; cursor?: string } | Extract<ModelListResult, { error: string }>;

const localLimits = { maxBytes: 1024 * 1024, maxEntries: 512, timeoutMs: 6_000 };
// Aggregators can return thousands of models with descriptions and pricing metadata.
const cloudLimits = { maxBytes: 8 * 1024 * 1024, maxEntries: 10_000, timeoutMs: 15_000 };
const maxPages = 20;
const modelId = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u);
const model = z.object({ id: modelId });
const geminiModel = z.object({
  name: z.string().trim().transform(name => name.replace(/^models\//u, '')).pipe(modelId),
  supportedGenerationMethods: z.array(z.string()).optional(),
});

function requestHeaders({ provider, apiKey }: Target): Record<string, string> {
  if (!apiKey) return {};
  // Match the API key authentication used by the installed AI SDK adapters.
  if (provider === 'anthropic') return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
  if (provider === 'google') return { 'x-goog-api-key': apiKey };
  return { Authorization: `Bearer ${apiKey}` };
}

async function readPage(
  response: Response, { provider, apiKey }: Target, remaining: { bytes: number; entries: number },
): Promise<Page> {
  if (!response.body) return { error: 'unsupported' };
  if (Number(response.headers.get('content-length')) > remaining.bytes) return { error: 'tooLarge' };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      remaining.bytes -= value.byteLength;
      if (remaining.bytes < 0) return { error: 'tooLarge' };
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }

  const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  // Gemini also reports invalid API keys as a structured HTTP 400 error.
  if (response.status === 400) {
    const details = payload?.error?.details;
    return { error: Array.isArray(details) && details.some(detail => detail?.reason === 'API_KEY_INVALID') ? 'auth' : 'unsupported' };
  }
  // Some compatible gateways return the rows directly instead of an OpenAI list object.
  const entries: unknown = provider === 'google' ? payload?.models
    : provider === 'openai-compatible' && Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(entries)) return { error: 'unsupported' };
  remaining.entries -= entries.length;
  if (remaining.entries < 0) return { error: 'tooLarge' };

  const models: string[] = [];
  let skippedNonGenerative = false;
  for (const item of entries) {
    let id: string;
    if (provider === 'google') {
      const parsed = geminiModel.safeParse(item);
      if (!parsed.success) continue;
      const methods = parsed.data.supportedGenerationMethods;
      if (methods && !methods.includes('generateContent')) {
        skippedNonGenerative = true;
        continue;
      }
      id = parsed.data.name;
    } else {
      const parsed = model.safeParse(item);
      if (!parsed.success) continue;
      id = parsed.data.id;
    }
    if (apiKey && id.includes(apiKey)) continue;
    models.push(id);
  }
  if (entries.length && !models.length && !skippedNonGenerative) return { error: 'unsupported' };
  let cursor: unknown;
  if (provider === 'anthropic' && payload.has_more) cursor = payload.last_id;
  else if (provider === 'google' && payload.nextPageToken) cursor = payload.nextPageToken;
  else return { models };
  if (typeof cursor !== 'string' || !cursor.trim() || cursor.length > 4096 || (apiKey && cursor.includes(apiKey))) {
    return { error: 'unsupported' };
  }
  return { models, cursor };
}

export async function listProviderModels(target: Target, fetcher: typeof fetch = fetch): Promise<ModelListResult> {
  const baseURL = modelListBaseURL(target);
  if (!baseURL) return { error: 'unsupported' };
  const { provider, apiKey } = target;
  if ((!apiKey && requiresModelListKey(target)) || (apiKey && /\s/u.test(apiKey))) return { error: 'auth' };

  const url = new URL(`${baseURL}/models`);
  if (provider === 'anthropic') url.searchParams.set('limit', '1000');
  if (provider === 'google') url.searchParams.set('pageSize', '1000');
  const limits = isLoopbackHost(url.hostname) ? localLimits : cloudLimits;
  const remaining = { bytes: limits.maxBytes, entries: limits.maxEntries };
  const signal = AbortSignal.timeout(limits.timeoutMs);
  const headers = requestHeaders(target);
  const ids = new Set<string>();
  const cursors = new Set<string>();
  for (let page = 0; page < maxPages; page++) {
    let response: Response | undefined;
    try {
      response = await fetcher(url.href, { method: 'GET', redirect: 'error', signal, headers });
      if (response.status === 401 || response.status === 403) return { error: 'auth' };
      if (response.status === 429) return { error: 'rateLimit' };
      if (response.status === 404 || response.status === 405) return { error: 'unsupported' };
      if (!response.ok && !(provider === 'google' && response.status === 400)) return { error: 'unavailable' };

      const result = await readPage(response, target, remaining);
      if ('error' in result) return result;
      for (const id of result.models) ids.add(id);
      if (!result.cursor) return { models: [...ids] };
      if (cursors.has(result.cursor)) return { error: 'unsupported' };
      cursors.add(result.cursor);
      // Only page on the original endpoint. Never follow a URL supplied by a response.
      url.searchParams.set(provider === 'anthropic' ? 'after_id' : 'pageToken', result.cursor);
    } catch {
      // Service errors and response bodies may include credentials. Only return known outcomes.
      if (signal.aborted) return { error: 'timeout' };
      return { error: response ? 'unsupported' : 'unavailable' };
    } finally {
      await response?.body?.cancel().catch(() => {});
    }
  }
  return { error: 'tooLarge' };
}

import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { listProviderModels } from '../apps/desktop/src/backend/provider-models';
import { isApiMethod, isBackendMethod } from '../apps/desktop/src/shared/contracts';

const target = { provider: 'openai-compatible' as const, baseURL: 'http://localhost:11434/v1' };

describe('provider model discovery', () => {
  it('routes the public command through the main process and keeps the credential-bearing command private', () => {
    expect(isApiMethod('providers.listModels')).toBe(true);
    expect(isBackendMethod('providers.listModels')).toBe(false);
    expect(isApiMethod('__listModels')).toBe(false);
  });

  it('reads native OpenAI IDs without guessing model families or following pagination hints', async () => {
    const baseURL = 'https://api.openai.com/v1';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      data: [{ id: 'ft:my-model' }, { id: 'gpt-test' }, { id: 'private-key' }], has_more: true, last_id: 'ignored',
    }));
    expect(await listProviderModels({ provider: 'openai', baseURL, apiKey: 'private-key' }, fetcher))
      .toEqual({ models: ['ft:my-model', 'gpt-test'] });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(baseURL + '/models', {
      method: 'GET', redirect: 'error', signal: expect.any(AbortSignal), headers: { Authorization: 'Bearer private-key' },
    });
  });

  it.each(['https://api.deepseek.com', 'https://api.deepseek.com/v1'])('lists DeepSeek model IDs at %s only with a key', async baseURL => {
    const input = { ...target, baseURL: baseURL + '/' };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ object: 'list', data: [
      { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', context_window: 1048576, owned_by: 'deepseek' },
      { id: 'deepseek-new', name: 'Another model', owned_by: 'deepseek' },
    ] }));
    expect(await listProviderModels(input, fetcher)).toEqual({ error: 'auth' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(await listProviderModels({ ...input, apiKey: 'test-key' }, fetcher)).toEqual({ models: ['deepseek-flash', 'deepseek-new'] });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(baseURL + '/models', {
      method: 'GET', redirect: 'error', signal: expect.any(AbortSignal), headers: { Authorization: 'Bearer test-key' },
    });
  });

  it('paginates Claude by last_id with the same version and API key header as the generation SDK', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'claude-a' }], has_more: true, last_id: 'a:b' }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'claude-a' }, { id: 'claude-b' }], has_more: false, last_id: 'b' }));
    expect(await listProviderModels({ provider: 'anthropic', baseURL: 'https://api.anthropic.com/', apiKey: 'test-secret' }, fetcher))
      .toEqual({ models: ['claude-a', 'claude-b'] });
    const url = 'https://api.anthropic.com/v1/models?limit=1000';
    const options = {
      method: 'GET', redirect: 'error', signal: expect.any(AbortSignal),
      headers: { 'x-api-key': 'test-secret', 'anthropic-version': '2023-06-01' },
    };
    expect(fetcher.mock.calls).toEqual([[url, options], [url + '&after_id=a%3Ab', options]]);
    expect(fetcher.mock.calls[1][1]?.signal).toBe(fetcher.mock.calls[0][1]?.signal);
  });

  it('paginates Gemini on the configured origin, normalizes names and skips explicit non-generation models', async () => {
    const baseURL = 'https://proxy.example/team/v1beta';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
      models: [
        { name: 'models/gemini-a', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/' }, { name: 'models/google-secret' }, { name: 42 },
      ],
      nextPageToken: 'abc+/=&q',
    })).mockResolvedValueOnce(Response.json({ models: [{ name: 'gemini-a' }, { name: 'models/gemini-b' }] }));
    expect(await listProviderModels({ provider: 'google', baseURL, apiKey: 'google-secret' }, fetcher))
      .toEqual({ models: ['gemini-a', 'gemini-b'] });
    const url = baseURL + '/models?pageSize=1000';
    const options = { method: 'GET', redirect: 'error', signal: expect.any(AbortSignal), headers: { 'x-goog-api-key': 'google-secret' } };
    expect(fetcher.mock.calls).toEqual([[url, options], [url + '&pageToken=abc%2B%2F%3D%26q', options]]);
  });

  it.each(['openai', 'anthropic', 'google'] as const)('never sends a keyless or insecure %s request', async provider => {
    const fetcher = vi.fn<typeof fetch>();
    expect(await listProviderModels({ provider, baseURL: 'https://provider.example/v1' }, fetcher)).toEqual({ error: 'auth' });
    expect(await listProviderModels({ provider, baseURL: 'http://provider.example/v1', apiKey: 'private' }, fetcher)).toEqual({ error: 'unsupported' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('handles a Gemini invalid key response without exposing the diagnostic or treating every 400 as auth', async () => {
    const input = { provider: 'google' as const, baseURL: 'https://gateway.example/v1beta', apiKey: 'private' };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { message: input.apiKey, details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ error: { message: input.apiKey } }, { status: 400 }));
    expect(await listProviderModels(input, fetcher)).toEqual({ error: 'auth' });
    expect(await listProviderModels(input, fetcher)).toEqual({ error: 'unsupported' });
  });

  it('stops bad pagination without returning a partial list or using a secret as a cursor', async () => {
    const input = { provider: 'google' as const, baseURL: 'https://gateway.example/v1beta', apiKey: 'private' };
    const page = { models: [{ name: 'models/gemini-test' }], nextPageToken: 'stuck' };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(page));
    expect(await listProviderModels(input, fetcher)).toEqual({ error: 'unsupported' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockClear().mockResolvedValueOnce(Response.json({ ...page, nextPageToken: input.apiKey }));
    expect(await listProviderModels(input, fetcher)).toEqual({ error: 'unsupported' });
    expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockClear().mockResolvedValueOnce(Response.json({ data: [{ id: 'claude-test' }], has_more: true }));
    expect(await listProviderModels({ ...input, provider: 'anthropic' }, fetcher)).toEqual({ error: 'unsupported' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('enforces size and row limits across pages and reports a later page failure', async () => {
    const input = { ...target, provider: 'anthropic' as const, apiKey: 'private' };
    const first = () => Response.json({ data: Array(510).fill({ id: 'a' }), has_more: true, last_id: 'a' });
    for (const second of [Response.json({ data: Array(3).fill({ id: 'b' }) }),
      new Response('[]', { headers: { 'content-length': String(1024 * 1024 - 1) } })]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(first()).mockResolvedValueOnce(second);
      expect(await listProviderModels(input, fetcher)).toEqual({ error: 'tooLarge' });
    }
    const limited = vi.fn<typeof fetch>().mockResolvedValueOnce(first()).mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await listProviderModels(input, limited)).toEqual({ error: 'rateLimit' });
  });

  it.each(['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'https://[::1]:8080/Custom/v1'])(
    'reads IDs with one keyless GET at %s and preserves tags, case and order', async baseURL => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [
        { id: ' qwen:7b ', object: 'model' }, { id: 'qwen:7b' }, { id: 'Org/Model' }, { id: 'org/model' },
        {}, null, { id: 42 }, { id: '  ' }, { id: 'a\nb' }, { id: 'x'.repeat(201) },
      ] }));
      expect(await listProviderModels({ ...target, baseURL: baseURL + '/' }, fetcher)).toEqual({ models: ['qwen:7b', 'Org/Model', 'org/model'] });
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(baseURL + '/models', {
        method: 'GET', redirect: 'error', signal: expect.any(AbortSignal), headers: {},
      });
    },
  );

  it('uses the exact cloud API prefix with bearer auth, preserves qualified IDs and keeps diagnostics private', async () => {
    const apiKey = 'secret-only-for-the-fixture';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ object: 'list', data: [
      { id: 'Org/Model:free', description: apiKey }, { id: 'Org/Model:free' }, { id: 'other:model' }, { id: apiKey },
    ] }));
    const result = await listProviderModels({ ...target, baseURL: 'https://GATEWAY.example:443/Team/api/v1///', apiKey }, fetcher);
    expect(result).toEqual({ models: ['Org/Model:free', 'other:model'] });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://gateway.example/Team/api/v1/models', {
      method: 'GET', headers: { Authorization: 'Bearer ' + apiKey }, redirect: 'error', signal: expect.any(AbortSignal),
    });
  });

  it('accepts array responses and large cloud catalogs without requiring a key', async () => {
    const entries = Array.from({ length: 720 }, (_, i) => ({ id: 'service/' + i, description: 'x'.repeat(1600) }));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(entries));
    expect(await listProviderModels({ ...target, baseURL: 'https://gateway.example' }, fetcher)).toEqual({ models: entries.map(item => item.id) });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://gateway.example/models', expect.objectContaining({ headers: {} }));
  });

  it.each([[401, 'auth'], [403, 'auth'], [404, 'unsupported'], [405, 'unsupported'], [429, 'rateLimit'], [503, 'unavailable']] as const)(
    'maps cloud HTTP %s to a safe failure without a retry', async (status, error) => {
      const apiKey = 'sensitive-test-key';
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ message: apiKey }, { status }));
      expect(await listProviderModels({ ...target, baseURL: 'https://cloud.example/v1', apiKey }, fetcher)).toEqual({ error });
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it('refuses insecure remote, ambiguous and credential-bearing addresses before any request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const baseURL of ['http://example.com/v1', 'http://localhost.example.com/v1', 'http://192.168.1.8/v1',
      'https://user:secret@other.example/v1', 'https://example.com/v1?token=x', 'https://example.com/v1#hash', 'https:///bad.example/v1',
      'http://localhost@other.example/v1', 'http://user:pass@localhost/v1', 'http://localhost/v1?token=1',
      'http://localhost/v1#other', 'file://localhost/v1', 'localhost:1234/v1']) {
      expect(await listProviderModels({ ...target, baseURL, apiKey: 'fake' }, fetcher)).toEqual({ error: 'unsupported' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('sends the supplied key to the local fixture only and refuses to follow redirects', async () => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'fixture:latest' }] }));
      } else res.writeHead(302, { Location: '/v1/models' }).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    onTestFinished(() => new Promise<void>(resolve => server.close(() => resolve())));
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    expect(await listProviderModels({ ...target, baseURL: origin + '/v1', apiKey: 'test-key' })).toEqual({ models: ['fixture:latest'] });
    expect(await listProviderModels({ ...target, baseURL: origin + '/redirect', apiKey: 'test-key' })).toEqual({ error: 'unavailable' });
    expect(requests).toEqual(['GET /v1/models Bearer test-key', 'GET /redirect/models Bearer test-key']);
  });

  it('never returns the key or server diagnostics', async () => {
    const apiKey = 'dummy-private-key';
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'model' }, { id: apiKey }], debug: apiKey }))
      .mockResolvedValueOnce(Response.json({ detail: apiKey }, { status: 401 }))
      .mockRejectedValueOnce(new Error(apiKey));
    for (const expected of [{ models: ['model'] }, { error: 'auth' }, { error: 'unavailable' }]) {
      expect(await listProviderModels({ ...target, apiKey }, fetcher)).toEqual(expected);
    }
  });

  it('distinguishes empty lists from unsupported or oversized responses and cancels an unfinished stream', async () => {
    expect(await listProviderModels(target, async () => Response.json({ data: [] }))).toEqual({ models: [] });
    const cancel = vi.fn();
    const stream = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); controller.enqueue(new Uint8Array(1)); },
      cancel,
    });
    for (const response of [new Response('invalid json'), Response.json({ unexpected: [] }), Response.json({ data: [{}] }), new Response(null, { status: 404 })]) {
      expect(await listProviderModels(target, async () => response)).toEqual({ error: 'unsupported' });
    }
    for (const response of [Response.json({ data: Array(513).fill({ id: 'x' }) }), new Response(stream)]) {
      expect(await listProviderModels(target, async () => response)).toEqual({ error: 'tooLarge' });
    }
    const cloud = { ...target, baseURL: 'https://gateway.example/v1' };
    expect(await listProviderModels(cloud, async () => new Response('[]', { headers: { 'content-length': '10000000' } }))).toEqual({ error: 'tooLarge' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('bounds a stalled request without retrying it', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    try {
      const fetcher = vi.fn<typeof fetch>(async (_, init) => {
        controller.abort();
        init?.signal?.throwIfAborted();
        return Response.json({ data: [] });
      });
      expect(await listProviderModels(target, fetcher)).toEqual({ error: 'timeout' });
      expect(timeout).toHaveBeenCalledExactlyOnceWith(6_000);
      expect(fetcher).toHaveBeenCalledOnce();
    } finally { timeout.mockRestore(); }
  });
});

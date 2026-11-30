import { afterEach, describe, expect, it, vi } from 'vitest';
import { testProvider } from '../apps/desktop/src/backend/generation';
import type { ProviderTestTarget } from '../apps/desktop/src/shared/contracts';

const model: ProviderTestTarget['model'] = {
  provider: 'openai-compatible', model: 'fixture', mode: 'json', baseURL: 'https://model.invalid/v1', apiKey: 'dummy-credential',
};

function completion(text: string) {
  return Response.json({ id: 'test', object: 'chat.completion', created: 1, model: 'fixture',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } });
}

afterEach(() => vi.unstubAllGlobals());

describe('desktop model checks', () => {
  it.each(['json', 'schema'] as const)('checks an actual scoped score operation in %s mode with one bounded request', async mode => {
    const transport = vi.fn<typeof fetch>(async (_url, init) => {
      const data = JSON.parse(String(init?.body));
      expect(data.max_tokens).toBe(512);
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.redirect).toBe('error');
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${model.apiKey}`);
      const message = JSON.parse(data.messages.find((value: { role: string }) => value.role === 'user').content);
      const measure = message.context.score.parts[0].measures[0];
      expect(message.context.score.parts[0].measures).toHaveLength(1);
      expect(measure.music.voices[0].beats[0].notes[0].velocity).toBe(80);
      if (mode === 'schema') expect(data.response_format).toMatchObject({ type: 'json_schema' });
      else expect(message.outputSchema.properties).toHaveProperty('operations');
      return completion(JSON.stringify({ operations: [{ type: 'setVelocity', noteId: measure.identity.voices[0].beats[0].notes[0], velocity: 64 }] }));
    });
    vi.stubGlobal('fetch', transport);
    expect(await testProvider({ kind: 'score', model: { ...model, mode } })).toMatchObject({ ok: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('rejects a valid-looking operation with the wrong target and does not retry', async () => {
    const transport = vi.fn<typeof fetch>(async () => completion(JSON.stringify({ operations: [{ type: 'setVelocity', noteId: 'unrelated-note', velocity: 64 }] })));
    vi.stubGlobal('fetch', transport);
    expect(await testProvider({ kind: 'score', model })).toEqual({ ok: false, message: '作曲模型没有按当前输出模式返回有效的修改。请检查该模型的输出模式。' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('keeps connection tests text-only and redacts the draft credential from provider diagnostics', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(completion('OK')).mockResolvedValueOnce(Response.json({ error: { message: `Rejected ${model.apiKey}` } }, { status: 401 }));
    vi.stubGlobal('fetch', transport);
    expect(await testProvider({ kind: 'connection', model: { ...model, mode: 'schema' } })).toMatchObject({ ok: true });
    expect(JSON.parse(String(transport.mock.calls[0][1]?.body))).not.toHaveProperty('response_format');
    const failure = await testProvider({ kind: 'connection', model });
    expect(failure).toEqual({ ok: false, message: 'Rejected [redacted]' });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('uses the official endpoint for a blank OpenAI address even when the environment defines a proxy', async () => {
    vi.stubEnv('OPENAI_BASE_URL', 'https://proxy.invalid/v1');
    const transport = vi.fn<typeof fetch>(async () => Response.json({
      id: 'response', object: 'response', created_at: 1, model: 'fixture', status: 'completed',
      output: [{ id: 'message', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'OK', annotations: [] }] }],
      usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 },
    }));
    vi.stubGlobal('fetch', transport);
    try {
      expect(await testProvider({ kind: 'connection', model: { ...model, provider: 'openai', baseURL: undefined } })).toMatchObject({ ok: true });
      expect(transport.mock.calls[0][0]).toBe('https://api.openai.com/v1/responses');
    } finally { vi.unstubAllEnvs(); }
  });
});

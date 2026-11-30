import { describe, expect, it, vi } from 'vitest';
import { CompositionRequestSchema, validateBlueprint, type AuthoredComposition, type GenerationStage, type TrackDraft, type Blueprint } from '@local-score/music-generation/types';
import { BAND_INSTRUMENTS, DEFAULT_BAND_INSTRUMENTS, MUSIC_STYLES, instrumentsForTemplate } from '@local-score/music-generation/presets';
import { createCompositionWorkflow } from '@local-score/music-generation/workflow';
import { getStageInstructions } from '@local-score/music-generation/prompts';
import { main } from '../packages/music-generation-node/src/cli.ts';

const blueprint: Blueprint = {
  title: 'Two connected phrases', key: { tonic: 'E', mode: 'minor' }, concept: '主题与回应',
  tracks: [{ id: 'lead', name: '钢琴', instrumentId: 0, tuning: null, range: [48, 84], role: '短句与切分回应', dependsOn: [] }],
  phrases: ['a', 'b'].map(id => ({ id, section: id, bars: [{ signature: [4, 4], bpm: 120, harmony: 'Em' }], intent: '短句', transition: '保留休止，由下一句接入', groove: '切分', energy: .5, roles: [{ trackId: 'lead', instruction: '旋律' }] })),
};

describe('musical direction across the shared generation workflow', () => {
  it('validates style IDs without rewriting old requests and rejects duplicate instrument names', () => {
    const legacy = CompositionRequestSchema.parse({ brief: '仅按原描述创作' });
    expect(legacy).not.toHaveProperty('styleId');
    expect(legacy.instruments).toEqual([]);
    for (const style of MUSIC_STYLES) expect(CompositionRequestSchema.parse({ brief: '新作', styleId: style.id }).styleId).toBe(style.id);
    expect(() => CompositionRequestSchema.parse({ brief: '新作', styleId: 'unknown' })).toThrow();
    expect(() => CompositionRequestSchema.parse({ brief: '新作', instruments: ['贝斯', ' 贝斯 '] })).toThrow('乐器列表不能重复');
    expect(DEFAULT_BAND_INSTRUMENTS.every(name => BAND_INSTRUMENTS.some(instrument => instrument.nameZh === name))).toBe(true);
    const instruments = instrumentsForTemplate('band');
    instruments.pop();
    expect(instrumentsForTemplate('band')).toEqual(DEFAULT_BAND_INSTRUMENTS);
    expect(instrumentsForTemplate('piano')).toEqual(['钢琴']);
    expect(instrumentsForTemplate('guitar')).toEqual(['吉他']);
  });

  it('preserves style, exact ensemble, constraints and neighbouring notes through selection, review and scoped repair', async () => {
    const request = CompositionRequestSchema.parse({ brief: '放克融入安静氛围，旋律少而清晰', constraints: '不要额外增加声部', styleId: 'funk', instruments: ['钢琴'], durationSeconds: 4 });
    const calls: Array<{ stage: GenerationStage; context: Record<string, unknown> }> = [];
    let revised = false;
    let published: AuthoredComposition | undefined;
    const graph = createCompositionWorkflow({
      model: { async generate(call) {
        const context = call.context as Record<string, unknown>;
        calls.push({ stage: call.stage, context });
        let value: unknown;
        switch (call.stage) {
          case 'plan': value = blueprint; break;
          case 'themes': value = { candidates: ['one', 'two'].map((id, index) => ({ id, intent: '有呼吸的主题', fragment: { trackId: 'lead', phraseId: 'a', bars: [index ? 'G4.4 E4.4 B4.4 r.4' : 'E4.4 G4.4 B4.4 r.4'] } })) }; break;
          case 'select': value = { candidateId: 'one', reason: '符合方向', development: [{ phraseId: 'a', treatment: '陈述' }, { phraseId: 'b', treatment: '回应并收束' }] }; break;
          case 'compose': value = { trackId: 'lead', phraseId: 'b', bars: ['E4.4 G4.4 B4.4 E4.4'] }; break;
          case 'review': {
            const target = context.target as { id: string };
            value = { summary: '检查实际衔接', issues: target.id === 'a' && !revised ? [{ trackId: 'lead', phraseId: 'a', startBar: 1, endBar: 1, category: 'transition', severity: 'revise', evidence: '句尾 B4 后的停顿与目标衔接需要调整', suggestion: '将末个旋律音改为导向下一句的 E4，保留休止' }] : [] };
            break;
          }
          case 'repair': revised = true; value = { ...(context.original as TrackDraft), bars: ['E4.4 G4.4 E4.4 r.4'] }; break;
        }
        return call.schema.parse(value);
      } },
      publish: async (composition, quality) => {
        published = composition;
        return { quality, artifactDirectory: '', files: [], durationSeconds: 4, warnings: [] };
      },
    });
    const state = await graph.invoke({ request }, { recursionLimit: 64 });
    expect(state.result?.quality).toBe('ready');
    expect(new Set(calls.map(call => call.stage))).toEqual(new Set(['plan', 'themes', 'select', 'compose', 'review', 'repair']));
    for (const call of calls) {
      expect(call.stage === 'plan' ? call.context : call.context.request).toMatchObject(request);
      expect(call.context.styleProfile).toMatchObject({ id: 'funk', instructions: expect.any(String) });
    }
    const composeContext = calls.find(call => call.stage === 'compose')!.context;
    expect(calls.find(call => call.stage === 'plan')!.context.selectedInstrumentProfiles).toEqual([{ name: '钢琴', gmProgramRanges: [[0, 7]] }]);
    expect(composeContext).not.toHaveProperty('selectedInstrumentProfiles');
    expect(composeContext.existingParts).toEqual([{ trackId: 'lead', phraseId: 'a', bars: ['E4.4 G4.4 B4.4 r.4'] }]);
    const repairContext = calls.find(call => call.stage === 'repair')!.context;
    expect(repairContext.allowedBars).toEqual([1]);
    expect(repairContext.existingParts).toHaveLength(2);
    expect(published?.request).toEqual(request);
    expect(published?.tracks.find(track => track.phraseId === 'b')?.bars).toEqual(['E4.4 G4.4 B4.4 E4.4']);
  });

  it('requires real GM instrument families for explicitly selected known instruments while retaining keyboard and custom freedom', () => {
    const validate = (name: string, program: number, selected = true) => validateBlueprint({
      ...blueprint, tracks: [{ ...blueprint.tracks[0], name, instrumentId: program }],
    }, CompositionRequestSchema.parse({ brief: '保留所选乐器', durationSeconds: 4, instruments: selected ? [name] : [] }));
    for (const [name, program] of [['主音吉他', 30], ['节奏吉他', 27], ['吉他', 24], ['原声吉他', 25], ['贝斯', 33], ['鼓', 1024], ['钢琴', 4], ['弦乐', 48], ['萨克斯', 66], ['键盘', 89], ['自定义低音', 0]] as const) {
      expect(() => validate(name, program)).not.toThrow();
    }
    for (const [name, program] of [['主音吉他', 0], ['原声吉他', 30], ['贝斯', 0], ['鼓', 33], ['钢琴', 24], ['弦乐', 47], ['萨克斯', 68], ['键盘', 1024]] as const) {
      expect(() => validate(name, program)).toThrow(/instrumentId.*GM program/);
    }
    // Pre-existing requests with no explicit choices keep their original plan.
    expect(() => validate('贝斯', 0, false)).not.toThrow();
  });

  it('exposes the same style presets and stage guidance to the offline skill CLI', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await main(['styles']);
      expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ styles: MUSIC_STYLES, defaultInstruments: DEFAULT_BAND_INSTRUMENTS });
      await main(['instructions', 'compose', '--style', 'jazz']);
      expect(JSON.parse(output.mock.calls[1][0])).toEqual(getStageInstructions('compose', 'jazz'));
      await expect(main(['instructions', 'compose', '--style', 'unknown'])).rejects.toThrow('未知音乐风格');
    } finally { output.mockRestore(); }
  });
});

import { describe, expect, it } from 'vitest';
import { createDocument } from '../packages/engine/src/core/identity';
import { captureScoreContext, migrateScoreContext, resolveScoreContext, retargetScoreContext, scoreContextLineage } from '../apps/desktop/src/renderer/score-context';
import { scoreFixture } from './score-fixture';
import type { ComposerDraft, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { documentHash } from '../packages/engine/src/document';

function snapshot(): ScoreSnapshot {
  const song = scoreFixture();
  const { song: _song, ...identity } = createDocument(song, 'context-test');
  return { song, identity, editorRevision: 3 };
}

describe('score context identity', () => {
  it('captures the written range as stable IDs without changing the score', () => {
    const source = snapshot();
    const before = structuredClone(source);
    const part = source.song.parts[0]!;
    const context = captureScoreContext(source, 'revision', { partId: part.partId, startMeasure: 0, endMeasure: 1 })!;
    expect(context).toMatchObject({ revisionId: 'revision', label: part.name, startMeasure: 1, endMeasure: 2,
      partId: source.identity!.entities[part.partId]!.id,
      measureIds: source.identity!.entities[part.partId]!.measures.slice(0, 2).map(measure => measure.id) });
    expect(resolveScoreContext(source, 'revision', context)).toEqual({ partId: part.partId, startMeasure: 0, endMeasure: 1 });
    expect(source).toEqual(before);
  });

  it('does not silently rebind a snippet to another revision or changed music', () => {
    const source = snapshot();
    const context = captureScoreContext(source, 'revision', { partId: source.song.parts[0]!.partId, startMeasure: 0, endMeasure: 0 })!;
    expect(resolveScoreContext(source, 'other', context)).toBeUndefined();
    source.song.title = 'Another arrangement';
    expect(resolveScoreContext(source, 'revision', context)).toBeUndefined();
  });

  it('does not accept misleading measure numbers even if the stored IDs are intact', () => {
    const source = snapshot();
    const context = captureScoreContext(source, 'revision', { partId: source.song.parts[0]!.partId, startMeasure: 1, endMeasure: 1 })!;
    for (const mismatch of [{ startMeasure: 1 }, { endMeasure: 3 }, { startMeasure: 1, endMeasure: 1 }, { startMeasure: 1.5 }]) {
      const saved = { ...context, ...mismatch };
      expect(resolveScoreContext(source, 'revision', saved)).toBeUndefined();
      expect(retargetScoreContext(source, 'revision', saved, context.documentHash, new Set())).toEqual(context);
    }
  });

  it('keeps blank, duplicated and long track names unambiguous within the attachment schema', () => {
    const source = snapshot();
    const first = source.song.parts[0]!;
    const read = () => captureScoreContext(source, 'revision', { partId: first.partId, startMeasure: 0, endMeasure: 0 })!;
    first.name = '  ';
    expect(read().label).toBe('#1');
    first.name = ' Bass ';
    source.song.parts.push({ ...first, partId: 100, name: 'Bass' });
    expect(read().label).toBe('#1 · Bass');
    first.name = 'a'.repeat(198) + '🎼'.repeat(5);
    const label = read().label;
    expect(label).toBe('a'.repeat(198) + '…');
    expect(label.length).toBeLessThanOrEqual(200);
  });

  it('reattaches a stable passage after AI edits but rejects a new composition with matching IDs', () => {
    const source = snapshot();
    const partId = source.song.parts[0]!.partId;
    const context = captureScoreContext(source, 'original', { partId, startMeasure: 0, endMeasure: 1 })!;
    const revised = structuredClone(source);
    revised.song.parts[0]!.name = 'Updated track';
    const hash = documentHash(revised.song);
    const revisions = [
      { id: 'original', source: 'import' },
      { id: 'first-edit', source: 'ai-edit', parentId: 'original' },
      { id: 'second-edit', source: 'ai-edit', parentId: 'first-edit' },
      { id: 'unrelated', source: 'generation', parentId: 'second-edit' },
      { id: 'new-edit', source: 'ai-edit', parentId: 'unrelated' },
    ] as const;
    expect(retargetScoreContext(revised, 'second-edit', context, hash, scoreContextLineage('second-edit', revisions))).toEqual({
      ...context, revisionId: 'second-edit', label: 'Updated track', documentHash: hash,
    });
    expect(retargetScoreContext(revised, 'new-edit', context, hash, scoreContextLineage('new-edit', revisions))).toBeUndefined();
    revised.identity!.entities[partId]!.measures.reverse();
    expect(retargetScoreContext(revised, 'second-edit', context, hash, scoreContextLineage('second-edit', revisions))).toBeUndefined();
  });

  it('rejects reversed, missing and out-of-bounds ranges rather than expanding them', () => {
    const source = snapshot();
    const partId = source.song.parts[0]!.partId;
    for (const range of [{ partId, startMeasure: -1, endMeasure: 0 }, { partId, startMeasure: 1, endMeasure: 0 },
      { partId, startMeasure: 0, endMeasure: 999 }, { partId: 999, startMeasure: 0, endMeasure: 0 }]) {
      expect(captureScoreContext(source, 'revision', range)).toBeUndefined();
    }
  });

  it('rejects an oversized passage before the composer can enqueue an unsavable draft', () => {
    const source = snapshot();
    const part = source.song.parts[0]!;
    const measure = part.measures[0]!;
    part.measures = Array.from({ length: 1025 }, () => structuredClone(measure));
    source.identity!.entities[part.partId]!.measures = Array.from({ length: 1025 }, (_, index) => ({ id: `measure-${index}`, voices: [] }));
    expect(captureScoreContext(source, 'revision', { partId: part.partId, startMeasure: 0, endMeasure: 1024 })).toBeUndefined();
  });

  it('migrates a valid legacy draft scope and leaves invalid references explicit', () => {
    const source = snapshot();
    const partId = source.song.parts[0]!.partId;
    const identity = source.identity!.entities[partId]!;
    const draft: ComposerDraft = { id: 'draft', prompt: 'Make this lighter', kind: 'edit', execution: {
      durationSeconds: 30, difficulty: 'intermediate', maxCalls: 8, scopeEnabled: true,
      scope: { partId: identity.id, measureIds: [identity.measures[0]!.id] },
    } };
    const migrated = migrateScoreContext(draft, source, 'revision');
    expect(migrated.context).toHaveLength(1);
    expect(migrated.execution?.scope).toBeUndefined();
    expect(migrated.prompt).toBe(draft.prompt);
    const invalid = { ...draft, execution: { ...draft.execution!, scope: { partId: 'missing', measureIds: ['missing'] } } };
    expect(migrateScoreContext(invalid, source, 'revision')).toEqual(invalid);
  });
});

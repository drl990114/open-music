import { describe, expect, it, vi } from 'vitest';
import type { PlayerState } from '@local-score/engine';
import type { ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { snapshotOf, SaveQueue } from '../apps/desktop/src/renderer/state';

const snapshot = (revision: number): ScoreSnapshot => ({
  song: { title: 'Test', artist: '', songId: 1, revisionId: 1, defaultTrack: 10, source: 'file', parts: [] },
  editorRevision: revision,
  identity: { version: 1, namespace: 'test', nextId: 4, entities: {
    10: { id: 'part-10', measures: [{ id: 'bar-a', voices: [] }, { id: 'bar-b', voices: [] }, { id: 'bar-c', voices: [] }] },
  } },
});

describe('desktop snapshot persistence', () => {
  it('serializes writes and coalesces changes made while an older save is in flight', async () => {
    let release!: () => void;
    const first = new Promise<void>(resolve => { release = resolve; });
    const saved: number[] = [];
    const queue = new SaveQueue<ScoreSnapshot>(async value => { saved.push(value.editorRevision); if (value.editorRevision === 1) await first; }, vi.fn(), 10_000);
    queue.enqueue(snapshot(1));
    const flush = queue.flush();
    await Promise.resolve();
    queue.enqueue(snapshot(2));
    queue.enqueue(snapshot(3));
    expect(saved).toEqual([1]);
    release(); await flush;
    expect(saved).toEqual([1, 3]);
    queue.dispose();
  });

  it('retains the newest draft on failure and rejects flush so callers cannot adopt or navigate', async () => {
    const persist = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined);
    const queue = new SaveQueue<ScoreSnapshot>(persist, vi.fn(), 10_000);
    queue.enqueue(snapshot(4));
    await expect(queue.flush()).rejects.toThrow('disk full');
    queue.enqueue(snapshot(5));
    await queue.flush();
    expect(persist.mock.calls.map(call => call[0].editorRevision)).toEqual([4, 5]);
    queue.dispose();
  });

  it('captures a detached snapshot from immutable player state', () => {
    const value = snapshot(7);
    const state = { song: Object.freeze(value.song), documentIdentity: value.identity, editor: { revision: 7, selection: { partId: 10, measure: 1, voice: 0, beat: 0, string: 0 } } } as unknown as PlayerState;
    const captured = snapshotOf(state)!;
    captured.song.title = 'Edited';
    captured.identity!.entities[10]!.measures[0]!.id = 'changed';
    expect(value.song.title).toBe('Test');
    expect(value.identity!.entities[10]!.measures[0]!.id).toBe('bar-a');
    expect(captured.editorRevision).toBe(7);
  });
});

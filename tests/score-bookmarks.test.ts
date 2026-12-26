// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../packages/engine/src/core/identity';
import { captureScoreContext } from '../apps/desktop/src/renderer/score-context';
import {
  BOOKMARK_LIMIT, BOOKMARK_NAME_LIMIT, bookmarkKey, bookmarkSelection, bookmarkUpdate, filterBookmarks, readScoreBookmarks, writeScoreBookmarks,
} from '../apps/desktop/src/renderer/workspace/score-bookmarks';
import { scoreFixture } from './score-fixture';

function fixture() {
  const { song, ...identity } = createDocument(scoreFixture(), 'bookmarks');
  const score = { song, identity, editorRevision: 1 };
  const selection = { partId: 3, startMeasure: 0, endMeasure: 1 };
  const item = captureScoreContext(score, 'current', selection)!;
  return { score, selection, item };
}

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe('score bookmarks', () => {
  it('filters names, tracks and contained measures in the original order', () => {
    const { item } = fixture();
    const rows = [
      { item: { ...item, label: 'Lead Guitar', name: '副歌 Focus', startMeasure: 9, endMeasure: 17 } },
      { item: { ...item, label: 'Bass', name: '副歌 focus', startMeasure: 14, endMeasure: 18 } },
      { item: { ...item, label: 'Bass', name: 'Final', startMeasure: 34, endMeasure: 40 } },
    ];
    expect(filterBookmarks(rows, '  ')).toBe(rows);
    expect(filterBookmarks(rows, '副歌 ＦＯＣＵＳ')).toEqual(rows.slice(0, 2));
    expect(filterBookmarks(rows, 'focus  BASS')).toEqual([rows[1]]);
    expect(filterBookmarks(rows, '１６')).toEqual(rows.slice(0, 2));
    expect(filterBookmarks(rows, '17 至 18')).toEqual([rows[1]]);
    expect(filterBookmarks(rows, 'bass ３４–４０')).toEqual([rows[2]]);
    for (const query of ['41', '3', '16-15', 'guitar 18', 'final 14']) expect(filterBookmarks(rows, query)).toEqual([]);
  });

  it('prefers a complete name over incidental measure matches, preserving ties and numeric queries', () => {
    const { item } = fixture();
    const rows = [
      { item: { ...item, name: '复查 10', startMeasure: 20, endMeasure: 22 } },
      { item: { ...item, name: '复查 22', startMeasure: 44, endMeasure: 46 } },
      { item: { ...item, name: '复查 ２２', startMeasure: 15, endMeasure: 16 } },
      { item: { ...item, name: '22', startMeasure: 11, endMeasure: 12 } },
    ];
    expect(filterBookmarks(rows, '复查 ２２')).toEqual(rows.slice(1, 3));
    expect(filterBookmarks(rows, '22')).toEqual(rows);
  });

  it('isolates projects and saves names and identifiers without the score or draft', () => {
    const { item } = fixture();
    expect(readScoreBookmarks('a')).toEqual([]);
    const named = { ...item, name: 'Review', prompt: 'internal', song: 'internal' };
    expect(writeScoreBookmarks('a', [named])).toBe(true);
    expect(readScoreBookmarks('a')).toEqual([{ ...item, name: 'Review' }]);
    expect(localStorage.getItem(bookmarkKey('a'))).not.toContain('internal');
    expect(readScoreBookmarks('b')).toEqual([]);
    expect(writeScoreBookmarks('a', [])).toBe(true);
    expect(localStorage.getItem(bookmarkKey('a'))).toBeNull();
  });

  it('preserves valid loop speeds through a compatible update and tolerates older or invalid settings', () => {
    const { item, score } = fixture();
    const key = bookmarkKey('practice');
    const speeds = [undefined, 25, 85, 100, 200, 201, -5, 87, '95', null];
    localStorage.setItem(key, JSON.stringify(speeds.map((speed, i) => ({ ...item, id: String(i), speed }))));
    const saved = readScoreBookmarks('practice')!;
    expect(saved.map(row => row.speed)).toEqual([undefined, 25, 85, 100, 200, undefined, undefined, undefined, undefined, undefined]);
    const revised = bookmarkUpdate(score, 'edit', item.documentHash, saved[2]!, new Set(['current', 'edit']));
    expect(revised).toMatchObject({ speed: 85, revisionId: 'edit' });
    expect(writeScoreBookmarks('practice', [revised!])).toBe(true);
    expect(readScoreBookmarks('practice')?.[0]?.speed).toBe(85);
  });

  it('requires the revision, content, contiguous identities and displayed positions to agree', () => {
    const { score, selection, item } = fixture();
    expect(bookmarkSelection(score, 'current', undefined, item)).toEqual(selection);
    expect(bookmarkSelection(score, 'earlier', undefined, item)).toBeUndefined();
    expect(bookmarkSelection(score, 'current', 'different', item)).toBeUndefined();
    expect(bookmarkSelection(score, 'current', undefined, { ...item, startMeasure: 2, endMeasure: 3 })).toBeUndefined();
    score.identity.entities[3]!.measures.reverse();
    expect(bookmarkSelection(score, 'current', undefined, item)).toBeUndefined();
  });

  it('requires a known edit ancestor even for an identical score and never repairs a mismatched current bookmark', () => {
    const { score, item } = fixture();
    const lineage = new Set(['current', 'edit']);
    expect(bookmarkUpdate(score, 'edit', item.documentHash, item, lineage)).toEqual({ ...item, revisionId: 'edit' });
    expect(bookmarkUpdate(score, 'edit', item.documentHash, item, new Set(['edit']))).toBeUndefined();
    expect(bookmarkUpdate(score, 'current', 'changed', item, lineage)).toBeUndefined();
    expect(bookmarkUpdate(score, 'edit', item.documentHash, { ...item, partId: 'missing' }, lineage)).toBeUndefined();
  });

  it('rejects updates when an edit splits, reorders or removes the original measures', () => {
    const { score, item } = fixture();
    const ids = score.identity.entities[3]!.measures;
    const update = () => bookmarkUpdate(score, 'edit', 'changed', item, new Set(['current', 'edit']));
    ids.splice(1, 0, { id: 'inserted', voices: [] });
    expect(update()).toBeUndefined();
    ids.splice(1, 1);
    ids.reverse();
    expect(update()).toBeUndefined();
    ids.pop();
    expect(update()).toBeUndefined();
  });

  it('never treats broken data as an empty collection or writes invalid and oversized records', () => {
    const { item } = fixture();
    localStorage.setItem(bookmarkKey('a'), '{');
    expect(readScoreBookmarks('a')).toBeUndefined();
    localStorage.setItem(bookmarkKey('a'), '[{}]');
    expect(readScoreBookmarks('a')).toBeUndefined();
    expect(writeScoreBookmarks('a', [item, item])).toBe(false);
    expect(writeScoreBookmarks('a', [{ ...item, endMeasure: 1 }])).toBe(false);
    expect(writeScoreBookmarks('a', [{ ...item, name: 'x'.repeat(BOOKMARK_NAME_LIMIT + 1) }])).toBe(false);
    expect(writeScoreBookmarks('a', Array.from({ length: BOOKMARK_LIMIT + 1 }, (_, i) => ({ ...item, id: String(i) })))).toBe(false);
    expect(localStorage.getItem(bookmarkKey('a'))).toBe('[{}]');
  });

  it('keeps the previously saved collection on a storage write failure', () => {
    const { item } = fixture();
    expect(writeScoreBookmarks('a', [item])).toBe(true);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(writeScoreBookmarks('a', [{ ...item, name: 'New' }])).toBe(false);
    expect(readScoreBookmarks('a')).toEqual([item]);
  });
});

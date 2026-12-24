// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '../packages/engine/src/core/identity';
import { captureScoreContext } from '../apps/desktop/src/renderer/score-context';
import {
  BOOKMARK_LIMIT, BOOKMARK_NAME_LIMIT, bookmarkKey, bookmarkSelection, readScoreBookmarks, writeScoreBookmarks,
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

  it('requires the revision, content, contiguous identities and displayed positions to agree', () => {
    const { score, selection, item } = fixture();
    expect(bookmarkSelection(score, 'current', undefined, item)).toEqual(selection);
    expect(bookmarkSelection(score, 'earlier', undefined, item)).toBeUndefined();
    expect(bookmarkSelection(score, 'current', 'different', item)).toBeUndefined();
    expect(bookmarkSelection(score, 'current', undefined, { ...item, startMeasure: 2, endMeasure: 3 })).toBeUndefined();
    score.identity.entities[3]!.measures.reverse();
    expect(bookmarkSelection(score, 'current', undefined, item)).toBeUndefined();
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

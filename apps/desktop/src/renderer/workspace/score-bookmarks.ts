import * as z from 'zod/mini';
import { practiceSpeeds } from '@local-score/player-ui/practice';
import { MAX_PASSAGE_MEASURES, type ScoreContextAttachment, type ScoreSnapshot } from '../../shared/contracts';
import { writeLocalPreference } from '../local-preferences';
import { normalizeSearch } from '../lib/search';
import { resolveScoreContext, retargetScoreContext } from '../score-context';

export type ScoreBookmark = ScoreContextAttachment & { name?: string; speed?: number };
export const BOOKMARK_LIMIT = 24;
export const BOOKMARK_NAME_LIMIT = 64;
export const bookmarkKey = (projectId: string) => 'openmusic.score-bookmarks.v1.' + projectId;

// Number queries also find a bookmark that contains the requested measure.
export function filterBookmarks<T extends { item: ScoreBookmark; trackLabel?: string }>(rows: T[], query: string) {
  const text = normalizeSearch(query).trim();
  if (!text) return rows;
  const terms = text.replace(/(\d)\s*[-–—~至]\s*(?=\d)/g, '$1-').split(/\s+/).map(term => {
    const range = /^(\d+)(?:-(\d+))?$/.exec(term);
    return { term, range: range && { start: Number(range[1]), end: Number(range[2] ?? range[1]) } };
  });
  // A number in a complete name should not pick up unrelated measure ranges.
  if (terms.length !== 1 || !terms[0]?.range) {
    const exact = rows.filter(({ item }) => item.name && normalizeSearch(item.name) === text);
    if (exact.length) return exact;
  }
  return rows.filter(({ item, trackLabel }) => {
    // Match a displayed track number as a phrase. Bare numbers still mean measures.
    if (trackLabel && trackLabel !== item.label && !terms[0]?.range) {
      const displayed = normalizeSearch(trackLabel);
      if (displayed === text || displayed.startsWith(text + ' · ')) return true;
    }
    const label = normalizeSearch(`${item.name ?? ''} ${item.label}`);
    return terms.every(({ term, range }) => label.includes(term)
      || (range && item.startMeasure <= range.start && range.start <= range.end && range.end <= item.endMeasure));
  });
}

const identifier = z.string().check(z.minLength(1), z.maxLength(256));
const measureNumber = z.int().check(z.positive());
const bookmark = z.object({
  id: identifier, revisionId: identifier, documentHash: identifier, partId: identifier,
  startMeasure: measureNumber, endMeasure: measureNumber,
  measureIds: z.array(identifier).check(z.minLength(1), z.maxLength(MAX_PASSAGE_MEASURES)),
  label: z.string().check(z.maxLength(1000)),
  name: z.optional(z.string().check(z.maxLength(BOOKMARK_NAME_LIMIT))),
  // An unsupported speed does not invalidate the passage or the rest of the list.
  speed: z.catch(z.optional(z.number().check(z.refine(value => practiceSpeeds.includes(value)))), undefined),
}).check(z.refine(item => item.endMeasure - item.startMeasure + 1 === item.measureIds.length));
const bookmarks = z.array(bookmark).check(z.maxLength(BOOKMARK_LIMIT),
  z.refine(items => new Set(items.map(item => item.id)).size === items.length));

export function storedBookmarks(projectId: string) {
  try { return localStorage.getItem(bookmarkKey(projectId)); } catch { return undefined; }
}

// An unreadable collection must not be mistaken for an empty one and overwritten.
export function parseBookmarks(raw: string | null | undefined): ScoreBookmark[] | undefined {
  if (raw === undefined) return;
  try {
    return raw === null ? [] : bookmarks.safeParse(JSON.parse(raw)).data;
  } catch { return undefined; }
}

export function readScoreBookmarks(projectId: string) {
  return parseBookmarks(storedBookmarks(projectId));
}

export function writeScoreBookmarks(projectId: string, items: ScoreBookmark[]) {
  try {
    const key = bookmarkKey(projectId);
    writeLocalPreference(key, items.length ? JSON.stringify(bookmarks.parse(items)) : null);
    // The browser's storage event only reaches other windows.
    window.dispatchEvent(new Event(key));
    return true;
  } catch { return false; }
}

export function bookmarkSelection(score: ScoreSnapshot, revisionId: string | undefined, hash: string | undefined, item: ScoreBookmark) {
  const selection = resolveScoreContext(score, revisionId, item, hash);
  if (selection && selection.startMeasure + 1 === item.startMeasure && selection.endMeasure + 1 === item.endMeasure) return selection;
}

export function bookmarkUpdate(score: ScoreSnapshot, revisionId: string | undefined, hash: string | undefined,
  item: ScoreBookmark, compatibleRevisions: ReadonlySet<string>): ScoreBookmark | undefined {
  // Identical content alone cannot establish that an unrelated revision is the source of a saved bookmark.
  if (!revisionId || !hash || item.revisionId === revisionId || !compatibleRevisions.has(item.revisionId)) return;
  const target = retargetScoreContext(score, revisionId, item, hash, compatibleRevisions);
  if (target) return { ...target, name: item.name };
}

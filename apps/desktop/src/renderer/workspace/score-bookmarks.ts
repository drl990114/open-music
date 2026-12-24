import * as z from 'zod/mini';
import { MAX_PASSAGE_MEASURES, type ScoreContextAttachment, type ScoreSnapshot } from '../../shared/contracts';
import { resolveScoreContext } from '../score-context';

export type ScoreBookmark = ScoreContextAttachment & { name?: string };
export const BOOKMARK_LIMIT = 24;
export const BOOKMARK_NAME_LIMIT = 64;
export const bookmarkKey = (projectId: string) => 'openmusic.score-bookmarks.v1.' + projectId;

const identifier = z.string().check(z.minLength(1), z.maxLength(256));
const measureNumber = z.int().check(z.positive());
const bookmark = z.object({
  id: identifier, revisionId: identifier, documentHash: identifier, partId: identifier,
  startMeasure: measureNumber, endMeasure: measureNumber,
  measureIds: z.array(identifier).check(z.minLength(1), z.maxLength(MAX_PASSAGE_MEASURES)),
  label: z.string().check(z.maxLength(1000)),
  name: z.optional(z.string().check(z.maxLength(BOOKMARK_NAME_LIMIT))),
}).check(z.refine(item => item.endMeasure - item.startMeasure + 1 === item.measureIds.length));
const bookmarks = z.array(bookmark).check(z.maxLength(BOOKMARK_LIMIT),
  z.refine(items => new Set(items.map(item => item.id)).size === items.length));

// An unreadable collection must not be mistaken for an empty one and overwritten.
export function readScoreBookmarks(projectId: string): ScoreBookmark[] | undefined {
  try {
    const raw = localStorage.getItem(bookmarkKey(projectId));
    return raw === null ? [] : bookmarks.safeParse(JSON.parse(raw)).data;
  } catch { return undefined; }
}

export function writeScoreBookmarks(projectId: string, items: ScoreBookmark[]) {
  try {
    if (items.length) localStorage.setItem(bookmarkKey(projectId), JSON.stringify(bookmarks.parse(items)));
    else localStorage.removeItem(bookmarkKey(projectId));
    // Chromium batches DOM storage writes. Ask Electron to persist explicit changes
    // promptly, without sending the bookmark data over IPC. Normal flushing still
    // applies if this request is unavailable during shutdown.
    void window.openMusic?.invoke('settings.flushLocalStorage', undefined).catch(() => {});
    return true;
  } catch { return false; }
}

export function bookmarkSelection(score: ScoreSnapshot, revisionId: string | undefined, hash: string | undefined, item: ScoreBookmark) {
  const selection = resolveScoreContext(score, revisionId, item, hash);
  if (selection && selection.startMeasure + 1 === item.startMeasure && selection.endMeasure + 1 === item.endMeasure) return selection;
}

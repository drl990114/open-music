import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { bookmarkKey, parseBookmarks, storedBookmarks, writeScoreBookmarks, type ScoreBookmark } from './score-bookmarks';

/** Keep the toolbar and the navigator on the same version of the local list. */
export function useScoreBookmarks(projectId: string) {
  const subscribe = useCallback((notify: () => void) => {
    const key = bookmarkKey(projectId);
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) notify(); };
    window.addEventListener(key, notify);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(key, notify);
      window.removeEventListener('storage', storage);
    };
  }, [projectId]);
  const raw = useSyncExternalStore(subscribe, () => storedBookmarks(projectId));
  const items = useMemo(() => parseBookmarks(raw), [raw]);
  const save = (next: ScoreBookmark[]) => {
    // Another window may have saved a change before its storage event arrived.
    if (!items) return 'unavailable';
    const current = storedBookmarks(projectId);
    if (current === undefined) return 'unavailable';
    if (current !== raw) {
      window.dispatchEvent(new Event(bookmarkKey(projectId)));
      return 'changed';
    }
    return writeScoreBookmarks(projectId, next) ? 'saved' : 'unavailable';
  };
  return { items, save, raw };
}

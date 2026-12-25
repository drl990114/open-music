import { BookmarkCheck, BookmarkPlus, Check, Pencil, RefreshCw, Repeat, Search, Undo2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ScoreSnapshot } from '../../shared/contracts';
import { Input } from '../components/ui/input';
import { captureScoreContext } from '../score-context';
import { Button, type Translate } from '../ui';
import { measureRangeLabel } from '../workspace-utils';
import {
  BOOKMARK_LIMIT, BOOKMARK_NAME_LIMIT, bookmarkSelection, bookmarkUpdate, filterBookmarks, readScoreBookmarks, writeScoreBookmarks, type ScoreBookmark,
} from './score-bookmarks';

interface Props {
  projectId: string;
  revisionId?: string;
  hash?: string;
  compatibleRevisions: ReadonlySet<string>;
  score: ScoreSnapshot;
  range?: ScoreContextSelection;
  t: Translate;
  onLocate(selection: ScoreContextSelection): void;
  onLoop?(selection: ScoreContextSelection): void;
}

export function ScoreBookmarks({ projectId, revisionId, hash, compatibleRevisions, score, range, t, onLocate, onLoop }: Props) {
  const [items, setItems] = useState(() => readScoreBookmarks(projectId));
  const [removal, setRemoval] = useState<{ before: ScoreBookmark[]; item: ScoreBookmark; emptiedQuery?: string }>();
  const [editing, setEditing] = useState<string>();
  const [query, setQuery] = useState<string>();
  const [error, setError] = useState('');
  const searchButton = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => items?.map(item => ({
    item, selection: bookmarkSelection(score, revisionId, hash, item),
    update: bookmarkUpdate(score, revisionId, hash, item, compatibleRevisions),
  })), [items, score, revisionId, hash, compatibleRevisions]);
  useEffect(() => {
    if (!items?.length || editing) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || event.ctrlKey === event.metaKey || event.altKey || event.shiftKey
        || event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (!(event.target instanceof Element && event.target.closest('.om-measure-navigator'))) return;
      event.preventDefault();
      if (search.current) { search.current.focus(); search.current.select(); }
      else setQuery('');
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [items?.length, editing]);
  if (!items || !rows) return <p className="om-error" role="alert">{t('无法读取本机书签，仍可按小节定位。', 'Could not read local bookmarks. You can still go to a measure.')}</p>;

  // After removing an exact name such as "Review 15", don't replace it with
  // an unrelated bookmark that happens to cover measure 15.
  const visible = !query ? rows : query === removal?.emptiedQuery ? [] : filterBookmarks(rows, query);
  const searchLabel = t('查找书签', 'Find bookmarks');
  const closeSearch = () => {
    setQuery(undefined);
    requestAnimationFrame(() => (searchButton.current ?? addButton.current)?.focus());
  };
  const navigate = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (query === undefined || event.nativeEvent.isComposing || event.keyCode === 229
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Escape') { event.preventDefault(); closeSearch(); return; }
    if (editing) return;
    const fromSearch = event.target === search.current;
    const submit = fromSearch && event.key === 'Enter';
    if (!submit && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('.om-bookmark-locate:enabled') ?? []);
    const index = buttons.findIndex(button => event.target === button);
    if (!fromSearch && index < 0) return;
    event.preventDefault();
    if (submit && visible.length === 1 && !event.repeat) { buttons[0]?.click(); return; }
    const next = event.key === 'ArrowUp' ? (fromSearch ? buttons.length - 1 : index - 1) : index + 1;
    (buttons[next] ?? search.current)?.focus();
  };
  const saved = range && rows.some(({ selection }) => selection?.partId === range.partId
    && selection.startMeasure === range.startMeasure && selection.endMeasure === range.endMeasure);
  const full = items.length >= BOOKMARK_LIMIT;
  const canAdd = !!range && !!revisionId && !!score.identity && !saved && !full;
  const removedLabel = removal && [removal.item.name || removal.item.label,
    measureRangeLabel(removal.item.startMeasure, removal.item.endMeasure, t)].join(' · ');
  const save = (next: ScoreBookmark[], removed?: ScoreBookmark) => {
    if (!writeScoreBookmarks(projectId, next)) {
      setError(t('未能保存书签更改，请检查本机存储后重试。', 'Could not save bookmark changes. Check local storage and retry.'));
      return false;
    }
    // Only the last successful change can be undone, within this dialog.
    setRemoval(removed ? { before: items, item: removed, emptiedQuery: visible.length === 1 ? query : undefined } : undefined);
    setItems(next);
    setError('');
    return true;
  };
  const focusRow = (indexOrId: number | string) => requestAnimationFrame(() => {
    const row = typeof indexOrId === 'number' ? list.current?.children[indexOrId]
      : Array.from(list.current?.children ?? []).find(el => el.getAttribute('data-bookmark-id') === indexOrId);
    const target = row?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    (target ?? search.current ?? addButton.current)?.focus();
  });
  const add = () => {
    if (!canAdd) return;
    const item = captureScoreContext(score, revisionId, range);
    if (!item) { setError(t('当前片段无法保存为书签。', 'This passage cannot be bookmarked.')); return; }
    if (save([item, ...items])) focusRow(0);
  };

  return <section className="om-score-bookmarks" aria-label={t('本机书签', 'Local bookmarks')}
    data-searching={query !== undefined || undefined} onKeyDown={navigate}>
    {query !== undefined ? <div className="om-project-search">
      <Search size={15} aria-hidden="true" />
      <Input ref={search} variant="inline" autoFocus autoComplete="off" maxLength={120} aria-label={searchLabel}
        placeholder={t('书签名、音轨或小节号', 'Name, track or measure')} value={query}
        readOnly={!!editing} onChange={event => setQuery(event.target.value)} />
      <span role="status">{visible.length} / {items.length}</span>
      <Button tone="ghost" size="icon" aria-label={t('关闭书签查找', 'Close bookmark search')} onClick={closeSearch}><X size={15} /></Button>
    </div> : <header>
      <h3>{t('本机书签', 'Local bookmarks')} <span>{items.length} / {BOOKMARK_LIMIT}</span></h3>
      <Button ref={addButton} tone="ghost" size="sm" aria-disabled={!canAdd} onClick={add}>
        {saved ? <><BookmarkCheck size={15} />{t('已收藏', 'Bookmarked')}</>
          : <><BookmarkPlus size={15} />{t('收藏此范围', 'Bookmark range')}</>}
      </Button>
      {!!items.length && <Button ref={searchButton} tone="ghost" size="icon" aria-label={searchLabel}
        aria-keyshortcuts="Meta+F Control+F" title={searchLabel + ' (⌘ / Ctrl + F)'} onClick={() => setQuery('')}>
        <Search size={15} />
      </Button>}
    </header>}
    {error && !removal && <p className="om-error" role="alert">{error}</p>}
    {full && !saved && query === undefined && <p className="om-context-help">{t('书签已满，请先移除不需要的书签。', 'Remove a bookmark to make room for a new one.')}</p>}
    {query !== undefined && !visible.length && <p className="om-context-help">{t('没有匹配的书签。', 'No matching bookmarks.')}</p>}
    {!!visible.length && <ul ref={list}>
      {visible.map(({ item, selection, update }, index) => {
        const measures = measureRangeLabel(item.startMeasure, item.endMeasure, t);
        const label = [item.name, item.label, measures].filter(Boolean).join(' · ');
        const status = update ? t('原版本', 'Earlier revision') : t('当前版本不可用', 'Unavailable in this revision');
        const newRange = update && measureRangeLabel(update.startMeasure, update.endMeasure, t);
        const target = update && [item.name, update.label, newRange].filter(Boolean).join(' · ');
        const finish = () => { setEditing(undefined); setError(''); focusRow(index); };
        return <li key={item.id} data-bookmark-id={item.id}>
          {editing === item.id ? <form className="om-bookmark-edit" onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.stopPropagation();
              finish();
            }
          }} onSubmit={event => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
            if (save(items.map(entry => entry.id === item.id ? { ...entry, name: name || undefined } : entry))) finish();
          }}>
            <Input name="name" autoFocus autoComplete="off" maxLength={BOOKMARK_NAME_LIMIT} defaultValue={item.name}
              aria-label={t('书签名称', 'Bookmark name')} placeholder={item.label} onFocus={event => event.target.select()} />
            <Button tone="ghost" size="icon" type="submit" aria-label={t('保存书签名称', 'Save bookmark name')}><Check size={15} /></Button>
            <Button tone="ghost" size="icon" onClick={finish} aria-label={t('取消重命名', 'Cancel rename')}><X size={15} /></Button>
          </form> : <>
            <Button tone="ghost" size="sm" className="om-bookmark-locate" disabled={!selection} title={label}
              aria-label={selection ? label : t(`${label}，${status}`, `${label}, ${status.toLowerCase()}`)}
              onClick={() => { if (selection) onLocate(selection); }}>
              <span>{item.name && <strong>{item.name}</strong>}<span>{item.label}</span></span>
              <span>{measures}{!selection && <small>{status}</small>}</span>
            </Button>
            {selection && <Button tone="ghost" size="icon" disabled={!onLoop}
              aria-label={t(`循环试听书签 ${label}`, `Loop bookmark ${label}`)} title={t('循环试听书签', 'Loop bookmark')}
              onClick={() => onLoop?.(selection)}><Repeat size={14} /></Button>}
            <Button tone="ghost" size="icon" aria-label={t(`重命名书签 ${label}`, `Rename bookmark ${label}`)}
              title={t('重命名书签', 'Rename bookmark')} onClick={() => setEditing(item.id)}><Pencil size={14} /></Button>
            <Button tone="ghost" size="icon" aria-label={t(`移除书签 ${label}`, `Remove bookmark ${label}`)}
              title={t('移除书签', 'Remove bookmark')} onClick={() => {
                if (save(items.filter(entry => entry.id !== item.id), item)) focusRow(Math.min(index, visible.length - 2));
              }}><X size={15} /></Button>
            {update && <Button tone="ghost" size="sm" className="om-bookmark-update" title={target}
              aria-label={t(`更新书签并定位 ${target}`, `Update and go to ${target}`)} onClick={() => {
                const next = bookmarkSelection(score, revisionId, hash, update);
                if (next && save(items.map(entry => entry.id === item.id ? update : entry))) onLocate(next);
              }}>
              <RefreshCw size={13} />{t('更新并定位', 'Update and go')}
              <span className="ml-auto truncate">{update.label}</span>
              <span className="tabular-nums">{newRange}</span>
            </Button>}
          </>}
        </li>;
      })}
    </ul>}
    {removal && <div className="om-bookmark-undo">
      <div className="min-w-0">
        <p role="status" title={removedLabel} className="truncate">{t('已移除', 'Removed')} · {removedLabel}</p>
        {error && <p role="alert" className="om-error">{error}</p>}
      </div>
      <Button tone="ghost" size="sm" disabled={!!editing} onClick={() => {
        if (save(removal.before)) focusRow(removal.item.id);
      }}><Undo2 size={14} />{t('撤销移除', 'Undo removal')}</Button>
    </div>}
  </section>;
}

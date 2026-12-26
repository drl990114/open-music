import { BookmarkCheck, BookmarkPlus, Check, Gauge, Pencil, RefreshCw, Repeat, Search, Undo2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import { practiceSpeeds } from '@local-score/player-ui/practice';
import { MAX_PASSAGE_MEASURES, type ScoreSnapshot } from '../../shared/contracts';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import { Input } from '../components/ui/input';
import type { PracticeState } from '../PlayerPane';
import { captureScoreContext, sameScorePassage } from '../score-context';
import { Button, type Translate } from '../ui';
import { measureRangeLabel } from '../workspace-utils';
import {
  BOOKMARK_LIMIT, BOOKMARK_NAME_LIMIT, bookmarkSelection, bookmarkUpdate, filterBookmarks, readScoreBookmarks, storedBookmarks, type ScoreBookmark,
} from './score-bookmarks';
import { useScoreBookmarks } from './useScoreBookmarks';

interface Props {
  projectId: string;
  revisionId?: string;
  hash?: string;
  compatibleRevisions: ReadonlySet<string>;
  score: ScoreSnapshot;
  trackLabels: ReadonlyMap<number, string>;
  range?: ScoreContextSelection;
  practice?: PracticeState;
  startingLoop: boolean;
  t: Translate;
  onLocate(selection: ScoreContextSelection): void;
  onLoop(selection: ScoreContextSelection, speed?: number): void;
}

interface BookmarkButtonProps extends Pick<Props, 'projectId' | 'revisionId' | 'hash' | 'score' | 't'> {
  range: ScoreContextSelection;
  disabled: boolean;
  onError(message: string): void;
  onFocusScore(): void;
}

function saveError(reason: 'changed' | 'unavailable', t: Translate) {
  return reason === 'changed'
    ? t('书签已在其他窗口更新，请核对后重试。', 'Bookmarks changed in another window. Check the list and try again.')
    : t('未能保存书签更改，请检查本机存储后重试。', 'Could not save bookmark changes. Check local storage and retry.');
}

export function BookmarkSelectionButton({ projectId, revisionId, hash, score, range, disabled, t, onError, onFocusScore }: BookmarkButtonProps) {
  const { items, save } = useScoreBookmarks(projectId);
  const matches = (item: ScoreBookmark) => item.startMeasure === range.startMeasure + 1 && item.endMeasure === range.endMeasure + 1
    && bookmarkSelection(score, revisionId, hash, item)?.partId === range.partId;
  const saved = items?.some(matches);
  const label = saved ? t('选区已收藏', 'Selection bookmarked') : t('收藏选区', 'Bookmark selection');
  const reason = !items ? t('无法读取本机书签。', 'Could not read local bookmarks.')
    : saved ? label
    : items.length >= BOOKMARK_LIMIT ? t('书签已满，请先移除不需要的书签。', 'Bookmark limit reached. Remove a bookmark to make room.')
    : range.endMeasure - range.startMeasure >= MAX_PASSAGE_MEASURES ? t('每次最多收藏 1,024 小节。', 'Bookmark up to 1,024 measures at a time.')
    : !revisionId || !score.identity ? t('曲谱尚未就绪。', 'The score is not ready.') : '';
  const add = (focusScore: boolean) => {
    if (saved) return;
    if (reason || !revisionId || !items) { onError(reason); return; }
    const item = captureScoreContext(score, revisionId, range, 'bookmark');
    if (!item) { onError(t('当前片段无法保存为书签。', 'This passage cannot be bookmarked.')); return; }
    const result = save([item, ...items]);
    if (result === 'saved' || (result === 'changed' && readScoreBookmarks(projectId)?.some(matches))) {
      onError('');
      if (focusScore) onFocusScore();
    } else onError(saveError(result, t));
  };
  return <Button tone="ghost" size="icon" aria-label={label} aria-keyshortcuts={saved ? undefined : 'B'}
    aria-description={!saved && reason || undefined} title={reason || label + ' (B)'} onClick={event => add(event.detail > 0)}
    disabled={disabled} aria-disabled={!!reason} className={saved ? 'text-[var(--accent)]' : undefined}>
    {saved ? <BookmarkCheck size={15} aria-hidden="true" /> : <BookmarkPlus size={15} aria-hidden="true" />}
  </Button>;
}

function BookmarkSpeed({ label, speed, current, follow, description, t, onChange }: {
  label: string; speed?: number; current?: number; follow: string; description: string; t: Translate;
  onChange(speed?: number): void;
}) {
  const name = t(`书签速度 ${label}`, `Bookmark speed ${label}`);
  const choice = (value?: number) => {
    const text = value === undefined ? follow : value + '%';
    return <DropdownMenuItem key={text} textValue={text} aria-current={speed === value || undefined}
      onSelect={() => { if (speed !== value) onChange(value); }}>
      {text}{speed === value && <Check className="ml-auto" aria-hidden="true" />}
    </DropdownMenuItem>;
  };
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button tone="ghost" size="sm" className="om-bookmark-speed" aria-label={name}
        aria-description={description} title={t('设置书签循环速度', 'Set bookmark loop speed') + ' · ' + description}>
        {speed === undefined ? <Gauge size={14} aria-hidden="true" /> : speed + '%'}
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" aria-label={name} className="tabular-nums">
      {current !== undefined && current !== speed && practiceSpeeds.includes(current) &&
        <DropdownMenuItem onSelect={() => onChange(current)}>
          {t(`保存当前速度 · ${current}%`, `Save current speed · ${current}%`)}
        </DropdownMenuItem>}
      {choice()}<DropdownMenuSeparator />{practiceSpeeds.map(speed => choice(speed))}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function ScoreBookmarks({ projectId, revisionId, hash, compatibleRevisions, score, trackLabels, range, practice, startingLoop, t, onLocate, onLoop }: Props) {
  const { items, save: persist, raw } = useScoreBookmarks(projectId);
  const [removal, setRemoval] = useState<{ index: number; after: string | null | undefined; item: ScoreBookmark; emptiedQuery?: string }>();
  const [editing, setEditing] = useState<ScoreBookmark>();
  const [query, setQuery] = useState<string>();
  const [error, setError] = useState('');
  const searchButton = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const focusedResult = useRef<HTMLLIElement | undefined>(undefined);
  useLayoutEffect(() => {
    // A storage event can remove the focused row, including its portaled menu.
    if (!focusedResult.current || focusedResult.current.isConnected) return;
    focusedResult.current = undefined;
    if (document.activeElement === document.body) (search.current ?? addButton.current)?.focus();
  }, [raw]);
  const rows = useMemo(() => items?.map(item => {
    const selection = bookmarkSelection(score, revisionId, hash, item);
    return {
      item, selection, trackLabel: (selection && trackLabels.get(selection.partId)) ?? item.label,
      update: bookmarkUpdate(score, revisionId, hash, item, compatibleRevisions),
    };
  }), [items, score, revisionId, hash, compatibleRevisions, trackLabels]);
  const editedRow = editing && rows?.find(row => row.item.id === editing.id);
  useEffect(() => {
    if (removal && removal.after !== raw) setRemoval(undefined);
    if (editing && !editedRow) {
      setEditing(undefined);
      setError(t('这条书签已在其他窗口移除。', 'This bookmark was removed in another window.'));
      (search.current ?? addButton.current)?.focus();
    }
  }, [removal, raw, editing, editedRow, t]);
  useEffect(() => {
    if (!items?.length || editing || startingLoop) return;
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
  }, [items?.length, editing, startingLoop]);
  if (!items || !rows) return <p className="om-error" role="alert">{t('无法读取本机书签，仍可按小节定位。', 'Could not read local bookmarks. You can still go to a measure.')}</p>;

  // After removing an exact name such as "Review 15", don't replace it with
  // an unrelated bookmark that happens to cover measure 15.
  const filtered = !query ? rows : query === removal?.emptiedQuery ? [] : filterBookmarks(rows, query);
  // Keep the input mounted if a remote rename stops matching the active filter.
  const visible = editedRow && !filtered.includes(editedRow) ? [editedRow, ...filtered] : filtered;
  const searchLabel = t('查找书签', 'Find bookmarks');
  const closeSearch = () => {
    setQuery(undefined);
    requestAnimationFrame(() => (searchButton.current ?? addButton.current)?.focus());
  };
  const navigate = (event: ReactKeyboardEvent<HTMLElement>) => {
    // Radix portals bubble through React. Escape in the speed menu belongs to that menu.
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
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
  const follow = t('使用作品速度', 'Use score speed') + (practice?.scoreSpeed === undefined ? '' : ' · ' + practice.scoreSpeed + '%');
  const canAdd = !!range && !!revisionId && !!score.identity && !saved && !full;
  const trackName = (item: ScoreBookmark) => {
    const selection = bookmarkSelection(score, revisionId, hash, item);
    return (selection && trackLabels.get(selection.partId)) ?? item.label;
  };
  const removedLabel = removal && [removal.item.name || trackName(removal.item),
    measureRangeLabel(removal.item.startMeasure, removal.item.endMeasure, t)].join(' · ');
  const save = (next: ScoreBookmark[], removed?: ScoreBookmark) => {
    const result = persist(next);
    if (result !== 'saved') {
      setError(saveError(result, t));
      return false;
    }
    // Only the last successful change can be undone, within this dialog.
    setRemoval(removed ? {
      index: items.indexOf(removed), after: storedBookmarks(projectId), item: removed,
      emptiedQuery: visible.length === 1 ? query : undefined,
    } : undefined);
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
    const item = captureScoreContext(score, revisionId, range, 'bookmark');
    if (!item) { setError(t('当前片段无法保存为书签。', 'This passage cannot be bookmarked.')); return; }
    if (save([item, ...items])) focusRow(0);
  };

  return <section className="om-score-bookmarks" inert={startingLoop} aria-label={t('本机书签', 'Local bookmarks')}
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
      {visible.map(({ item, selection, update, trackLabel: track }, index) => {
        const measures = measureRangeLabel(item.startMeasure, item.endMeasure, t);
        const label = [item.name, track, measures].filter(Boolean).join(' · ');
        const speedDescription = item.speed === undefined ? follow : t(`已保存速度 · ${item.speed}%`, `Saved speed · ${item.speed}%`);
        const status = update ? t('原版本', 'Earlier revision') : t('当前版本不可用', 'Unavailable in this revision');
        const newRange = update && measureRangeLabel(update.startMeasure, update.endMeasure, t);
        // A newer version may already have its own name and speed, even if filtered out.
        const existing = update && rows.find(row => row.selection && sameScorePassage(row.item, update));
        const newTrack = update && trackName(update);
        const target = update && [existing ? existing.item.name : item.name, newTrack, newRange].filter(Boolean).join(' · ');
        const finish = () => { setEditing(undefined); setError(''); focusRow(index); };
        return <li key={item.id} data-bookmark-id={item.id} onFocusCapture={event => { focusedResult.current = event.currentTarget; }}>
          {editing?.id === item.id ? <form className="om-bookmark-edit" onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.stopPropagation();
              finish();
            }
          }} onSubmit={event => {
            event.preventDefault();
            if (editing.name !== item.name || !sameScorePassage(editing, item)) {
              setError(t('这条书签已在其他窗口更改。请保留需要的文字，取消后重新编辑。', 'This bookmark changed in another window. Copy your text, then cancel and edit again.'));
              return;
            }
            const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
            if (save(items.map(entry => entry.id === item.id ? { ...entry, name: name || undefined } : entry))) finish();
          }}>
            <Input name="name" autoFocus autoComplete="off" maxLength={BOOKMARK_NAME_LIMIT} defaultValue={item.name}
              aria-label={t('书签名称', 'Bookmark name')} placeholder={track} onFocus={event => event.target.select()} />
            <Button tone="ghost" size="icon" type="submit" aria-label={t('保存书签名称', 'Save bookmark name')}><Check size={15} /></Button>
            <Button tone="ghost" size="icon" onClick={finish} aria-label={t('取消重命名', 'Cancel rename')}><X size={15} /></Button>
          </form> : <>
            <Button tone="ghost" size="sm" className="om-bookmark-locate" disabled={!selection || startingLoop} title={label}
              aria-label={selection ? label : t(`${label}，${status}`, `${label}, ${status.toLowerCase()}`)}
              onClick={() => { if (selection) onLocate(selection); }}>
              <span>{item.name && <strong>{item.name}</strong>}<span>{track}</span></span>
              <span>{measures}{!selection && <small>{status}</small>}</span>
            </Button>
            {selection && <Button tone="ghost" size="icon" disabled={startingLoop}
              aria-label={t(`循环试听书签 ${label}`, `Loop bookmark ${label}`)} aria-description={speedDescription}
              title={t('循环试听书签', 'Loop bookmark') + ' · ' + speedDescription}
              onClick={() => onLoop(selection, item.speed)}><Repeat size={14} /></Button>}
            {selection && <BookmarkSpeed label={label} speed={item.speed} current={practice?.speed} follow={follow} description={speedDescription} t={t}
              onChange={speed => save(items.map(entry => entry.id === item.id ? { ...entry, speed } : entry))} />}
            <Button tone="ghost" size="icon" aria-label={t(`重命名书签 ${label}`, `Rename bookmark ${label}`)}
              title={t('重命名书签', 'Rename bookmark')} onClick={() => setEditing(item)}><Pencil size={14} /></Button>
            <Button tone="ghost" size="icon" aria-label={t(`移除书签 ${label}`, `Remove bookmark ${label}`)}
              title={t('移除书签', 'Remove bookmark')} onClick={() => {
                if (save(items.filter(entry => entry.id !== item.id), item)) focusRow(Math.min(index, visible.length - 2));
              }}><X size={15} /></Button>
            {update && <Button tone="ghost" size="sm" className="om-bookmark-update" title={target}
              aria-label={existing ? t(`定位已有书签 ${target}`, `Go to existing bookmark ${target}`)
                : t(`更新书签并定位 ${target}`, `Update and go to ${target}`)} onClick={() => {
                if (existing?.selection) { onLocate(existing.selection); return; }
                const next = bookmarkSelection(score, revisionId, hash, update);
                if (next && save(items.map(entry => entry.id === item.id ? update : entry))) onLocate(next);
              }}>
              {existing ? <><BookmarkCheck size={13} />{t('定位已有书签', 'Go to existing bookmark')}</>
                : <><RefreshCw size={13} />{t('更新并定位', 'Update and go')}</>}
              <span className="ml-auto truncate">{newTrack}</span>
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
        if (removal.after !== raw) return;
        const next = items.slice();
        next.splice(removal.index, 0, removal.item);
        if (save(next)) focusRow(removal.item.id);
      }}><Undo2 size={14} />{t('撤销移除', 'Undo removal')}</Button>
    </div>}
  </section>;
}

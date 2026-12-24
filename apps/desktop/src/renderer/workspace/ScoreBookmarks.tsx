import { BookmarkCheck, BookmarkPlus, Check, Pencil, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ScoreSnapshot } from '../../shared/contracts';
import { Input } from '../components/ui/input';
import { captureScoreContext } from '../score-context';
import { Button, type Translate } from '../ui';
import { measureRangeLabel } from '../workspace-utils';
import {
  BOOKMARK_LIMIT, BOOKMARK_NAME_LIMIT, bookmarkSelection, readScoreBookmarks, writeScoreBookmarks, type ScoreBookmark,
} from './score-bookmarks';

interface Props {
  projectId: string;
  revisionId?: string;
  hash?: string;
  score: ScoreSnapshot;
  range?: ScoreContextSelection;
  t: Translate;
  onLocate(selection: ScoreContextSelection): void;
}

export function ScoreBookmarks({ projectId, revisionId, hash, score, range, t, onLocate }: Props) {
  const [items, setItems] = useState(() => readScoreBookmarks(projectId));
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => items?.map(item => ({ item, selection: bookmarkSelection(score, revisionId, hash, item) })),
    [items, score, revisionId, hash]);
  if (!items || !rows) return <p className="om-error" role="alert">{t('无法读取本机书签，仍可按小节定位。', 'Could not read local bookmarks. You can still go to a measure.')}</p>;

  const saved = range && rows.some(({ selection }) => selection?.partId === range.partId
    && selection.startMeasure === range.startMeasure && selection.endMeasure === range.endMeasure);
  const full = items.length >= BOOKMARK_LIMIT;
  const canAdd = !!range && !!revisionId && !!score.identity && !saved && !full;
  const save = (next: ScoreBookmark[]) => {
    if (!writeScoreBookmarks(projectId, next)) {
      setError(t('未能保存书签更改，请检查本机存储后重试。', 'Could not save bookmark changes. Check local storage and retry.'));
      return false;
    }
    setItems(next);
    setError('');
    return true;
  };
  const focusRow = (index: number) => requestAnimationFrame(() => {
    const target = list.current?.children[index]?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    (target ?? addButton.current)?.focus();
  });
  const add = () => {
    if (!canAdd) return;
    const item = captureScoreContext(score, revisionId, range);
    if (!item) { setError(t('当前片段无法保存为书签。', 'This passage cannot be bookmarked.')); return; }
    if (save([item, ...items])) focusRow(0);
  };

  return <section className="om-score-bookmarks" aria-label={t('本机书签', 'Local bookmarks')}>
    <header>
      <h3>{t('本机书签', 'Local bookmarks')} <span>{items.length} / {BOOKMARK_LIMIT}</span></h3>
      <Button ref={addButton} tone="ghost" size="sm" aria-disabled={!canAdd} onClick={add}>
        {saved ? <><BookmarkCheck size={15} />{t('已收藏', 'Bookmarked')}</>
          : <><BookmarkPlus size={15} />{t('收藏此范围', 'Bookmark range')}</>}
      </Button>
    </header>
    {error && <p className="om-error" role="alert">{error}</p>}
    {full && !saved && <p className="om-context-help">{t('书签已满，请先移除不需要的书签。', 'Remove a bookmark to make room for a new one.')}</p>}
    {!!items.length && <ul ref={list}>
      {rows.map(({ item, selection }, index) => {
        const measures = measureRangeLabel(item.startMeasure, item.endMeasure, t);
        const label = [item.name, item.label, measures].filter(Boolean).join(' · ');
        const finish = () => { setEditing(undefined); setError(''); focusRow(index); };
        return <li key={item.id}>
          {editing === item.id ? <form className="om-bookmark-edit" onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) finish();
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
              aria-label={selection ? label : t(`${label}，当前版本不可用`, `${label}, unavailable in this revision`)}
              onClick={() => { if (selection) onLocate(selection); }}>
              <span>{item.name && <strong>{item.name}</strong>}<span>{item.label}</span></span>
              <span>{measures}{!selection && <small>{t('当前版本不可用', 'Unavailable in this revision')}</small>}</span>
            </Button>
            <Button tone="ghost" size="icon" aria-label={t(`重命名书签 ${label}`, `Rename bookmark ${label}`)}
              title={t('重命名书签', 'Rename bookmark')} onClick={() => setEditing(item.id)}><Pencil size={14} /></Button>
            <Button tone="ghost" size="icon" aria-label={t(`移除书签 ${label}`, `Remove bookmark ${label}`)}
              title={t('移除书签', 'Remove bookmark')} onClick={() => {
                if (save(items.filter(entry => entry.id !== item.id))) focusRow(Math.min(index, items.length - 2));
              }}><X size={15} /></Button>
          </>}
        </li>;
      })}
    </ul>}
  </section>;
}

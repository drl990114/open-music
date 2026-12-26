import { Bookmark, ChevronDown, ListMusic } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ScoreSnapshot } from '../shared/contracts';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './components/ui/dropdown-menu';
import { sameScoreSelection } from './score-context';
import { Button, Dialog, SelectField, type Translate } from './ui';
import { measureRangeLabel } from './workspace-utils';
import { MeasureRangeField, SectionChoices } from './workspace/MeasureRangeField';
import { measureRangeInput, parseMeasureRange, scoreSections } from './workspace/measure-navigation';
import { bookmarkSelection } from './workspace/score-bookmarks';
import { useScoreBookmarks } from './workspace/useScoreBookmarks';

interface PassagePickerProps {
  projectId: string;
  revisionId?: string;
  hash?: string;
  score: ScoreSnapshot;
  initial?: ScoreContextSelection;
  scoreSelection?: ScoreContextSelection;
  replacing: boolean;
  attached: ScoreContextSelection[];
  trackLabels: ReadonlyMap<number, string>;
  t: Translate;
  onClose(): void;
  onSelect(selection: ScoreContextSelection): boolean;
  onSavedFocus(): void;
}

export function PassagePicker({ projectId, revisionId, hash, score, initial, scoreSelection, replacing, attached, trackLabels, t, onClose, onSelect, onSavedFocus }: PassagePickerProps) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const saved = useRef(false);
  const picked = useRef(false);
  const parts = score.song.parts.filter(part => part.measures.length && score.identity?.entities[part.partId]);
  const [partId, setPartId] = useState(initial?.partId ?? parts.find(item => item.partId === score.selection?.partId)?.partId ?? parts[0]?.partId);
  const [value, setValue] = useState(() => measureRangeInput(initial) || (replacing ? '' : '1'));
  const part = parts.find(item => item.partId === partId);
  const count = part?.measures.length ?? 0;
  const selection = part && parseMeasureRange(value, part.partId, count);
  const duplicate = selection && attached.some(other => sameScoreSelection(other, selection));
  const unchanged = replacing && selection && sameScoreSelection(initial, selection);
  const suggestion = scoreSelection && !sameScoreSelection(selection, scoreSelection) &&
    parts.find(item => item.partId === scoreSelection.partId && scoreSelection.endMeasure < item.measures.length);
  const suggestionLabel = suggestion && scoreSelection
    ? `${trackLabels.get(suggestion.partId) ?? suggestion.name} · ${measureRangeLabel(scoreSelection.startMeasure + 1, scoreSelection.endMeasure + 1, t)}`
    : undefined;
  const { items } = useScoreBookmarks(projectId);
  const bookmarks = useMemo(() => items?.flatMap(item => {
    const range = bookmarkSelection(score, revisionId, hash, item);
    if (!range) return [];
    const track = trackLabels.get(range.partId) ?? item.label;
    return [{ id: item.id, name: item.name ? `${item.name} · ${track}` : track, range }];
  }) ?? [], [items, score, revisionId, hash, trackLabels]);
  const sections = useMemo(() => part ? scoreSections(score.song, part.partId) : [], [score.song, part]);
  const menu = sections.length && bookmarks.length ? t('段落与书签', 'Sections and bookmarks')
    : sections.length ? t('按段落选择', 'Sections') : t('从书签选择', 'Bookmarks');
  const rangeHint = !count ? t('此曲谱没有可添加的片段。', 'This score has no passages to attach.')
    : count === 1 ? t('此音轨只有第 1 小节。', 'This track has only one measure.')
    : t(`共 ${count} 小节。可输入 1 或 1–2。`, `${count} measures. Enter 1 or 1–2.`);
  const hint = suggestionLabel && (unchanged || !value.trim())
    ? t(`谱面已选 · ${suggestionLabel}`, `Selected on score · ${suggestionLabel}`) : rangeHint;
  const focusRange = () => { field.current?.focus(); field.current?.select(); };
  const fillRange = (range: ScoreContextSelection) => {
    setPartId(range.partId);
    setValue(measureRangeInput(range));
  };
  const prefill = (range: ScoreContextSelection) => {
    picked.current = true;
    fillRange(range);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (selection && !duplicate && !unchanged) saved.current = onSelect(selection);
  };
  const action = replacing ? t('替换片段', 'Replace passage') : t('添加片段', 'Add passage');
  return <Dialog title={replacing ? t('重新选择片段', 'Reselect passage') : t('选择曲谱片段', 'Choose score passage')} closeLabel={t('关闭', 'Close')} onClose={onClose}
    onOpenAutoFocus={event => { event.preventDefault(); focusRange(); }}
    onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
    onCloseAutoFocus={event => {
      if (!saved.current) return;
      event.preventDefault();
      onSavedFocus();
    }}>
    <form className="om-passage-picker" onSubmit={save}>
      <label htmlFor={id + '-track'}>{t('音轨', 'Track')}</label>
      <SelectField id={id + '-track'} aria-label={t('音轨', 'Track')} value={partId === undefined ? '' : String(partId)}
        onValueChange={next => setPartId(Number(next))} disabled={!parts.length}
        options={parts.map(item => ({ value: String(item.partId), label: trackLabels.get(item.partId) ?? item.name }))} />
      <MeasureRangeField id={id} field={field} count={count} value={value} onChange={setValue} invalid={!selection && !!value.trim()}
        error={duplicate ? t('这个片段已添加。', 'This passage is already attached.') : undefined} hint={hint} t={t}>
        {scoreSelection && suggestionLabel ? <Button type="button" size="sm" title={suggestionLabel}
          aria-description={suggestionLabel} onClick={() => {
            fillRange(scoreSelection);
            field.current?.focus();
          }}>{t('使用谱面选区', 'Use score selection')}</Button> : null}
      </MeasureRangeField>
      <div className="om-form-actions">
        {sections.length || bookmarks.length ? <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button tone="ghost" className="mr-auto" size="sm">
              <ListMusic size={15} aria-hidden="true" />{menu}<ChevronDown size={14} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" aria-label={menu} onCloseAutoFocus={event => {
            if (!picked.current) return;
            picked.current = false;
            event.preventDefault();
            focusRange();
          }}>
            <SectionChoices sections={sections} current={selection} onChoose={prefill} t={t} />
            {sections.length && bookmarks.length ? <DropdownMenuSeparator /> : null}
            {bookmarks.map(({ id: bookmarkId, name, range }) => <DropdownMenuItem key={bookmarkId} textValue={name}
              aria-current={sameScoreSelection(selection, range) || undefined} onSelect={() => prefill(range)}>
              <Bookmark size={14} aria-hidden="true" /><span className="truncate" title={name}>{name}</span>
              <span className="ml-auto shrink-0 pl-4 text-xs text-[var(--muted)] tabular-nums">{measureRangeLabel(range.startMeasure + 1, range.endMeasure + 1, t)}</span>
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu> : null}
        <Button tone="ghost" onClick={onClose}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" tone="primary" disabled={!selection || duplicate || unchanged}>{action}</Button>
      </div>
    </form>
  </Dialog>;
}

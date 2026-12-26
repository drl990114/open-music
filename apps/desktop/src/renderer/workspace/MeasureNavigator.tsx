import { ChevronDown, ListMusic, LoaderCircle, Repeat } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ScoreSnapshot } from '../../shared/contracts';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../components/ui/dropdown-menu';
import type { PracticeState } from '../PlayerPane';
import { Button, Dialog, SelectField, type Translate } from '../ui';
import { MeasureRangeField, SectionChoices } from './MeasureRangeField';
import { measureRangeInput, parseMeasureRange, scoreSections } from './measure-navigation';
import { ScoreBookmarks } from './ScoreBookmarks';

interface Props {
  projectId: string;
  revisionId?: string;
  hash?: string;
  compatibleRevisions: ReadonlySet<string>;
  score: ScoreSnapshot;
  trackLabels: ReadonlyMap<number, string>;
  practice?: PracticeState;
  initial?: ScoreContextSelection;
  t: Translate;
  onLocate(selection: ScoreContextSelection): boolean;
  startingLoop: boolean;
  onLoop(selection: ScoreContextSelection, speed?: number): Promise<boolean>;
  error: string;
  onError(message: string): void;
  onFocusScore(): boolean;
  onClose(): void;
}

export function MeasureNavigator({ projectId, revisionId, hash, compatibleRevisions, score, trackLabels, practice, initial, t,
  onLocate, startingLoop, onLoop, error, onError: setError, onFocusScore, onClose }: Props) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const located = useRef(false);
  const tracks = score.song.parts.filter(part => part.measures.length);
  const [partId, setPartId] = useState(initial?.partId ?? practice?.trackId);
  const [value, setValue] = useState(() => measureRangeInput(initial));
  const part = tracks.find(item => item.partId === partId) ?? tracks[0];
  const count = part?.measures.length ?? 0;
  const sections = useMemo(() => part ? scoreSections(score.song, part.partId) : [], [score.song, part]);
  const range = part && parseMeasureRange(value, part.partId, count);
  const invalid = !!value.trim() && !range;
  const trackLabel = t('音轨', 'Track');
  const closeToScore = () => {
    located.current = true;
    onClose();
  };
  const locate = (selection: ScoreContextSelection) => {
    if (startingLoop) return;
    if (!onLocate(selection)) { setError(t('曲谱尚未就绪，请稍后重试。', 'The score is not ready. Try again shortly.')); return; }
    closeToScore();
  };
  const loopRange = async () => {
    if (!range || startingLoop) return;
    const started = await onLoop(range);
    // A dismissed picker must not close another dialog when audio becomes ready.
    if (!field.current?.isConnected) return;
    if (started) closeToScore();
    else field.current.focus();
  };
  return <Dialog title={t('定位小节', 'Go to measure')} closeLabel={t('关闭', 'Close')} onClose={onClose}
    className="om-measure-navigator"
    onOpenAutoFocus={event => { event.preventDefault(); field.current?.focus(); field.current?.select(); }}
    onEscapeKeyDown={event => {
      if (event.isComposing || event.keyCode === 229 ||
        (event.target instanceof Element && event.target.closest('.om-bookmark-edit, .om-score-bookmarks[data-searching]'))) event.preventDefault();
    }}
    onCloseAutoFocus={event => { if (located.current && onFocusScore()) event.preventDefault(); }}>
    <form className="om-passage-picker" onSubmit={event => {
      event.preventDefault();
      if (range) locate(range);
    }}>
      <label htmlFor={id + '-track'}>{trackLabel}</label>
      <SelectField id={id + '-track'} aria-label={trackLabel} value={part ? String(part.partId) : ''} disabled={startingLoop}
        onValueChange={next => { setPartId(Number(next)); setError(''); }}
        options={tracks.map(item => ({ value: String(item.partId), label: trackLabels.get(item.partId) ?? item.name }))} />
      <MeasureRangeField id={id} field={field} value={value} count={count} invalid={invalid} readOnly={startingLoop} t={t}
        onChange={next => { setValue(next); setError(''); }} hint={startingLoop ? t('正在准备循环试听…', 'Preparing the loop…')
          : t(`此音轨共 ${count} 小节。按 Enter 定位并选中。`, `This track has ${count} ${count === 1 ? 'measure' : 'measures'}. Press Enter to go and select.`)}>
        <Button type="button" disabled={!range || startingLoop} aria-busy={startingLoop} onClick={() => void loopRange()}>
          {startingLoop ? <LoaderCircle className="om-spin" size={14} aria-hidden="true" /> : <Repeat size={14} aria-hidden="true" />}
          {t('循环试听', 'Loop range')}
        </Button>
      </MeasureRangeField>
      {error && <p className="om-error" role="alert">{error}</p>}
      <div className="om-form-actions">
        {sections.length > 0 && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button tone="ghost" size="sm" className="mr-auto" disabled={startingLoop}>
              <ListMusic size={15} />{t('按段落定位', 'Sections')}<ChevronDown size={14} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top"
            onCloseAutoFocus={event => { if (located.current) event.preventDefault(); }}>
            <SectionChoices sections={sections} current={initial} t={t} onChoose={locate} />
          </DropdownMenuContent>
        </DropdownMenu>}
        <Button tone="ghost" onClick={onClose}>{startingLoop ? t('关闭', 'Close') : t('取消', 'Cancel')}</Button>
        <Button tone="primary" type="submit" disabled={!range || startingLoop}>{t('定位并选中', 'Go and select')}</Button>
      </div>
    </form>
    <ScoreBookmarks projectId={projectId} revisionId={revisionId} hash={hash} compatibleRevisions={compatibleRevisions}
      score={score} trackLabels={trackLabels} range={range} practice={practice} startingLoop={startingLoop} t={t} onLocate={locate}
      onLoop={(selection, speed) => { void onLoop(selection, speed); closeToScore(); }} />
  </Dialog>;
}

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type KeyboardEvent, type PointerEvent } from 'react';
import type { PlayerRecordingPlayback } from '@local-score/player-ui';
import type { MusicLyricLine, MusicLyrics } from '../shared/contracts';
import { MUSIC_LYRICS_MAX_LENGTH } from '../shared/music-service';
import { Input } from './components/ui/input';
import { activeLyricLine, parseLrc, parseSubmittedLyrics } from './music-lyrics';
import { Button, type Translate } from './ui';

interface Props {
  projectId: string;
  assetId: string;
  recording: PlayerRecordingPlayback;
  t: Translate;
}

interface DraftLine {
  text: string;
  start: string;
  end: string;
}

const maxLrcBytes = 128 * 1024;
const seconds = (milliseconds?: number) => milliseconds === undefined ? '' : String(milliseconds / 1000);

function toDraft(lines: readonly MusicLyricLine[]): DraftLine[] {
  return lines.map(({ text, startMs, endMs }) => ({ text, start: seconds(startMs), end: seconds(endMs) }));
}

function milliseconds(value: string): number | undefined {
  if (value === '') return undefined;
  return /^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/u.test(value) ? Math.round(Number(value) * 1000) : NaN;
}

function parseDraft(draft: readonly DraftLine[], duration: number): MusicLyricLine[] | undefined {
  const lines: MusicLyricLine[] = [];
  let previousStart = -1;
  let previousEnd = -1;
  for (const { text, start, end } of draft) {
    const startMs = milliseconds(start);
    const endMs = milliseconds(end);
    if (startMs !== undefined && (!Number.isSafeInteger(startMs) || startMs <= previousStart || startMs < previousEnd || (duration > 0 && startMs >= duration))) return;
    if (endMs !== undefined && (!Number.isSafeInteger(endMs) || startMs === undefined || endMs <= startMs || (duration > 0 && endMs > duration))) return;
    if (startMs !== undefined) {
      previousStart = startMs;
      previousEnd = endMs ?? startMs;
    }
    lines.push({ text, ...(startMs === undefined ? {} : { startMs }), ...(endMs === undefined ? {} : { endMs }) });
  }
  return lines;
}

function timeLabel(milliseconds: number): string {
  const value = Number.isFinite(milliseconds) ? Math.max(0, Math.floor(milliseconds)) : 0;
  const minutes = Math.floor(value / 60_000);
  const wholeSeconds = String(Math.floor(value / 1000) % 60).padStart(2, '0');
  const fraction = String(value % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${minutes}:${wholeSeconds}${fraction ? `.${fraction}` : ''}`;
}

function centerLine(viewport: HTMLElement, line: HTMLElement): number {
  const offset = line.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  const centered = viewport.scrollTop + offset + (line.offsetHeight - viewport.clientHeight) / 2;
  return Math.round(Math.max(0, Math.min(centered, viewport.scrollHeight - viewport.clientHeight)));
}

export function RecordingLyrics({ projectId, assetId, recording, t }: Props) {
  const [data, setData] = useState<MusicLyrics>();
  const [attempt, setAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<DraftLine[]>();
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [following, setFollowing] = useState(true);
  const title = useId();
  const mounted = useRef(false);
  const pending = useRef(false);
  const viewport = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const startInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'start' | 'edit' | undefined>(undefined);
  const followScroll = useRef<{ target: number; previous: number } | undefined>(undefined);
  const lines = useMemo(() => data?.lines ?? parseSubmittedLyrics(data?.lyrics ?? ''), [data]);
  const timed = lines.some(line => line.startMs !== undefined);
  const subscribe = useCallback((listener: () => void) => recording.subscribe(listener), [recording]);
  const active = useSyncExternalStore(subscribe, () => {
    const state = recording.getState();
    return state.mode === 'recording' ? activeLyricLine(lines, state.position, state.duration || undefined) : -1;
  });
  const position = useSyncExternalStore(subscribe, () => draft ? recording.getState().position : 0);

  useEffect(() => {
    let current = true;
    mounted.current = true;
    void window.openMusic.invoke('music.lyrics.get', { projectId, assetId }).then(result => {
      if (current) setData(result);
    }).catch(() => {
      if (current) setLoadFailed(true);
    });
    return () => { current = false; mounted.current = false; };
  }, [projectId, assetId, attempt]);

  useLayoutEffect(() => {
    if (focusNext.current === 'start' && draft) startInput.current?.focus();
    else if (focusNext.current === 'edit' && !draft) editButton.current?.focus();
    focusNext.current = undefined;
  }, [draft]);

  useLayoutEffect(() => {
    const target = viewport.current;
    const line = target?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!following || active < 0 || draft || !target || !line) return;
    const top = centerLine(target, line);
    if (Math.abs(target.scrollTop - top) < 1) return;
    followScroll.current = { target: top, previous: target.scrollTop };
    if (target.scrollTo && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) target.scrollTo({ top, behavior: 'smooth' });
    else target.scrollTop = top;
  }, [active, draft, following, lines]);

  function startEditing(next: DraftLine[]) {
    focusNext.current = 'start';
    setSelected(0);
    setDraft(next);
    setError('');
  }

  function stopEditing() {
    focusNext.current = 'edit';
    setDraft(undefined);
    setFollowing(true);
    setError('');
  }

  function stopFollowing() {
    if (draft || !timed) return;
    const target = viewport.current;
    if (followScroll.current && target?.scrollTo) target.scrollTo({ top: target.scrollTop, behavior: 'instant' });
    followScroll.current = undefined;
    setFollowing(false);
  }

  function onScroll() {
    if (draft || !timed || !viewport.current) return;
    const top = viewport.current.scrollTop;
    const scrolling = followScroll.current;
    if (scrolling) {
      const { target, previous } = scrolling;
      if (Math.abs(top - target) <= 0.5) {
        followScroll.current = undefined;
        return;
      }
      if (top >= Math.min(previous, target) - 1 && top <= Math.max(previous, target) + 1) {
        scrolling.previous = top;
        return;
      }
    }
    stopFollowing();
  }

  function onScrollKey(event: KeyboardEvent<HTMLDivElement>) {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Tab'].includes(event.key)) stopFollowing();
  }

  function onScrollPointer(event: PointerEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    const gutter = element.offsetWidth - element.clientWidth;
    if (event.pointerType === 'touch' || (event.target === element && gutter > 0 && event.clientX >= element.getBoundingClientRect().right - gutter)) stopFollowing();
  }

  async function seek(startMs: number) {
    try {
      await recording.seek(startMs);
      if (mounted.current) { setFollowing(true); setError(''); }
    } catch {
      if (mounted.current) setError(t('无法定位原曲，请重试。', 'Could not seek in the recording. Try again.'));
    }
  }

  function changeTime(field: 'start' | 'end', value: string) {
    setDraft(current => current?.map((line, index) => index === selected ? { ...line, [field]: value } : line));
    setError('');
  }

  function stamp(field: 'start' | 'end') {
    const { position, duration, mode } = recording.getState();
    if (mode !== 'recording' || !Number.isFinite(position)) return;
    changeTime(field, seconds(Math.max(0, Math.min(Math.floor(position), duration > 0 ? Math.floor(duration) : Infinity))));
  }

  async function importLrc(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || pending.current) return;
    if (file.size > maxLrcBytes) {
      setError(t('LRC 文件不能超过 128 KiB。', 'LRC files must be 128 KiB or smaller.'));
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const imported = parseLrc(await file.text());
      if (!imported.some(line => line.startMs !== undefined)) throw new Error();
      if (!mounted.current) return;
      if (imported.length > 1000 || imported.reduce((length, line) => length + line.text.length, 0) > MUSIC_LYRICS_MAX_LENGTH) {
        setError(t('歌词过长。请选择不超过 1,000 行和 16,000 个字符的 LRC。', 'Choose an LRC with at most 1,000 lines and 16,000 lyric characters.'));
        return;
      }
      startEditing(toDraft(imported));
    } catch {
      if (mounted.current) setError(t('未能读取有效的 LRC 时间戳。', 'Could not read valid LRC timestamps.'));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function save() {
    if (!draft || pending.current) return;
    const next = parseDraft(draft, recording.getState().duration);
    if (!next) {
      setError(t('请检查起止时间。每句要按时间排序、互不重叠，且位于录音时长内。', 'Check the start and end times. Keep lines in order, inside the recording, and free of overlap.'));
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await window.openMusic.invoke('music.lyrics.save', { projectId, assetId, lines: next });
      if (mounted.current) { setData(result); stopEditing(); }
    } catch {
      if (mounted.current) setError(t('歌词时间未能保存，编辑内容仍在。', 'Could not save lyric timing. Your edits are still here.'));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const selectedLine = draft?.[selected];
  return <section className="om-recording-lyrics" aria-labelledby={title}>
    <header className="om-recording-lyrics-header">
      <h2 id={title} className="om-sr-only">{t('原曲歌词', 'Recording lyrics')}</h2>
      {data && !draft ? <div className="om-recording-lyrics-actions">
        {!following && timed ? <Button type="button" size="sm" tone="ghost" onClick={() => setFollowing(true)}>{active >= 0 ? t('回到当前句', 'Return to current line') : t('恢复跟随', 'Resume following')}</Button> : null}
        <Button type="button" size="sm" tone="ghost" disabled={busy} onClick={() => fileInput.current?.click()}>{t('导入 LRC', 'Import LRC')}</Button>
        <Button ref={editButton} type="button" size="sm" tone="ghost" disabled={busy || !lines.length} onClick={() => startEditing(toDraft(lines))}>{t('编辑时间', 'Edit timing')}</Button>
        <input ref={fileInput} type="file" accept=".lrc,text/plain" aria-label={t('LRC 歌词文件', 'LRC lyrics file')} hidden onChange={event => void importLrc(event)} />
      </div> : null}
    </header>
    {loadFailed ? <div className="om-recording-lyrics-status"><p role="alert">{t('未能读取歌词。', 'Could not load lyrics.')}</p><Button type="button" size="sm" tone="ghost" onClick={() => { setLoadFailed(false); setAttempt(value => value + 1); }}>{t('重试', 'Retry')}</Button></div>
      : !data ? <p className="om-recording-lyrics-status" role="status">{t('正在读取歌词…', 'Loading lyrics…')}</p>
      : draft && selectedLine ? <div className="om-recording-lyrics-editor" aria-busy={busy || undefined}>
        <ol className="om-recording-lyric-drafts" aria-label={t('选择要校对的歌词行', 'Choose a lyric line to time')}>
          {draft.map((line, index) => <li key={index}><Button type="button" size="sm" tone="ghost" disabled={busy} aria-pressed={index === selected} onClick={() => setSelected(index)}>
            <span>{line.text}</span>{line.start ? <span className="om-lyric-start">{timeLabel(Number(line.start) * 1000)}</span> : null}
          </Button></li>)}
        </ol>
        <div className="om-recording-lyrics-edit-fields">
          <label>{t('起点（秒）', 'Start (seconds)')}<Input ref={startInput} type="number" min={0} step="0.001" value={selectedLine.start} disabled={busy} onChange={event => changeTime('start', event.target.value)} /></label>
          <Button type="button" size="sm" disabled={busy} onClick={() => stamp('start')}>{t('标记起点', 'Mark start')}</Button>
          <label>{t('终点（秒）', 'End (seconds)')}<Input type="number" min={0} step="0.001" value={selectedLine.end} disabled={busy} onChange={event => changeTime('end', event.target.value)} /></label>
          <Button type="button" size="sm" disabled={busy} onClick={() => stamp('end')}>{t('标记终点', 'Mark end')}</Button>
        </div>
        <div className="om-recording-lyrics-actions om-recording-lyrics-edit-actions">
          <output aria-label={t('原曲播放位置', 'Recording position')}>{timeLabel(position)}</output>
          <Button type="button" size="sm" tone="ghost" disabled={busy || (!selectedLine.start && !selectedLine.end)} onClick={() => {
            setDraft(current => current?.map((line, index) => index === selected ? { ...line, start: '', end: '' } : line));
            setError('');
          }}>{t('清除此句时间', 'Clear line timing')}</Button>
          <Button type="button" size="sm" tone="ghost" disabled={busy} onClick={stopEditing}>{t('取消', 'Cancel')}</Button>
          <Button type="button" size="sm" tone="primary" disabled={busy} onClick={() => void save()}>{t('保存时间', 'Save timing')}</Button>
        </div>
      </div>
      : lines.length ? <>
        {!timed ? <p className="om-recording-lyrics-status" role="status">{t('歌词尚未设置时间。', 'These lyrics have no timestamps yet.')}</p> : null}
        <div className="om-recording-lyrics-viewport" data-timed={timed || undefined} ref={viewport} tabIndex={0} role="region" aria-label={t('歌词行', 'Lyric lines')} onScroll={onScroll}
          onWheel={stopFollowing} onKeyDown={onScrollKey} onPointerDown={onScrollPointer}>
          <ol className="om-recording-lyric-lines">{lines.map((line, index) => <li key={index} aria-current={active === index ? 'true' : undefined}>
            {line.startMs === undefined ? <span>{line.text}</span> : <Button type="button" size="sm" tone="ghost" onClick={() => void seek(line.startMs!)}>{line.text}</Button>}
          </li>)}</ol>
        </div>
      </> : <p className="om-recording-lyrics-status" role="status">{t('这段录音没有歌词。', 'This recording has no lyrics.')}</p>}
    {error ? <p className="om-recording-lyrics-status om-error" role="alert">{error}</p> : null}
  </section>;
}

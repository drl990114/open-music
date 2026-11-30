import { localizeDiagnostic } from '../shared/localization';
import { forwardRef, useCallback, useEffect, useEffectEvent, useId, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check, Download, FileMusic, Headphones, LoaderCircle, Music, RotateCcw } from 'lucide-react';
import type { AppSettings, AudioAsset, MusicPage, MusicRun, MusicRunInput, MusicServiceProfile, ScoreRevision } from '../shared/contracts';
import { MUSIC_LYRICS_MAX_LENGTH, MUSIC_STYLE_MAX_LENGTH } from '../shared/music-service';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { errorMessage } from './state';
import type { MusicPreviewSession } from './recording-playback';
import { Button, Dialog, type Translate } from './ui';

const pageSize = 20;
type Operation = 'create' | 'run' | 'page' | 'preview' | 'save' | 'prefer' | 'score';
interface OperationTarget { kind: Operation; runId?: string }
interface OperationFeedback extends OperationTarget { message: string; failed?: boolean }

export interface MusicDialogHandle { pause(): void }
export interface MusicDraft { style: string; lyrics: string; submitted?: MusicRunInput }

interface Props {
  projectId: string;
  sourceRunId?: string;
  previews: MusicPreviewSession;
  draft: RefObject<MusicDraft>;
  language: AppSettings['language'];
  t: Translate;
  onClose(): void;
  onCloseAutoFocus(event: Event): void;
  onSettings(): void;
  onPlaybackStart(): void;
  onOpenScore(revision: ScoreRevision): void;
}

function mergeRuns(previous: MusicRun[], incoming: MusicRun[]) {
  const runs = new Map(previous.map(run => [run.id, run]));
  for (const run of incoming) {
    const existing = runs.get(run.id);
    if (!existing || run.updatedAt >= existing.updatedAt) runs.set(run.id, run);
  }
  return [...runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export const MusicDialog = forwardRef<MusicDialogHandle, Props>(function MusicDialog({ projectId, sourceRunId, previews, draft, language, t, onClose, onCloseAutoFocus, onSettings, onPlaybackStart, onOpenScore }, ref) {
  const [profile, setProfile] = useState<MusicServiceProfile | null>();
  const [profileError, setProfileError] = useState('');
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [runs, setRuns] = useState<MusicRun[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [listError, setListError] = useState('');
  const [nextCursor, setNextCursor] = useState<string>();
  const [preferredAudioId, setPreferredAudioId] = useState<string>();
  const [style, setStyle] = useState(() => draft.current.style);
  const [lyrics, setLyrics] = useState(() => draft.current.lyrics);
  const [operation, setOperation] = useState<OperationTarget>();
  const [feedback, setFeedback] = useState<OperationFeedback>();
  const [preview, setPreview] = useState<{ url: string; asset: AudioAsset }>();
  const [replaceDraft, setReplaceDraft] = useState<MusicRun>();
  const acceptedReplacement = useRef(false);
  const styleInput = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const sourcePreviewButton = useRef<HTMLButtonElement>(null);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const triedSourcePreview = useRef(false);
  const previewOwner = useRef(Symbol()).current;
  const pending = useRef(false);
  const mounted = useRef(true);
  const refresh = useRef<() => void>(() => {});
  const paged = useRef(false);
  const pageByRun = useRef(new Map<string, string>());
  const preferredVersion = useRef(0);
  const resultsHeading = useId();
  const readyToSubmit = !!profile?.hasKey && !!style.trim() && !!lyrics.trim() && !operation;
  const preferredRun = runs.find(run => run.audio?.id && run.audio.id === preferredAudioId);
  const orderedRuns = preferredRun ? [preferredRun, ...runs.filter(run => run.id !== preferredRun.id)] : runs;
  const bindAudio = useCallback((element: HTMLAudioElement | null) => {
    if (!element) audio.current?.pause();
    audio.current = element;
    element?.focus();
  }, []);

  useImperativeHandle(ref, () => ({ pause: () => audio.current?.pause() }), []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      previews.release(previewOwner);
    };
  }, [previews, previewOwner]);

  useEffect(() => {
    let disposed = false;
    if (sourceRunId) return;
    void window.openMusic.invoke('musicService.get', undefined).then(saved => {
      if (!disposed) setProfile(saved);
    }).catch(cause => {
      if (!disposed) setProfileError(errorMessage(cause));
    });
    return () => { disposed = true; };
  }, [profileAttempt, sourceRunId]);

  const previewSource = useEffectEvent((asset: AudioAsset) => {
    if (triedSourcePreview.current) return;
    triedSourcePreview.current = true;
    void startPreview(asset);
  });

  useEffect(() => {
    let disposed = false;
    let loading = false;
    const queuedPages = new Set<string | undefined>();
    const read = async () => {
      if (loading || disposed || !queuedPages.size) return;
      const cursor = queuedPages.values().next().value;
      queuedPages.delete(cursor);
      loading = true;
      const version = preferredVersion.current;
      try {
        const page: MusicPage = sourceRunId
          ? { runs: [await window.openMusic.invoke('music.get', { projectId, runId: sourceRunId })] }
          : await window.openMusic.invoke('music.list', { projectId, limit: pageSize, ...(cursor ? { cursor } : {}) });
        if (disposed) return;
        setRuns(current => mergeRuns(current, page.preferredRun ? [...page.runs, page.preferredRun] : page.runs));
        if (!cursor && !paged.current) setNextCursor(page.nextCursor);
        if (version === preferredVersion.current) setPreferredAudioId(page.preferredAudioId);
        setListError('');
        setListState('ready');
        if (sourceRunId && page.runs[0]?.audio) previewSource(page.runs[0].audio);
      } catch (cause) {
        if (disposed) return;
        setListError(errorMessage(cause));
        setListState('error');
      } finally {
        loading = false;
        void read();
      }
    };
    const requestRead = () => {
      queuedPages.add(undefined);
      for (const cursor of pageByRun.current.values()) queuedPages.add(cursor);
      void read();
    };
    refresh.current = requestRead;
    const unsubscribe = window.openMusic.subscribe(event => {
      if (event.type !== 'music' || event.projectId !== projectId || (sourceRunId && event.runId !== sourceRunId)) return;
      queuedPages.add(event.runId ? pageByRun.current.get(event.runId) : undefined);
      void read();
    });
    window.addEventListener('focus', requestRead);
    requestRead();
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener('focus', requestRead);
    };
  }, [projectId, sourceRunId]);

  async function perform(target: OperationTarget, action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setOperation(target);
    setFeedback(undefined);
    try { await action(); }
    catch (cause) { if (mounted.current) setFeedback({ ...target, message: errorMessage(cause), failed: true }); }
    finally { pending.current = false; if (mounted.current) setOperation(undefined); }
  }
  function receiveRun(run: MusicRun) {
    if (!mounted.current) return;
    setRuns(current => mergeRuns(current, [run]));
    refresh.current();
  }
  function create() {
    if (!readyToSubmit || !profile) return;
    return perform({ kind: 'create' }, async () => {
      const previousRequest = draft.current.submitted;
      const request = previousRequest?.baseURL === profile.baseURL ? previousRequest
        : { projectId, requestId: crypto.randomUUID(), baseURL: profile.baseURL, style: style.trim(), lyrics: lyrics.trim() };
      draft.current.submitted = request;
      const run = await window.openMusic.invoke('music.create', request);
      if (draft.current.submitted === request) draft.current.submitted = undefined;
      receiveRun(run);
      if (mounted.current) setFeedback({ kind: 'create', message: t('请求已提交，可在歌曲版本中查看进度。', 'Request submitted. Follow its progress in Song versions.') });
    });
  }
  function updateRun(method: 'music.cancel' | 'music.resume', runId: string) {
    return perform({ kind: 'run', runId }, async () => receiveRun(await window.openMusic.invoke(method, { projectId, runId })));
  }
  function loadMore() {
    const cursor = nextCursor;
    if (!cursor) return;
    return perform({ kind: 'page' }, async () => {
      const page = await window.openMusic.invoke('music.list', { projectId, cursor, limit: pageSize });
      if (!mounted.current) return;
      for (const run of page.runs) pageByRun.current.set(run.id, cursor);
      paged.current = true;
      setRuns(current => mergeRuns(current, page.runs));
      setNextCursor(page.nextCursor);
    });
  }
  function startPreview(asset: AudioAsset, trigger?: HTMLButtonElement) {
    if (preview?.asset.id === asset.id) {
      audio.current?.focus();
      return;
    }
    return perform({ kind: 'preview', runId: asset.runId }, async () => {
      previewTrigger.current = trigger ?? null;
      audio.current?.pause();
      setPreview(undefined);
      const url = await previews.open(previewOwner, asset.id, () => {
        audio.current?.pause();
        if (mounted.current) setPreview(undefined);
      });
      if (!mounted.current || !url) return;
      setPreview({ url, asset });
    });
  }
  function dismissPreview() {
    audio.current?.pause();
    setPreview(undefined);
    previews.release(previewOwner);
    (previewTrigger.current ?? sourcePreviewButton.current)?.focus();
    previewTrigger.current = null;
  }
  function saveAs(asset: AudioAsset) {
    return perform({ kind: 'save', runId: asset.runId }, async () => {
      const saved = await window.openMusic.invoke('music.saveAs', { projectId, assetId: asset.id });
      if (mounted.current) setFeedback({ kind: 'save', runId: asset.runId, message: saved
        ? t('文件已另存为。', 'File saved as requested.')
        : t('已取消另存为，文件仍保存在项目中。', 'Save cancelled. The file is still kept in your project.') });
    });
  }
  function prefer(asset: AudioAsset) {
    return perform({ kind: 'prefer', runId: asset.runId }, async () => {
      await window.openMusic.invoke('music.prefer', { projectId, assetId: asset.id });
      if (!mounted.current) return;
      preferredVersion.current++;
      setPreferredAudioId(asset.id);
      refresh.current();
    });
  }
  function openScore(run: MusicRun) {
    return perform({ kind: 'score', runId: run.id }, async () => {
      const revision = await window.openMusic.invoke('music.createScore', { projectId, runId: run.id });
      if (mounted.current) onOpenScore(revision);
    });
  }
  function editDraft(nextStyle: string, nextLyrics: string) {
    draft.current = { style: nextStyle, lyrics: nextLyrics };
    setStyle(nextStyle);
    setLyrics(nextLyrics);
    setFeedback(undefined);
  }
  function reuse(run: MusicRun) {
    const matchesDraft = (version: MusicRun) => version.style === style.trim() && version.lyrics === lyrics.trim();
    if ((style.trim() || lyrics.trim()) && !matchesDraft(run) && !runs.some(matchesDraft)) {
      acceptedReplacement.current = false;
      setReplaceDraft(run);
      return;
    }
    if (!matchesDraft(run)) editDraft(run.style, run.lyrics);
    styleInput.current?.focus();
  }

  return <><Dialog title={sourceRunId ? t('来源歌曲', 'Source song') : t('生成歌曲', 'Generate song')} description={sourceRunId
    ? t('原唱保留 YuE2 的完整演唱和配器。曲谱播放使用乐器音源合成。', 'The original recording includes YuE2’s vocals and full arrangement. Score playback uses synthesized instruments.')
    : t('输入歌词和曲风，用 YuE2-Turbo 生成人声歌曲。', 'Enter lyrics and a style to generate a song with vocals using YuE2-Turbo.')} onClose={onClose} onCloseAutoFocus={onCloseAutoFocus}
    closeLabel={sourceRunId ? t('返回曲谱', 'Back to score') : t('关闭歌曲生成', 'Close song generation')} wide className="om-music-dialog">
    {sourceRunId ? null : profileError ? <div className="om-music-service-state">
      <p className="om-error" role="alert">{localizeDiagnostic(profileError, t)}</p>
      <Button onClick={() => { setProfileError(''); setProfileAttempt(value => value + 1); }}><RotateCcw size={14} />{t('重试读取服务配置', 'Retry loading service settings')}</Button>
    </div> : profile === undefined ? <p className="om-help" role="status">{t('正在读取服务配置…', 'Loading service settings…')}</p> : !profile?.hasKey ? <div className="om-music-service-state">
      <p className="om-help">{t('配置 YuE2-Turbo 服务后即可生成歌曲。已有歌曲仍可试听与导出。', 'Connect YuE2-Turbo to generate songs. Existing songs are available for listening and export.')}</p>
      <Button onClick={onSettings}>{t('配置歌曲生成服务', 'Set up the song generation service')}</Button>
    </div> : <form className="om-music-form" onSubmit={event => { event.preventDefault(); void create(); }}>
      <label className="om-field">{t('风格', 'Style')}
        <Input ref={styleInput} required maxLength={MUSIC_STYLE_MAX_LENGTH} value={style} disabled={operation?.kind === 'create'} onChange={event => editDraft(event.target.value, lyrics)}
          placeholder={t('例如：国语流行、原声吉他、温暖的人声', 'For example: Mandarin pop, acoustic guitar, warm vocals')} />
      </label>
      <label className="om-field">{t('歌词', 'Lyrics')}
        <Textarea required rows={5} maxLength={MUSIC_LYRICS_MAX_LENGTH} value={lyrics} disabled={operation?.kind === 'create'} onChange={event => editDraft(style, event.target.value)}
          placeholder={t('[Verse]\n在这里写下主歌\n\n[Chorus]\n在这里写下副歌', '[Verse]\nWrite your verse here\n\n[Chorus]\nWrite your chorus here')} />
      </label>
      <p className="om-help om-music-destination">{t('风格和歌词将发送到', 'Style and lyrics will be sent to')} <code>{profile.baseURL}</code></p>
      <div className="om-form-actions" aria-busy={operation?.kind === 'create'}>
        <Button type="submit" tone="primary" disabled={!readyToSubmit}>
          {operation?.kind === 'create' ? <LoaderCircle className="om-spin" size={15} /> : <Music size={15} />}
          {operation?.kind === 'create' ? t('正在提交…', 'Submitting…') : t('生成歌曲', 'Generate song')}
        </Button>
        <Button tone="ghost" disabled={!!operation} onClick={onSettings}>{t('歌曲生成设置', 'Song generation settings')}</Button>
      </div>
      {feedback?.kind === 'create' ? <MusicFeedback feedback={feedback} t={t} /> : null}
    </form>}
    <section className="om-music-results" aria-labelledby={sourceRunId ? undefined : resultsHeading}>
      {!sourceRunId ? <h3 id={resultsHeading}>{t('歌曲版本', 'Song versions')}</h3> : null}
      {listState === 'loading' ? <p className="om-settings-progress" role="status"><LoaderCircle className="om-spin" size={14} />{t('正在读取歌曲版本…', 'Loading song versions…')}</p> : null}
      {listState === 'error' ? <div className="om-music-service-state"><p className="om-error" role="alert">{localizeDiagnostic(listError, t)}</p><Button onClick={() => refresh.current()}>{t('重试读取歌曲版本', 'Retry loading song versions')}</Button></div> : null}
      {listState === 'ready' && !runs.length ? <p className="om-help">{t('此项目还没有生成歌曲。', 'This project has no generated songs yet.')}</p> : null}
      {orderedRuns.length ? <ol className="om-music-runs">{orderedRuns.map(run => <MusicRunCard key={run.id} run={run} preferred={run.id === preferredRun?.id} busy={!!operation}
        canReuse={!!profile?.hasKey} feedback={feedback?.runId === run.id ? feedback : undefined} operation={operation?.runId === run.id ? operation.kind : undefined}
        language={language} t={t} onCancel={() => void updateRun('music.cancel', run.id)} onResume={() => void updateRun('music.resume', run.id)} onReuse={() => reuse(run)}
        previewButton={sourceRunId ? sourcePreviewButton : undefined}
        onPreview={(asset, trigger) => void startPreview(asset, trigger)} onSave={asset => void saveAs(asset)}
        onOpenScore={sourceRunId ? undefined : () => void openScore(run)} onPrefer={sourceRunId ? undefined : asset => void prefer(asset)}
        preview={preview?.asset.runId === run.id ? <div className="om-music-preview">
          <div className="om-music-preview-heading"><p>{preview.asset.name}</p><Button size="sm" tone="ghost" onClick={dismissPreview}>{t('关闭试听', 'Close preview')}</Button></div>
          <audio ref={bindAudio} key={preview.asset.id} controls controlsList="nodownload" autoPlay preload="metadata" crossOrigin={import.meta.env.DEV ? 'anonymous' : undefined} src={preview.url}
            aria-label={sourceRunId ? t('原唱试听', 'Original recording') : t('试听生成音频', 'Generated audio preview')} onPlay={onPlaybackStart}
            onError={() => { dismissPreview(); setFeedback({ kind: 'preview', runId: run.id, message: t('无法播放此文件，请重新试听。', 'This file could not be played. Open the preview again to retry.'), failed: true }); }} />
        </div> : undefined} />)}</ol> : null}
      {nextCursor ? <Button disabled={!!operation} onClick={() => void loadMore()}>{operation?.kind === 'page' ? t('正在载入…', 'Loading…') : t('载入更早歌曲版本', 'Load earlier song versions')}</Button> : null}
      {feedback?.kind === 'page' ? <MusicFeedback feedback={feedback} t={t} /> : null}
    </section>
  </Dialog>{replaceDraft ? <Dialog closeLabel={t('关闭', 'Close')} title={t('替换当前草稿？', 'Replace your song draft?')}
    description={t('此版本的风格和歌词将覆盖你当前输入的内容。', 'This version’s style and lyrics will replace your current input.')}
    onClose={() => setReplaceDraft(undefined)} onCloseAutoFocus={event => {
      if (acceptedReplacement.current) {
        event.preventDefault();
        styleInput.current?.focus();
      }
    }}>
    <div className="om-form-actions">
      <Button onClick={() => setReplaceDraft(undefined)}>{t('保留草稿', 'Keep draft')}</Button>
      <Button tone="primary" onClick={() => { acceptedReplacement.current = true; editDraft(replaceDraft.style, replaceDraft.lyrics); setReplaceDraft(undefined); }}>{t('替换草稿', 'Replace draft')}</Button>
    </div>
  </Dialog> : null}</>;
});

interface RunCardProps {
  run: MusicRun;
  preferred: boolean;
  busy: boolean;
  canReuse: boolean;
  operation?: Operation;
  feedback?: OperationFeedback;
  preview?: ReactNode;
  previewButton?: RefObject<HTMLButtonElement | null>;
  language: AppSettings['language'];
  t: Translate;
  onCancel(): void;
  onResume(): void;
  onReuse(): void;
  onPreview(asset: AudioAsset, trigger: HTMLButtonElement): void;
  onSave(asset: AudioAsset): void;
  onPrefer?(asset: AudioAsset): void;
  onOpenScore?(): void;
}

function MusicFeedback({ feedback, t }: { feedback: OperationFeedback; t: Translate }) {
  return <p className={`om-music-feedback ${feedback.failed ? 'om-error' : 'om-help'}`} role={feedback.failed ? 'alert' : 'status'}>{localizeDiagnostic(feedback.message, t)}</p>;
}

function MusicRunCard({ run, preferred, busy, canReuse, operation, feedback, preview, previewButton, language, t, onCancel, onResume, onReuse, onPreview, onSave, onPrefer, onOpenScore }: RunCardProps) {
  const labels: Record<MusicRun['status'], string> = {
    submitting: t('正在提交', 'Submitting'),
    'submission-unknown': t('提交结果待确认', 'Submission not confirmed'),
    queued: t('排队中', 'Queued'),
    running: t('正在生成', 'Generating'),
    'cancel-requested': t('正在停止', 'Stopping'),
    downloading: t('正在保存文件', 'Saving files'),
    ready: run.truncated ? t('已截断 · 可试听', 'Truncated · preview available') : t('已生成', 'Ready'),
    failed: t('生成失败', 'Failed'),
    cancelled: t('已停止', 'Stopped'),
    expired: t('服务上的文件已过期', 'Files expired on the service'),
    disconnected: t('连接中断', 'Disconnected'),
  };
  const uncertainSubmission = run.status === 'submission-unknown';
  const reconnect = uncertainSubmission || run.status === 'disconnected';
  const canCancel = run.status === 'submitting' || run.status === 'queued' || run.status === 'running' || run.status === 'disconnected' && !!run.remoteId;
  const stageLabels: Record<string, string> = {
    planning: t('编写旋律与和弦', 'Planning melody and chords'),
    semantic: t('生成音乐内容', 'Generating musical content'),
    synthesis: t('合成音频', 'Synthesizing audio'),
    decode: t('解码音频', 'Decoding audio'),
    saving: t('准备结果', 'Preparing results'),
  };
  const stage = run.status === 'running' && run.stage ? stageLabels[run.stage] : undefined;
  const operationLabels = {
    preview: t('正在打开试听…', 'Opening preview…'),
    save: t('正在另存为…', 'Saving file…'),
    prefer: t('正在设置主音频…', 'Setting primary audio…'),
    score: t('正在打开曲谱…', 'Opening score…'),
    run: t('正在更新生成任务…', 'Updating song request…'),
  };
  const operationLabel = operation && operation !== 'create' && operation !== 'page' ? operationLabels[operation] : undefined;
  return <li className="om-music-run" data-status={run.status}>
    <div className="om-music-run-heading">
      <strong>{run.style}</strong>
      <span className="om-music-run-status" role="status">{labels[run.status]}{stage ? ` · ${stage}` : ''}</span>
    </div>
    <small><time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString(language)}</time>{run.audio?.durationSeconds !== undefined ? ` · ${Math.round(run.audio.durationSeconds)} s` : ''}</small>
    {run.error ? <p className="om-error">{localizeDiagnostic(run.error, t)}</p> : null}
    {run.scoreError ? <p className="om-help">{t('ABC 曲谱获取失败。', 'The ABC score could not be retrieved.')} {localizeDiagnostic(run.scoreError, t)}</p> : null}
    {reconnect ? <p className="om-help om-music-destination">{uncertainSubmission
      ? t('确认原服务及任务记录仍在后再继续检查。', 'Confirm the original service and job records are available before checking again.')
      : t('请连接此任务使用的服务后继续检查。', 'Connect to this job’s service before checking again.')} <code>{run.baseURL}</code></p> : null}
    <div className="om-music-run-actions" aria-busy={!!operationLabel}>
      {run.audio ? <><Button ref={previewButton} size="sm" disabled={busy} aria-expanded={!!preview} onClick={event => onPreview(run.audio!, event.currentTarget)}><Headphones size={14} />{t('试听', 'Preview')}</Button>
        <Button size="sm" tone="ghost" disabled={busy} onClick={() => onSave(run.audio!)}><Download size={14} />{t('另存 FLAC', 'Save FLAC')}</Button>
        {preferred ? <span className="om-music-preferred"><Check size={14} />{t('主音频', 'Primary audio')}</span>
          : onPrefer ? <Button size="sm" tone="ghost" disabled={busy} onClick={() => onPrefer(run.audio!)}>{t('设为主音频', 'Set as primary audio')}</Button> : null}</> : null}
      {onOpenScore && (run.score || run.scoreRevisionId) ? <Button size="sm" disabled={busy} onClick={onOpenScore}><FileMusic size={14} />{run.scoreRevisionId ? t('打开关联曲谱', 'Open linked score') : t('创建可编辑曲谱', 'Create editable score')}</Button> : null}
      {run.score ? <Button size="sm" tone="ghost" disabled={busy} onClick={() => onSave(run.score!)}><Download size={14} />{t('另存 ABC', 'Save ABC')}</Button> : null}
      {canCancel ? <Button size="sm" tone="ghost" disabled={busy} onClick={onCancel}>{t('停止生成', 'Cancel generation')}</Button> : null}
      {reconnect ? <Button size="sm" disabled={busy} onClick={onResume}><RotateCcw size={14} />{t('继续检查', 'Check again')}</Button> : null}
      {run.status === 'ready' && !run.score && run.scoreError ? <Button size="sm" disabled={busy} onClick={onResume}><RotateCcw size={14} />{t('重试获取曲谱', 'Retry score download')}</Button> : null}
      {canReuse && ['ready', 'failed', 'cancelled', 'expired'].includes(run.status) ? <Button size="sm" tone="ghost" disabled={busy} onClick={onReuse}>{t('使用此版本的歌词和风格', 'Use these lyrics and style')}</Button> : null}
    </div>
    {operationLabel ? <p className="om-music-feedback om-help" role="status">{operationLabel}</p> : null}
    {feedback ? <MusicFeedback feedback={feedback} t={t} /> : null}
    {preview}
    <details>
      <summary>{t('查看风格与歌词', 'View style and lyrics')}</summary>
      <p className="om-music-run-style">{run.style}</p>
      <p className="om-music-run-lyrics">{run.lyrics}</p>
    </details>
  </li>;
}

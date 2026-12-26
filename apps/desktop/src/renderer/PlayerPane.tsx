import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PlayerState, ScoreContextSelection, ScorePlayer } from '@local-score/engine';
import type { PlayerRecordingPlayback } from '@local-score/player-ui';
import { TrackPreferences } from '@local-score/player-ui/track-preferences';
import type { AppSettings, MixSettings, ScoreSnapshot } from '../shared/contracts';
import { errorMessage, snapshotOf } from './state';
import { CircleAlert, LoaderCircle, RotateCcw, X } from 'lucide-react';
import { Button } from './ui';
import { playerExportMix } from './player-export-mix';
import { sameScoreSelection } from './score-context';

export type PracticeState = Pick<PlayerState, 'trackId' | 'speed' | 'scoreSpeed'>;

export interface PlayerHandle {
  snapshot(): ScoreSnapshot | undefined;
  restore(snapshot: ScoreSnapshot): Promise<void>;
  pause(): void;
  mix(): MixSettings | undefined;
  currentPractice(): PracticeState | undefined;
  focusScore(): boolean;
  selectContext(selection?: ScoreContextSelection): boolean;
  playContextSelectionLoop(selection?: ScoreContextSelection, speed?: number): Promise<void>;
  switchPreview(snapshot: ScoreSnapshot, selection?: ScoreContextSelection): Promise<boolean>;
}
interface Props {
  projectId?: string;
  initial: ScoreSnapshot; language: AppSettings['language']; theme: 'light' | 'dark'; preview?: boolean;
  initialContext?: ScoreContextSelection;
  loadingView?: ReactNode;
  recording?: PlayerRecordingPlayback;
  recordingView?: ReactNode;
  onSnapshot?: (snapshot: ScoreSnapshot) => void;
  onImport?: () => void; onExport?: () => void;
  onPlaybackStart?: () => void;
  onPlaybackCancel?: () => void;
  onPlayingPassage?: (selection?: ScoreContextSelection) => void;
  onScoreShortcut?: (key: string) => boolean;
  onContextSelection?: (selection?: ScoreContextSelection) => void;
}

export const PlayerPane = forwardRef<PlayerHandle, Props>(function PlayerPane(props, ref) {
  const root = useRef<HTMLDivElement>(null);
  const player = useRef<ScorePlayer | undefined>(undefined);
  const latest = useRef(props); latest.current = props;
  const loaded = useRef(false);
  const requestedLoop = useRef<{ selection?: ScoreContextSelection } | undefined>(undefined);
  const translatePlayerError = useRef((message: string) => message);
  const revision = useRef(-1);
  const [error, setError] = useState('');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [recordingViewport, setRecordingViewport] = useState<HTMLElement>();
  const t = (zh: string, en: string) => props.language === 'en' ? en : zh;
  useImperativeHandle(ref, () => ({
    snapshot: () => player.current && loaded.current ? snapshotOf(player.current.getState()) : undefined,
    pause: () => player.current?.pause(),
    currentPractice: () => {
      if (!loaded.current || !player.current) return;
      const { trackId, speed, scoreSpeed } = player.current.getState();
      return { trackId, speed, scoreSpeed };
    },
    focusScore: () => {
      // The notation keyboard handler lives inside the score's shadow root.
      const notation = root.current?.querySelector('.score')?.shadowRoot;
      const score = notation?.querySelector<HTMLElement>('[data-selectable="true"]');
      score?.focus({ preventScroll: true });
      return !!score && notation?.activeElement === score;
    },
    selectContext: selection => {
      if (!loaded.current || !player.current) return false;
      player.current.setContextSelection(selection);
      return true;
    },
    playContextSelectionLoop: async (selection, ...args) => {
      const instance = player.current;
      if (!instance || !loaded.current) {
        if (!selection) return;
        throw new Error(latest.current.language === 'en' ? 'The score is still loading. Try again when it is ready.' : '曲谱正在载入，请载入后重试。');
      }
      const request = { selection: selection ?? instance.getState().contextSelection };
      requestedLoop.current = request;
      try {
        await instance.playContextSelectionLoop(selection, ...args);
      } catch (cause) {
        throw new Error(translatePlayerError.current(errorMessage(cause)), { cause });
      } finally {
        if (requestedLoop.current === request) requestedLoop.current = undefined;
      }
    },
    switchPreview: async (snapshot, selection) => {
      const instance = player.current;
      if (!latest.current.preview || !instance || !loaded.current) return false;
      const { playing, cursor, position } = instance.getState();
      const previous = instance.getContextSelectionLoop();
      const wasLoopingPassage = !!previous && previous[0] === position.loopStart && previous[1] === position.loopEnd;
      instance.pause();
      await instance.replaceDocument(structuredClone(snapshot.song), {
        documentIdentity: snapshot.identity, documentRevision: snapshot.editorRevision, selection: snapshot.selection,
      });
      if (player.current !== instance) return true;
      if (selection) instance.setContextSelection(selection);
      if (wasLoopingPassage && selection) {
        try {
          const difference = cursor - previous[0];
          await instance.restoreContextSelectionLoop(difference / (previous[1] - previous[0]), playing);
        } catch (cause) {
          if (player.current === instance) setError(translatePlayerError.current(errorMessage(cause)));
        }
      }
      return true;
    },
    mix: () => {
      const state = player.current?.getState();
      return state ? playerExportMix(state, window.location.href) : undefined;
    },
    restore: async snapshot => {
      const instance = player.current;
      if (!instance || !loaded.current) throw new Error(latest.current.language === 'en' ? 'The player is not ready. Please try loading the score again.' : '播放器尚未就绪，请重新载入曲谱。');
      instance.pause();
      const presentation = instance.getState();
      await instance.replaceDocument(structuredClone(snapshot.song), {
        documentIdentity: snapshot.identity, documentRevision: snapshot.editorRevision, selection: snapshot.selection,
      });
      const surviving = presentation.visibleTrackIds?.filter(id => snapshot.song.parts.some(part => part.partId === id));
      await instance.configure({ scoreView: presentation.scoreView ?? (snapshot.song.parts.length > 1 ? 'full' : 'track'),
        ...(surviving?.length ? { visibleTrackIds: [...surviving] } : {}) });
      revision.current = instance.getState().editor?.revision ?? -1;
      const restored = snapshotOf(instance.getState());
      if (restored) latest.current.onSnapshot?.(restored);
      latest.current.onContextSelection?.(undefined);
    },
  }), []);

  useEffect(() => {
    let disposed = false;
    let ready = false;
    let playing = false;
    let loop: { song: PlayerState['song']; start: number; end: number; selection: ScoreContextSelection } | undefined;
    let reported: ScoreContextSelection | undefined;
    loaded.current = false;
    revision.current = -1;
    let mount: { destroy(): void } | undefined;
    const subscriptions: (() => void)[] = [];
    let i18n: { setLocale(locale: AppSettings['language']): void } | undefined;
    void Promise.all([
      import('@local-score/player-ui'), import('@local-score/engine'),
      import('@local-score/player-ui/independent-assets'), import('@local-score/player-ui/i18n'),
      import('@local-score/engine/independent/worklets/playback?worker&url'),
    ]).then(([ui, engine, assets, locales, worklet]) => {
      if (disposed || !root.current) return;
      const locale = locales.createI18n(latest.current.language); i18n = locale;
      translatePlayerError.current = message => locales.translateDiagnostic(locale, message);
      mount = ui.mountPlayer(root.current, {
        assets: assets.createIndependentPlayerAssets(worklet.default), createPlayer: engine.createScorePlayer,
        contextSelection: !latest.current.preview, i18n: locale,
        host: { managesPersistence: true, deferInitialLoad: true, recording: latest.current.recording,
          trackPreferences: latest.current.projectId ? new TrackPreferences(latest.current.projectId, latest.current.preview) : undefined,
          mountRecordingView: latest.current.recording ? setRecordingViewport : undefined,
          onScoreShortcut: key => latest.current.onScoreShortcut?.(key) ?? false,
          onPlaybackCancel: () => latest.current.onPlaybackCancel?.(),
          pickFile: async () => { latest.current.onImport?.(); return undefined; },
          exportSong: async () => { latest.current.onExport?.(); },
          onError: cause => { if (!disposed) { setError(errorMessage(cause)); if (!ready) setLoadState('failed'); } },
          onReady(instance, hostControls) {
            if (disposed) return;
            player.current = instance;
            subscriptions.push(instance.on('selection', selection => {
              if (!disposed && !latest.current.preview) latest.current.onContextSelection?.(selection);
            }));
            subscriptions.push(instance.on('state', (state: PlayerState) => {
              if (disposed) return;
              const started = state.playing && !playing;
              playing = state.playing;
              if (started) latest.current.onPlaybackStart?.();
              if (latest.current.onPlayingPassage) {
                // Attaching a selection clears its overlay, but the loop keeps
                // playing. Match its actual timeline bounds, even after pause.
                const { loopStart, loopEnd } = state.position;
                if (loop && (loop.song !== state.song || loop.start !== loopStart || loop.end !== loopEnd))
                  loop = undefined;
                const selection = state.contextSelection;
                // Locating the same bars on another track should not transfer
                // the pause action. Only a new audition can take ownership.
                if (playing && loopEnd > loopStart && selection && !sameScoreSelection(loop?.selection, selection)
                  && (!loop || sameScoreSelection(requestedLoop.current?.selection, selection))) {
                  const bounds = instance.getContextSelectionLoop();
                  if (bounds && bounds[0] === loopStart && bounds[1] === loopEnd)
                    loop = { song: state.song, start: loopStart, end: loopEnd, selection };
                }
                const active = playing ? loop?.selection : undefined;
                if (active !== reported) {
                  reported = active;
                  latest.current.onPlayingPassage(active);
                }
              }
              if (!state.editor || !state.song || state.editor.revision === revision.current) return;
              revision.current = state.editor.revision;
              const snapshot = snapshotOf(state);
              if (snapshot) latest.current.onSnapshot?.(snapshot);
            }));
            void hostControls.load(structuredClone(latest.current.initial.song), {
              documentIdentity: latest.current.initial.identity, documentRevision: latest.current.initial.editorRevision,
              selection: latest.current.initial.selection,
            }).then(async () => {
              if (disposed) return;
              await instance.configure({ theme: latest.current.theme });
              if (disposed) return;
              revision.current = instance.getState().editor?.revision ?? -1;
              const snapshot = snapshotOf(instance.getState());
              if (snapshot) latest.current.onSnapshot?.(snapshot);
              if (latest.current.initialContext) instance.setContextSelection(latest.current.initialContext);
              ready = true; loaded.current = true;
              setLoadState('ready');
            }).catch(cause => { if (!disposed) { setError(errorMessage(cause)); setLoadState('failed'); } });
          },
        },
      });
    }).catch(cause => { if (!disposed) { setError(errorMessage(cause)); setLoadState('failed'); } });
    const localeListener = () => i18n?.setLocale(latest.current.language);
    window.addEventListener('openmusic-language', localeListener);
    return () => {
      disposed = true; loaded.current = false;
      if (reported) latest.current.onPlayingPassage?.(undefined);
      subscriptions.forEach(off => off()); mount?.destroy(); player.current = undefined;
      window.removeEventListener('openmusic-language', localeListener);
    };
  }, [attempt, props.projectId, props.preview]);
  useEffect(() => { if (loaded.current) player.current?.setContextSelection(props.initialContext); }, [props.initialContext?.partId, props.initialContext?.startMeasure, props.initialContext?.endMeasure]);
  useEffect(() => { void player.current?.configure({ theme: props.theme }).catch(cause => setError(errorMessage(cause))); }, [props.theme]);
  useEffect(() => { window.dispatchEvent(new Event('openmusic-language')); }, [props.language]);
  return <div className={`om-player ${props.preview ? 'om-player-preview' : ''}`}>
    {loadState === 'loading' ? props.loadingView ?? <div className="om-score-state om-player-loading" role="status">
      <LoaderCircle className="om-spin" size={18} aria-hidden="true" />
      <span>{t('正在载入曲谱…', 'Loading the score…')}</span>
    </div> : null}
    {loadState === 'failed' ? <div className="om-score-state om-player-failed">
      <span className="om-score-state-icon"><CircleAlert size={22} aria-hidden="true" /></span>
      <div role="alert">
        <h2>{t('曲谱未能载入', 'Could not load the score')}</h2>
        {error ? <p>{error}</p> : null}
      </div>
      <Button size="sm" onClick={() => { setError(''); setLoadState('loading'); setAttempt(value => value + 1); }}><RotateCcw size={14} aria-hidden="true" />{t('重新载入曲谱', 'Retry loading score')}</Button>
    </div> : null}
    {loadState === 'ready' && error ? <div className="om-player-feedback">
      <CircleAlert size={16} aria-hidden="true" />
      <span role="alert">{error}</span>
      <Button tone="ghost" size="icon" aria-label={t('关闭播放器提示', 'Dismiss player message')} onClick={() => setError('')}><X size={14} /></Button>
    </div> : null}
    <div ref={root} className="om-player-root" aria-busy={loadState === 'loading' || undefined} inert={loadState !== 'ready'} />
    {recordingViewport && props.recordingView ? createPortal(props.recordingView, recordingViewport) : null}
  </div>;
});

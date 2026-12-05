import { localizeDiagnostic, localizeGenerationNotice, localizeProjectTitle, localizeRevision, revisionMatchesQuery, revisionSource } from '../shared/localization';
import { instrumentsForTemplate, isMusicStyleId } from '@local-score/music-generation/presets';
import { GenerationPreferences, instrumentLabel, musicStyleLabel } from './GenerationPreferences';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronRight, Clock3, Download, Eye, FileMusic, Headphones, History, LoaderCircle, Music, PanelRightClose, PanelRightOpen, Pause, Pencil, Plus, Repeat, RotateCcw, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type { AppSettings, Artifact, ComposerDraft, ComposerExecution, ExportFormat, Message, ProjectDetail, ProviderProfile, Run, ScoreRevision, ScoreRevisionSummary, ScoreSnapshot, ScoreContextAttachment, WorkspaceCollection } from '../shared/contracts';
import { PlayerPane, type PlayerHandle } from './PlayerPane';
import { CandidateChanges } from './CandidateChanges';
import { PassagePicker } from './PassagePicker';
import { SkillPicker, type BuiltinSkillId } from './SkillPicker';
import { MusicDialog, type MusicDialogHandle, type MusicDraft } from './MusicDialog';
import { MusicPreviewSession, RecordingPlayback, type RecordingReference } from './recording-playback';
import { RecordingLyrics } from './RecordingLyrics';
import { currentRevision, errorMessage, SaveQueue } from './state';
import { Button, Dialog, SelectField, type Translate } from './ui';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { generationValidation, measureRangeLabel, runStage, scoreOverview, WORKSPACE_PAGE_SIZE } from './workspace-utils';
import { captureScoreContext, findScorePassage, migrateScoreContext, resolveScoreContext, retargetScoreContext, sameScorePassage, scoreContextLineage } from './score-context';
import { documentHash } from '@local-score/engine/document';
import type { ScoreContextSelection } from '@local-score/engine';
import { requiresApiKey } from '../shared/provider-presets';
import { requiredModelRoles } from '../shared/model-readiness';

export interface WorkspaceHandle { flush(): Promise<void> }
const wavWithCreditsSaved: [string, string] = [
  'WAV 和采样署名文件（.credits.txt）已保存到所选文件夹。',
  'The WAV and its sample credits (.credits.txt) were saved to the selected folder.',
];
interface Props {
  initial: ProjectDetail; initialPrompt?: string; profiles: ProviderProfile[]; settings: AppSettings; theme: 'light' | 'dark'; t: Translate;
  onImport(): void; onSettings(): void; onMusicSettings?(reopen: () => void): void; onProjectsChanged(): void;
}
export const Workspace = forwardRef<WorkspaceHandle, Props>(function Workspace({ initial, initialPrompt = '', profiles, settings, theme, t, onImport, onSettings, onMusicSettings = onSettings, onProjectsChanged }, ref) {
  const [detail, setDetail] = useState(initial);
  const [initialSnapshot, setInitialSnapshot] = useState(() => currentRevision(initial.revisions, initial.project.currentRevisionId));
  const [snapshot, setSnapshot] = useState<ScoreSnapshot | undefined>(initialSnapshot);
  const [currentId, setCurrentId] = useState(initial.project.currentRevisionId);
  const currentIdRef = useRef(currentId);
  const player = useRef<PlayerHandle>(null);
  const [contextSelection, setContextSelection] = useState<ScoreContextSelection>();
  const [passagePicker, setPassagePicker] = useState<{ replacingId?: string; selection?: ScoreContextSelection }>();
  const [startingSelectionLoop, setStartingSelectionLoop] = useState(false);
  const selectionLoopPending = useRef(false);
  const [previewContext, setPreviewContext] = useState<ScoreContextAttachment>();
  const preview = useRef<PlayerHandle>(null);
  const musicDialog = useRef<MusicDialogHandle>(null);
  const musicDraft = useRef<MusicDraft>({ style: '', lyrics: '' });
  const musicButton = useRef<HTMLButtonElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const [sourceRunId, setSourceRunId] = useState<string>();
  const skillButton = useRef<HTMLButtonElement>(null);
  const musicEntry = useRef<'toolbar' | 'skills'>('toolbar');
  const musicOpened = useRef(false);
  const [playerEpoch, setPlayerEpoch] = useState(0);
  const playerEpochRef = useRef(0);
  const replacingDocument = useRef(false);
  const [chatOpen, setChatOpen] = useState(() => {
    try {
      const preference = localStorage.getItem('openmusic.chat-collapsed');
      return preference === null ? !initial.project.builtinDemo : preference !== 'true';
    } catch { return !initial.project.builtinDemo; }
  });
  const [showDemoHelp, setShowDemoHelp] = useState(() => {
    if (!initial.project.builtinDemo) return false;
    try { return localStorage.getItem(`openmusic.demo-help.${initial.project.id}`) !== 'dismissed'; } catch { return true; }
  });
  const [previewId, setPreviewId] = useState<string>();
  const [previewMode, setPreviewMode] = useState<'candidate' | 'original'>('candidate');
  const [previewPassage, setPreviewPassage] = useState<number>();
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [dialog, setDialog] = useState<'history' | 'export' | 'project' | 'generation' | 'music' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ text: [string, string]; warnings?: string[] }>();
  const localizedNotice = notice && [t(...notice.text), ...(notice.warnings ?? []).map(warning => localizeDiagnostic(warning, t))].join('\n');
  const [historyQuery, setHistoryQuery] = useState('');
  const [historySource, setHistorySource] = useState('all');
  const [historyVisible, setHistoryVisible] = useState(WORKSPACE_PAGE_SIZE);
  const [artifactQuery, setArtifactQuery] = useState('');
  const [artifactFormat, setArtifactFormat] = useState('all');
  const [artifactsVisible, setArtifactsVisible] = useState(WORKSPACE_PAGE_SIZE);
  const [exportingFormat, setExportingFormat] = useState<ExportFormat>();
  const [applyConfirmation, setApplyConfirmation] = useState<{ revisionId: string; currentId?: string }>();
  const [discardId, setDiscardId] = useState<string>();
  const [replacedDraft, setReplacedDraft] = useState<Pick<ComposerDraft, 'prompt' | 'kind' | 'execution' | 'context'>>();
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const chatToggle = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [draft, setDraft] = useState<ComposerDraft>(() => migrateScoreContext({ ...(initial.composerDraft ?? {
    id: crypto.randomUUID(), prompt: initialPrompt,
    kind: (initial.revisionSummaries ?? initial.revisions).some(revision => revision.source === 'import' || revision.source === 'generation' || revision.source === 'ai-edit') || initialSnapshot?.song.parts.some(part => part.measures.some(measure => measure.voices.some(voice => voice.beats.some(beat => !beat.rest && beat.notes.some(note => !note.rest))))) ? 'edit' : 'compose',
  }), version: 2, execution: { profileId: profiles[0]?.id, durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, ...initial.composerDraft?.execution, instruments: initial.composerDraft?.execution?.instruments ?? instrumentsForTemplate(initial.project.template), styleId: initial.composerDraft?.execution?.styleId ?? 'auto' } }, initialSnapshot, initial.project.currentRevisionId));
  const draftRef = useRef(draft);
  const { prompt, kind } = draft;
  const [draftSaving, setDraftSaving] = useState<'saved' | 'saving' | 'error'>(!initial.composerDraft && initialPrompt ? 'saving' : 'saved');
  const draftQueue = useRef<SaveQueue<ComposerDraft> | undefined>(undefined);
  const submission = useRef<Promise<void> | undefined>(undefined);
  const operation = useRef<Promise<void> | undefined>(undefined);
  const pageSequence = useRef<Partial<Record<WorkspaceCollection, number>>>({});
  const [loadingPages, setLoadingPages] = useState<WorkspaceCollection[]>([]);
  const execution = draft.execution;
  const profileId = execution?.profileId ?? profiles[0]?.id ?? '';
  const duration = execution?.durationSeconds ?? 30;
  const difficulty = execution?.difficulty ?? 'intermediate';
  const maxCalls = execution?.maxCalls ?? 64;
  const instruments = execution?.instruments ?? instrumentsForTemplate(initial.project.template);
  const styleId = execution?.styleId ?? 'auto';
  const displayTitle = localizeProjectTitle(detail.project, t);
  const [projectTitle, setProjectTitle] = useState(displayTitle);
  const [constraints, setConstraints] = useState(initial.project.constraints);
  const projectId = initial.project.id;
  const translate = useRef(t);
  translate.current = t;
  const pauseScores = useCallback(() => { player.current?.pause(); preview.current?.pause(); }, []);
  const [musicPreviews] = useState(() => new MusicPreviewSession(projectId));
  const [recording] = useState(() => new RecordingPlayback(musicPreviews, pauseScores, () => {
    setError(translate.current('原曲无法播放，请重试或切换到曲谱试听。', 'Could not play the recording. Retry or switch to score preview.'));
  }));
  const recordingMode = useSyncExternalStore(
    useCallback(listener => recording.subscribe(listener), [recording]),
    useCallback(() => recording.getState().mode, [recording]),
  );
  const [linkedRecording, setLinkedRecording] = useState<{ runId: string; audio?: RecordingReference }>();
  const chatScroll = useRef<HTMLDivElement>(null);
  const chatContent = useRef<HTMLDivElement>(null);
  const followMessages = useRef(true);
  const previousScrollTop = useRef(0);
  const previousLatestMessage = useRef(latestMessageId(initial.messages));
  const newestMessage = latestMessageId(detail.messages);
  const [unreadMessages, setUnreadMessages] = useState(false);
  const scrollToLatest = useCallback(() => {
    followMessages.current = true;
    const viewport = chatScroll.current;
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight;
      previousScrollTop.current = viewport.scrollTop;
    }
  }, []);
  const refreshSequence = useRef(0);
  const mounted = useRef(true);
  const eventSequence = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++refreshSequence.current;
    try {
      const fresh = await window.openMusic.invoke('projects.open', { projectId, compact: true });
      if (!mounted.current || request !== refreshSequence.current) return;
      setDetail(previous => fresh.pages ? { ...fresh,
        revisions: cacheRevisions(mergeById(previous.revisions, fresh.revisions), fresh.project.currentRevisionId),
        revisionSummaries: mergeById(previous.revisionSummaries ?? [], fresh.revisionSummaries ?? []),
        messages: mergeById(previous.messages, fresh.messages).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        runs: mergeById(previous.runs, fresh.runs),
        artifacts: mergeById(previous.artifacts, fresh.artifacts),
        pages: { ...fresh.pages, ...previous.pages },
      } : fresh);
      onProjectsChanged();
    } catch (cause) {
      if (mounted.current && request === refreshSequence.current) throw cause;
    }
  }, [projectId, onProjectsChanged]);
  if (!draftQueue.current) draftQueue.current = new SaveQueue<ComposerDraft>(async next => {
    setDraftSaving('saving');
    try {
      await window.openMusic.invoke('drafts.save', { projectId, draft: next });
      if (draftRef.current.id === next.id) setDraftSaving('saved');
    } catch (cause) {
      setDraftSaving('error'); setError(errorMessage(cause)); throw cause;
    }
  }, () => { /* Save failures are shown for both autosave and explicit flush. */ });
  const changeDraft = (change: Partial<Omit<ComposerDraft, 'id'>>) => {
    const next = { ...draftRef.current, ...change, id: crypto.randomUUID() };
    draftRef.current = next; setDraft(next); setDraftSaving('saving');
    draftQueue.current!.enqueue(next);
  };
  const changeExecution = (change: Partial<ComposerExecution>) => changeDraft({ version: 2, execution: {
    profileId, durationSeconds: duration, difficulty, maxCalls, ...draftRef.current.execution, ...change,
  } });
  const setProfileId = (value: string) => changeExecution({ profileId: value });
  const setDuration = (value: number) => changeExecution({ durationSeconds: value });
  const setDifficulty = (value: ComposerExecution['difficulty']) => changeExecution({ difficulty: value });
  const setMaxCalls = (value: number) => changeExecution({ maxCalls: value });
  const insertExample = (change: Pick<ComposerDraft, 'prompt' | 'kind'> & Partial<Pick<ComposerDraft, 'execution' | 'context'>>) => {
    const previous = draftRef.current;
    changeDraft(change);
    if (previous.prompt || previous.context?.length || previous.execution?.scope || previous.execution?.editScope || change.execution) {
      setReplacedDraft({ prompt: previous.prompt, kind: previous.kind, execution: previous.execution, context: previous.context });
    } else setReplacedDraft(undefined);
    composerInput.current?.focus();
  };
  const reuseRun = (run: Run, message?: Message) => {
    const previous = draftRef.current.execution!;
    const composition = run.composition;
    insertExample({
      prompt: run.prompt,
      kind: run.kind,
      context: message?.context ?? [],
      execution: {
        ...previous, profileId: run.profileId, maxCalls: run.maxCalls, scope: undefined, scopeEnabled: false,
        editScope: run.kind === 'edit' ? (message?.context?.length ? 'passages' : 'whole') : undefined,
        ...(composition ? {
          durationSeconds: composition.durationSeconds,
          difficulty: composition.difficulty === 'easy' ? 'beginner' : composition.difficulty,
          instruments: [...composition.instruments], styleId: composition.styleId ?? 'auto',
        } : {}),
      },
    });
    setChatOpen(true);
  };
  const reuseRunFromHistory = (runId: string, run?: Run, message = detail.messages.find(item => item.runId === runId && item.role === 'user')) => void perform(async () => {
    if (run && (message?.context?.length || run.kind === 'compose')) { reuseRun(run, message); return; }
    const original = await window.openMusic.invoke('runs.request', { projectId, runId });
    if (!original) throw new Error(t('找不到这条任务的原始消息，无法确认它的曲谱范围。', 'The original message could not be found, so its score scope could not be restored.'));
    reuseRun(original.run, original.message);
  });
  useImperativeHandle(ref, () => ({ flush: async () => {
    await operation.current;

    await draftQueue.current!.flush();
    // Registration can atomically consume the submitted draft. Wait before
    // leaving, then persist any input made while that request was in flight.
    await submission.current;

    await draftQueue.current!.flush();
  } }), []);
  useEffect(() => {
    mounted.current = true;
    if ((!initial.composerDraft && initialPrompt) || (initial.composerDraft && (!initial.composerDraft.execution || JSON.stringify(initial.composerDraft.context) !== JSON.stringify(draftRef.current.context)))) draftQueue.current!.enqueue(draftRef.current);
    return () => {
      mounted.current = false;
      refreshSequence.current++;
      draftQueue.current?.dispose();
      recording.setSource(undefined, undefined);
      if (musicOpened.current) void Promise.resolve().then(() => {
        if (!mounted.current) return window.openMusic.invoke('music.clearPreview', { projectId, leave: true });
      }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = window.openMusic.subscribe(event => {
      eventSequence.current = Math.max(eventSequence.current, event.seq);
      if (event.type === 'music') {
        if (event.projectId === projectId && recordingChanged(event.payload)) void refresh().catch(cause => setError(errorMessage(cause)));
        return;
      }
      if (event.type === 'backend') { void refresh().catch(cause => setError(errorMessage(cause))); return; }
      if (event.projectId !== projectId) return;
      if (event.type === 'run' && isRun(event.payload)) {
        const run = event.payload;
        setDetail(previous => ({ ...previous, runs: mergeById(previous.runs, [run]) }));
        if (run.status === 'running' || run.status === 'created') return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void refresh().catch(cause => setError(errorMessage(cause))); }, 120);
    });
    const reconnect = () => {
      void window.openMusic.invoke('runs.events', { after: eventSequence.current }).then(events => {
        for (const event of events) eventSequence.current = Math.max(eventSequence.current, event.seq);
        return refresh();
      }).catch(cause => setError(errorMessage(cause)));
    };
    window.addEventListener('focus', reconnect);
    return () => { off(); window.removeEventListener('focus', reconnect); if (timer) clearTimeout(timer); };
  }, [projectId, refresh]);
  useEffect(() => {
    const isNewMessage = newestMessage && newestMessage !== previousLatestMessage.current;
    previousLatestMessage.current = newestMessage;
    if (followMessages.current && chatOpen) {
      scrollToLatest();
      setUnreadMessages(false);
    } else if (isNewMessage) setUnreadMessages(true);
  }, [newestMessage, chatOpen, scrollToLatest]);
  useEffect(() => {
    if (!chatOpen || !chatScroll.current || !chatContent.current) return;
    const layout = new ResizeObserver(() => { if (followMessages.current) scrollToLatest(); });
    layout.observe(chatContent.current);
    layout.observe(chatScroll.current);
    return () => layout.disconnect();
  }, [chatOpen, scrollToLatest]);
  useEffect(() => {
    try { localStorage.setItem('openmusic.chat-collapsed', String(!chatOpen)); } catch { /* Optional layout preference. */ }
  }, [chatOpen]);

  const perform = (action: () => Promise<void>) => {
    if (busyRef.current) return operation.current ?? Promise.resolve();
    busyRef.current = true; setBusy(true); setError(''); setNotice(undefined);
    const task = (async () => {
      try { await action(); } catch (cause) { setError(errorMessage(cause)); } finally { busyRef.current = false; setBusy(false); }
    })();
    operation.current = task;
    void task.finally(() => { if (operation.current === task) operation.current = undefined; });
    return task;
  };
  const loadPage = async (collection: WorkspaceCollection, replace = false) => {
    const sequence = (pageSequence.current[collection] ?? 0) + 1;
    pageSequence.current[collection] = sequence;
    setLoadingPages(previous => [...new Set([...previous, collection])]);
    try {
      const page = await window.openMusic.invoke('projects.page', { projectId, collection, limit: WORKSPACE_PAGE_SIZE,
        ...(!replace ? { cursor: detail.pages?.[collection]?.nextCursor } : {}),
        ...(collection === 'revisions' ? { query: historyQuery, source: historySource } : {}),
        ...(collection === 'artifacts' ? { query: artifactQuery, format: artifactFormat } : {}),
      });
      if (!mounted.current || sequence !== pageSequence.current[collection]) return;
      setDetail(previous => {
        const next = { ...previous, pages: { ...previous.pages, [collection]: { nextCursor: page.nextCursor } } };
        if (collection === 'revisions' || collection === 'candidates') {
          const status = collection === 'candidates' ? 'candidate' : 'accepted';
          const old = previous.revisionSummaries ?? previous.revisions.map(summaryOf);
          next.revisionSummaries = mergeById(replace ? old.filter(item => item.status !== status) : old, page[collection] ?? []);
        } else if (collection === 'messages') next.messages = mergeById(replace ? [] : previous.messages, page.messages ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        else if (collection === 'runs') next.runs = mergeById(replace ? [] : previous.runs, page.runs ?? []);
        else next.artifacts = mergeById(replace ? [] : previous.artifacts, page.artifacts ?? []);
        return next;
      });
    } catch (cause) { if (mounted.current && sequence === pageSequence.current[collection]) setError(errorMessage(cause)); }
    finally { if (mounted.current && sequence === pageSequence.current[collection]) setLoadingPages(previous => previous.filter(value => value !== collection)); }
  };
  const filterKey = useRef({ history: `${historyQuery}\0${historySource}`, artifacts: `${artifactQuery}\0${artifactFormat}` });
  useEffect(() => {
    const history = `${historyQuery}\0${historySource}`;
    if (!detail.pages || history === filterKey.current.history) return;
    const timer = setTimeout(() => { filterKey.current.history = history; void loadPage('revisions', true); }, 180);
    return () => clearTimeout(timer);
  }, [historyQuery, historySource]);
  useEffect(() => {
    const artifacts = `${artifactQuery}\0${artifactFormat}`;
    if (!detail.pages || artifacts === filterKey.current.artifacts) return;
    const timer = setTimeout(() => { filterKey.current.artifacts = artifacts; void loadPage('artifacts', true); }, 180);
    return () => clearTimeout(timer);
  }, [artifactQuery, artifactFormat]);
  const revisionSummaries = detail.revisionSummaries ?? detail.revisions;
  const candidates = revisionSummaries.filter(revision => revision.status === 'candidate');
  const selectedPreview = previewId ? detail.revisions.find(revision => revision.id === previewId) : undefined;
  const candidate = selectedPreview?.status === 'candidate' ? selectedPreview : undefined;
  const base = candidate ? detail.revisions.find(revision => revision.id === candidate.parentId) : undefined;
  const baseLabel = candidate?.source === 'song' ? t('转换前的曲谱', 'Previous score') : t('原版', 'Original');
  const previewRevision = candidate ? (previewMode === 'original' ? base : candidate) : selectedPreview;
  const displayedMusicRunId = (selectedPreview ? previewRevision : currentRevision(detail.revisions, currentId))?.musicRunId;
  const projectRecording = detail.recording;
  const knownLinkedRecording = projectRecording?.runId === displayedMusicRunId ? projectRecording : undefined;
  const needsLinkedLookup = !!displayedMusicRunId && !knownLinkedRecording;
  useEffect(() => {
    if (!displayedMusicRunId || !needsLinkedLookup) return;
    let sequence = 0;
    const load = async () => {
      const request = ++sequence;
      let audio: RecordingReference | undefined;
      try { audio = (await window.openMusic.invoke('music.get', { projectId, runId: displayedMusicRunId }))?.audio; }
      catch { /* Score playback remains available when the recording cannot be resolved. */ }
      if (request === sequence) setLinkedRecording({ runId: displayedMusicRunId, audio });
    };
    void load();
    const unsubscribe = window.openMusic.subscribe(event => {
      if (event.type === 'music' && event.projectId === projectId && event.runId === displayedMusicRunId && recordingChanged(event.payload)) void load();
    });
    return () => { sequence++; unsubscribe(); };
  }, [projectId, displayedMusicRunId, needsLinkedLookup]);
  const displayedRecording = displayedMusicRunId
    ? knownLinkedRecording ?? (linkedRecording?.runId === displayedMusicRunId ? linkedRecording.audio : undefined)
    : selectedPreview ? undefined : projectRecording;
  const waitingForRecording = needsLinkedLookup && linkedRecording?.runId !== displayedMusicRunId;
  useLayoutEffect(() => {
    if (displayedRecording || waitingForRecording) musicOpened.current = true;
    recording.setSource(displayedMusicRunId ?? displayedRecording?.runId, displayedRecording, waitingForRecording);
  }, [recording, displayedRecording, displayedMusicRunId, waitingForRecording]);
  const recordingView = displayedRecording
    ? <RecordingLyrics key={displayedRecording.id} projectId={projectId} assetId={displayedRecording.id} recording={recording} t={t} />
    : <div className="om-score-state" role="status">{t('正在载入原曲…', 'Loading the recording…')}</div>;
  const selectedPassage = candidate?.changedPassages?.[previewPassage ?? -1];
  const previewSelection = previewRevision && (selectedPassage ? findScorePassage(previewRevision, selectedPassage)
    : previewContext ? resolveScoreContext(previewRevision, previewRevision.id, previewContext) : undefined);
  const activeRun = detail.runs.find(run => run.status === 'running' || run.status === 'created');
  const runsById = useMemo(() => new Map(detail.runs.map(run => [run.id, run])), [detail.runs]);
  const latestRun = activeRun ?? detail.runs.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const accepted = revisionSummaries.filter(revision => revision.status === 'accepted').slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const selectionPart = snapshot?.song.parts.find(part => part.partId === contextSelection?.partId);
  const contextHash = useMemo(() => snapshot ? documentHash(snapshot.song) : undefined, [snapshot]);
  const attachedContext = kind === 'compose' ? [] : draft.context ?? [];
  const compatibleRevisions = useMemo(() => scoreContextLineage(currentId, revisionSummaries), [currentId, revisionSummaries]);
  const locatedContext = useMemo(() => draft.context?.map(context => ({ context, selection: resolveScoreContext(snapshot, currentId, context, contextHash) })) ?? [], [draft.context, snapshot, currentId, contextHash]);
  const staleContext = kind === 'compose' ? [] : locatedContext.filter(item => !item.selection).map(item => item.context);
  const currentPassage = !!contextSelection && kind !== 'compose' && locatedContext.some(({ selection }) => selection?.partId === contextSelection.partId && selection.startMeasure === contextSelection.startMeasure && selection.endMeasure === contextSelection.endMeasure);
  const refreshedContext = useMemo(() => snapshot && currentId && contextHash
    ? locatedContext.flatMap(({ context, selection }) => {
      if (selection) return [];
      const refreshed = retargetScoreContext(snapshot, currentId, context, contextHash, compatibleRevisions);
      return refreshed ? [refreshed] : [];
    }) : [], [locatedContext, snapshot, currentId, contextHash, compatibleRevisions]);
  const selectedProfile = profiles.find(profile => profile.id === profileId);
  const effectiveProfiles = selectedProfile ? requiredModelRoles(kind).map(role => {
    const assigned = selectedProfile.roleProfiles?.[role];
    return assigned ? profiles.find(profile => profile.id === assigned) : selectedProfile;
  }) : [];
  const missingKey = effectiveProfiles.find(profile => profile && !profile.hasKey && requiresApiKey(profile));
  const modelConfigurationError = effectiveProfiles.includes(undefined)
    ? t('所选配置引用了已移除的模型。', 'The selected profile references an unavailable model.')
    : missingKey ? t(`模型配置“${missingKey.name}”需要 API Key。`, `“${missingKey.name}” needs an API key.`) : '';
  const profileError = profiles.length && !selectedProfile ? t('已保存的模型配置不可用，请重新选择。', 'The saved model profile is unavailable. Choose a profile before sending.') : '';
  const ensembleError = kind === 'compose' ? !instruments.length ? t('请至少选择一种乐器。', 'Choose at least one instrument.') : instruments.length > 16 || new Set(instruments).size !== instruments.length ? t('请选择最多 16 种不重复的乐器。', 'Choose up to 16 distinct instruments.') : !isMusicStyleId(styleId) ? t('请选择有效的音乐风格。', 'Choose an available music style.') : '' : '';
  const parameterError = generationValidation(kind, duration, maxCalls, t);
  const promptLength = prompt.trim().length;
  const promptTooLong = promptLength > 8000;
  const previewBlocksSend = !!selectedPreview && kind !== 'compose';
  const missingLegacyScope = kind !== 'compose' && !attachedContext.length && execution?.scopeEnabled !== false && !!(execution?.scopeEnabled || execution?.scope);
  const needsEditScope = kind === 'edit' && !attachedContext.length && (execution?.editScope === 'passages' || missingLegacyScope);
  const scopeError = staleContext.length
    ? t('请逐个处理失效片段后再发送。', 'Resolve the unavailable passages before sending.')
    : missingLegacyScope
      ? t('已保存的范围已失效，请重新添加片段。', 'The saved range is unavailable. Attach a new passage.')
      : needsEditScope
        ? t('请添加片段，或明确选择修改整份曲谱。', 'Add a passage or choose to edit the whole score.')
        : '';
  const filteredHistory = accepted.filter(revision => (historySource === 'all' || revision.source === historySource || (historySource === 'ai' && ['generation', 'ai-edit'].includes(revision.source))) && revisionMatchesQuery(revision.summary, revision.source, historyQuery));
  const filteredArtifacts = detail.artifacts.filter(artifact => (artifactFormat === 'all' || artifact.format === artifactFormat) && `${artifact.name} ${artifact.format}`.toLocaleLowerCase().includes(artifactQuery.trim().toLocaleLowerCase())).slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const staleCandidate = !!candidate && candidate.parentId !== currentId;
  const focusComposer = () => { setChatOpen(true); requestAnimationFrame(() => composerInput.current?.focus()); };
  const returnToCurrentScore = () => { preview.current?.pause(); setPreviewId(undefined); setPreviewContext(undefined); };
  const nextCandidate = candidates.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const showRevision = (revision: Pick<ScoreRevisionSummary, 'id'> | ScoreRevision, context?: ScoreContextAttachment) => {
    if (busyRef.current) return;
    player.current?.pause(); preview.current?.pause();
    void perform(async () => {
      const loaded = 'song' in revision ? revision : detail.revisions.find(item => item.id === revision.id) ?? await window.openMusic.invoke('revisions.get', { projectId, revisionId: revision.id });
      const original = loaded.parentId && loaded.status === 'candidate'
        ? detail.revisions.find(item => item.id === loaded.parentId) ?? await window.openMusic.invoke('revisions.get', { projectId, revisionId: loaded.parentId }) : undefined;
      setDetail(previous => ({ ...previous, revisions: updatedRevisions(previous, [loaded, ...(original ? [original] : [])]), ...(previous.revisionSummaries ? { revisionSummaries: mergeById(previous.revisionSummaries, [summaryOf(loaded)]) } : {}) }));
      setPreviewContext(context); setPreviewId(revision.id); setDiscardId(undefined); setPreviewMode('candidate'); setPreviewPassage(undefined); setPreviewEpoch(value => value + 1); setApplyConfirmation(undefined);
    });
  };

  const switchCandidatePreview = (mode: 'candidate' | 'original') => {
    const revision = mode === 'original' ? base : candidate;
    if (!revision || mode === previewMode || busyRef.current) return;
    void perform(async () => {
      const selection = selectedPassage ? findScorePassage(revision, selectedPassage)
        : previewContext ? resolveScoreContext(revision, revision.id, previewContext) : undefined;
      try {
        if (!await preview.current?.switchPreview(revision, selection)) setPreviewEpoch(value => value + 1);
      } catch (cause) {
        setPreviewEpoch(value => value + 1);
        throw cause;
      } finally {
        setPreviewMode(mode);
      }
    });
  };

  const playCandidatePassage = (index: number) => {
    const passage = candidate?.changedPassages?.[index];
    const previewPlayer = preview.current;
    if (!passage || !previewRevision || !previewPlayer) return;
    const selection = findScorePassage(previewRevision, passage);
    if (!selection) { setError(t('这个片段在所选版本中不存在。', 'This passage is unavailable in the selected version.')); return; }
    void perform(async () => {
      recording.select('score');
      await previewPlayer.playContextSelectionLoop(selection);
      setPreviewPassage(index);
    });
  };


  const loopSelectedContext = async () => {
    const currentPlayer = player.current;
    if (!currentPlayer || busyRef.current || selectionLoopPending.current) return;
    selectionLoopPending.current = true;
    setStartingSelectionLoop(true);
    setError('');
    try {
      recording.select('score');
      await currentPlayer.playContextSelectionLoop();
    } catch (cause) {
      if (mounted.current && currentPlayer === player.current) setError(errorMessage(cause));
    } finally {
      selectionLoopPending.current = false;
      if (mounted.current) setStartingSelectionLoop(false);
    }
  };

  const addSelectedContext = () => {
    if (busyRef.current) return;
    if (currentPassage) { focusComposer(); return; }
    const captured = player.current?.snapshot() ?? snapshot;
    if (!captured || !currentId || !contextSelection) return;
    if (contextSelection.endMeasure - contextSelection.startMeasure + 1 > 1024) { setError(t('每个片段最多选择 1,024 小节，请缩小范围后再添加。', 'Select up to 1,024 measures per passage before adding it.')); return; }
    const context = captureScoreContext(captured, currentId, contextSelection);
    if (!context) { setError(t('所选片段尚未就绪，请重新载入曲谱后再试。', 'The selected passage is not ready. Reload the score and try again.')); return; }
    if (attachPassages([context])) player.current?.selectContext(undefined);
  };

  const attachPassages = (passages: ScoreContextAttachment[], replacingId?: string) => {
    const draft = draftRef.current;
    const existing = draft.kind === 'compose' ? [] : draft.context ?? [];
    const next = [...existing.flatMap(item => item.id === replacingId ? passages : [item]), ...(replacingId ? [] : passages)]
      .filter((item, index, all) => all.findIndex(other => sameScorePassage(item, other)) === index);
    if (next.length > 8) {
      setError(t('最多附加 8 个片段，请先移除不需要的片段。', 'You can attach up to 8 passages. Remove one before adding more.'));
      focusComposer();
      return false;
    }
    setError('');
    if (replacingId || next.length !== existing.length || draft.kind === 'compose') {
      changeDraft({ context: next, execution: { ...withoutLegacyScope(draft.execution)!, editScope: 'passages' }, kind: draft.kind === 'compose' ? 'edit' : draft.kind });
    }
    focusComposer();
    return true;
  };

  const reusePassages = (passages: ScoreContextAttachment[]) => {
    if (busyRef.current || !snapshot || !currentId || !contextHash) return;
    const currentPassages = passages.map(context => ({
      ...(retargetScoreContext(snapshot, currentId, context, contextHash, compatibleRevisions) ?? context),
      id: crypto.randomUUID(),
    }));
    if (attachPassages(currentPassages)) returnToCurrentScore();
  };

  const removePassage = (id: string) => {
    const current = draftRef.current;
    changeDraft({
      context: (current.context ?? []).filter(item => item.id !== id),
      execution: { ...withoutLegacyScope(current.execution)!, editScope: 'passages' },
    });
    composerInput.current?.focus();
  };

  const refreshPassage = (id: string) => {
    const replacement = refreshedContext.find(item => item.id === id);
    if (replacement && attachPassages([replacement], id)) returnToCurrentScore();
  };

  const savePassage = (selection: ScoreContextSelection) => {
    if (busyRef.current) return false;
    const captured = player.current?.snapshot() ?? snapshot;
    const passage = captured && currentIdRef.current && captureScoreContext(captured, currentIdRef.current, selection);
    if (!passage) {
      setPassagePicker(undefined);
      setError(t('无法添加这个片段，请检查当前曲谱后重试。', 'This passage could not be attached. Check the current score and try again.'));
    } else if (attachPassages([passage], passagePicker?.replacingId)) {
      setPassagePicker(undefined);
      returnToCurrentScore();
      player.current?.selectContext(undefined);
      return true;
    }
    return false;
  };

  const locateContext = (context: ScoreContextAttachment) => {
    const selection = resolveScoreContext(snapshot, currentId, context, contextHash);
    if (selection) {
      returnToCurrentScore();
      player.current?.selectContext(selection);
    } else showRevision({ id: context.revisionId }, context);
  };

  const run = () => {
    if (busyRef.current || activeRun) return;
    const submitted = draftRef.current;
    if (previewBlocksSend) return;
    const task = perform(async () => {
      if (!submitted.prompt.trim()) return;
      if (!profiles.length) { onSettings(); return; }
      if (parameterError || scopeError || profileError || ensembleError || modelConfigurationError) return;
      if (submitted.prompt.trim().length > 8000) throw new Error(t('创作要求最多 8,000 个字符，请精简后再发送。草稿会继续保留。', 'Use at most 8,000 characters before sending. Your draft will be kept.'));

      await draftQueue.current!.flush();
      const captured = player.current?.snapshot() ?? snapshot;
      if (submitted.kind !== 'compose' && !captured) throw new Error(t('先创建或导入一份曲谱。', 'Create or import a score first.'));
      const registered = await window.openMusic.invoke('runs.create', { projectId, profileId, kind: submitted.kind, prompt: submitted.prompt.trim(), draftId: submitted.id, baseRevisionId: currentIdRef.current,
        snapshot: captured, ...(submitted.kind !== 'compose' ? { context: submitted.context } : {}), ...(submitted.kind === 'compose' ? { durationSeconds: duration, instruments: [...(submitted.execution?.instruments ?? instrumentsForTemplate(initial.project.template))], styleId: submitted.execution?.styleId ?? 'auto' } : {}), difficulty, maxCalls });
      if (isRun(registered)) setDetail(previous => previous.runs.some(run => run.id === registered.id) ? previous : { ...previous, runs: [...previous.runs, registered] });
      if (draftRef.current.id === submitted.id) {
        // The backend already cleared this version with the new user message.
        // A second save here could overwrite input made during registration.
        const cleared = { ...submitted, prompt: '', context: [], execution: withoutLegacyScope(submitted.execution) };
        draftRef.current = cleared; setDraft(cleared); setReplacedDraft(undefined);
      }
      try {
        await refresh();
        // Run progress and older-task details can change the chat height in
        // the same render. Follow after that layout, within the chat only.
        requestAnimationFrame(() => {
          scrollToLatest();
          setUnreadMessages(false);
        });
      }
      catch (cause) { throw new Error(`${t('请求已发送，暂时无法刷新对话。', 'Request sent, but the conversation could not refresh.')} ${localizeDiagnostic(errorMessage(cause), t)}`); }
    });
    submission.current = task;
    void task.finally(() => { if (submission.current === task) submission.current = undefined; });
    return task;
  };
  const apply = (revision: ScoreRevisionSummary, operation: 'revisions.adopt' | 'revisions.restore', confirmation?: { currentId?: string }) => perform(async () => {
    if (activeRun) return;

    const staleBase = operation === 'revisions.adopt' && revision.parentId !== currentIdRef.current;
    const confirmedReplacement = confirmation !== undefined && confirmation.currentId === currentIdRef.current;
    if (staleBase && !confirmedReplacement) {
      setApplyConfirmation({ revisionId: revision.id, currentId: currentIdRef.current });
      return;
    }
    preview.current?.pause(); player.current?.pause();
    replacingDocument.current = true;
    try {
      const applied = await window.openMusic.invoke(operation, { projectId, revisionId: revision.id, expectedCurrentRevisionId: currentIdRef.current, ...(staleBase && confirmedReplacement ? { allowStaleBase: true } : {}) });
      refreshSequence.current++;
      currentIdRef.current = applied.id; setCurrentId(applied.id);
      let recoveryError: unknown;
      if (initialSnapshot) {
        try {
          if (!player.current) throw new Error(t('播放器尚未就绪。', 'The player is not ready.'));
          await player.current.restore(applied);
        } catch (cause) {
          // Persistence already committed. Retire the old editor completely so
          // its state can never be saved on top of the newly adopted revision.
          recoveryError = cause;
          playerEpochRef.current += 1;
          setPlayerEpoch(playerEpochRef.current);
          setInitialSnapshot(applied);
        }
      } else setInitialSnapshot(applied);
      setSnapshot(applied); setApplyConfirmation(undefined); setPreviewId(undefined); setDiscardId(undefined); setDialog(null); setContextSelection(undefined);
      const nextDraft = draftRef.current;
      if (nextDraft.kind === 'compose' && !nextDraft.prompt.trim() && !nextDraft.context?.length) changeDraft({ kind: 'edit' });
      setDetail(previous => ({ ...previous, project: { ...previous.project, currentRevisionId: applied.id }, revisions: updatedRevisions(previous, [applied], applied.id), ...(previous.revisionSummaries ? { revisionSummaries: mergeById(previous.revisionSummaries, [summaryOf(applied)]) } : {}) }));
      await refresh();
      if (recoveryError) {
        setError(`${t('新版本已保存，正在重新载入播放器；需要恢复时请使用版本历史。', 'The new revision was saved. Reloading the player; use version history to restore an earlier revision.')} ${localizeDiagnostic(errorMessage(recoveryError), t)}`);
      } else setNotice({ text: operation === 'revisions.restore'
        ? ['已恢复此版本，之前的作品仍保留在历史中。', 'Restored this revision. Earlier versions remain in History.']
        : ['已采用新版本，可从历史恢复之前的作品。', 'Applied the new revision. Earlier versions remain in History.'] });
    } finally { replacingDocument.current = false; }
  });
  const exportRevision = (format: ExportFormat) => perform(async () => {
    if (!currentIdRef.current) throw new Error(t('没有可导出的版本。', 'No saved revision to export.'));
    setExportingFormat(format);
    try {
      const artifact = await window.openMusic.invoke('exports.create', { projectId, revisionId: currentIdRef.current, format, mix: player.current?.mix() });
      // Register the local artifact before the system save dialog: a failed copy
      // must leave a retryable export visible without regenerating audio.
      setDetail(previous => ({ ...previous, artifacts: [...previous.artifacts.filter(item => item.id !== artifact.id), artifact] }));
      setArtifactQuery(''); setArtifactFormat('all'); setArtifactsVisible(WORKSPACE_PAGE_SIZE);
      let saved: boolean;
      try { saved = await window.openMusic.invoke('exports.saveAs', { projectId, artifactId: artifact.id }); }
      catch (cause) { throw new Error(`${t('导出已生成并保存在项目中，请在“已有导出”中重试另存为。', 'The export was generated and kept in this project. Retry saving from Previous exports.')} ${localizeDiagnostic(errorMessage(cause), t)}`); }
      setNotice({
        text: !saved ? ['已取消另存为。导出文件已保存在作品中。', 'Save As was cancelled. The export is saved in the project.']
          : artifact.credits ? wavWithCreditsSaved : ['文件已导出。', 'File exported.'],
        warnings: artifact.warnings,
      });
      await refresh();
    } finally { setExportingFormat(undefined); }
  });
  const savePreviousExport = (artifact: Artifact) => perform(async () => {
    const saved = await window.openMusic.invoke('exports.saveAs', { projectId, artifactId: artifact.id });
    setNotice({
      text: !saved ? ['已取消另存为，项目中的导出文件仍保留。', 'Save cancelled. The export is still kept in this project.']
        : artifact.credits ? wavWithCreditsSaved : ['文件已另存为。', 'File saved as requested.'],
    });
  });

  const onScorePlaybackStart = () => { recording.select('score'); musicDialog.current?.pause(); };
  const openMusicDialog = (entry: 'toolbar' | 'skills', source?: string) => {
    musicOpened.current = true;
    musicEntry.current = entry;
    setSourceRunId(source);
    setDialog('music');
  };
  const changeKind = (next: ComposerDraft['kind']) => {
    const previous = draftRef.current;
    if (next === previous.kind) return;
    if (next === 'compose') {
      changeDraft({ kind: next, context: [], execution: withoutLegacyScope(previous.execution) });
      if (previous.context?.length || previous.execution?.scope || previous.execution?.editScope) setReplacedDraft({
        prompt: previous.prompt, kind: previous.kind, execution: previous.execution, context: previous.context,
      });
    } else changeDraft({ kind: next });
  };
  const selectSkill = (skill: BuiltinSkillId) => {
    switch (skill) {
      case 'generate-music': changeKind('compose'); focusComposer(); break;
      case 'edit-score':
        changeKind('edit');
        if (!draftRef.current.context?.length) {
          changeExecution({ editScope: 'passages' });
          setPassagePicker({ selection: contextSelection });
        }
        else focusComposer();
        break;
      case 'generate-song': openMusicDialog('skills'); break;
      case 'export-score': setDialog('export'); break;
    }
  };
  const saveState = draftSaving;
  const normalizedProjectTitle = detail.project.title.trim().normalize();
  const duplicateScoreTitle = (score?: ScoreSnapshot) =>
    score?.song.title.trim().normalize() === normalizedProjectTitle ? '' : undefined;
  const toggleChatLabel = chatOpen ? t('收起对话', 'Collapse conversation') : t('展开对话', 'Expand conversation');
  const candidateToReview = nextCandidate?.id === selectedPreview?.id ? undefined : nextCandidate;
  return <section className="om-workspace">
    <div className="om-workspace-header">
      <header className="om-project-heading">
        <h1 title={displayTitle}>{displayTitle}</h1>
        <div className="om-toolbar">
          <span className={`om-save-state is-${saveState}`} aria-live="polite">
            <span className="om-save-dot" aria-hidden="true" />
            {saveState === 'saving' ? t('保存中', 'Saving') : saveState === 'error' ? t('保存失败', 'Save failed') : t('已保存', 'Saved')}
          </span>
          <div className="om-toolbar-actions">
            {saveState === 'error' ? <Button size="sm" className="om-toolbar-compact" disabled={busy} aria-label={t('重试保存', 'Retry saving')} title={t('重试保存', 'Retry saving')} onClick={() => void perform(async () => {
              await draftQueue.current!.flush();
              setNotice({ text: ['修改已保存。', 'Your changes are saved.'] });
            })}><RotateCcw size={15} /><span>{t('重试保存', 'Retry saving')}</span></Button> : null}
            <Button tone="ghost" size="icon" aria-label={t('项目设置', 'Project settings')} title={t('项目设置', 'Project settings')} onClick={() => { setProjectTitle(displayTitle); setConstraints(detail.project.constraints); setDialog('project'); }}><SlidersHorizontal size={17} /></Button>
            <Button ref={musicButton} tone="ghost" size="sm" className="om-toolbar-compact" aria-label={t('生成歌曲', 'Generate song')} title={t('生成歌曲', 'Generate song')} aria-haspopup="dialog" onClick={() => openMusicDialog('toolbar')}><Music size={16} /><span>{t('生成歌曲', 'Generate song')}</span></Button>
            <Button tone="ghost" size="sm" className="om-toolbar-compact" aria-label={t('历史', 'History')} title={t('历史', 'History')} aria-haspopup="dialog" onClick={() => setDialog('history')}><History size={16} /><span>{t('历史', 'History')}</span></Button>
            <Button size="sm" className="om-toolbar-export" aria-label={t('导出', 'Export')} title={t('导出', 'Export')} aria-haspopup="dialog" onClick={() => setDialog('export')} disabled={!currentId}><Download size={16} /><span>{t('导出', 'Export')}</span></Button>
          </div>
          <Button ref={chatToggle} tone="ghost" size="icon" className="om-chat-toggle" aria-controls="openmusic-chat" aria-expanded={chatOpen} aria-label={toggleChatLabel} title={toggleChatLabel} onClick={() => setChatOpen(open => !open)}>{chatOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</Button>
        </div>
      </header>
      {error ? <div className="om-banner om-error" role="alert"><span>{localizeDiagnostic(error, t)}</span><Button tone="ghost" onClick={() => setError('')} aria-label={t('关闭错误', 'Dismiss error')}><X size={15} /></Button></div> : null}
      {localizedNotice ? <div className="om-banner om-success" role="status"><span>{localizedNotice}</span><Button tone="ghost" onClick={() => setNotice(undefined)} aria-label={t('关闭提示', 'Dismiss message')}><X size={15} /></Button></div> : null}
      {showDemoHelp ? <aside className="om-demo-banner" aria-label={t('示范曲创作提示', 'Example score tips')}><FileMusic size={17} aria-hidden="true" /><div><strong>{t('让这首歌成为你的起点', 'Make this piece your own')}</strong><p>{t('按播放试听，拖选一段曲谱并添加到对话。描述想法，先比较 AI 候选，再采用喜欢的版本。', 'Listen, drag across a passage and add it to the conversation. Describe your idea, compare AI candidates and apply your favorite version.')}</p></div><Button tone="ghost" aria-label={t('收起示范曲说明', 'Dismiss example tips')} onClick={() => { setShowDemoHelp(false); try { localStorage.setItem(`openmusic.demo-help.${initial.project.id}`, 'dismissed'); } catch { /* Tips can still be dismissed for this visit. */ } }}><X size={15} /></Button></aside> : null}
      {candidateToReview || activeRun ? <div className="om-workspace-next">
        {candidateToReview ? <Sparkles size={14} aria-hidden="true" /> : <LoaderCircle className="om-spin" size={14} aria-hidden="true" />}
        <span role="status">{candidateToReview ? t(`${candidates.length} 个候选等待试听，选择喜欢的版本后采用。`, `${candidates.length} candidate${candidates.length === 1 ? '' : 's'} ready. Preview before applying.`) : t('创作正在进行，当前曲谱仍可试听。', 'Creation is in progress. You can still listen to the current score.')}</span>
        {candidateToReview ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => showRevision(candidateToReview)}>{t('试听最新候选', 'Review latest candidate')}</Button> : null}
      </div> : null}
    </div>
    <div className={`om-studio ${chatOpen ? '' : 'om-chat-collapsed'}`}><div className="om-score-area">
      <div className={`om-score-bar ${candidates.length || selectedPreview ? 'om-score-tabs' : ''}`}>
        {displayedMusicRunId ? <Button ref={sourceButton} size="sm" tone="ghost" aria-haspopup="dialog" onClick={() => openMusicDialog('toolbar', displayedMusicRunId)}><Headphones size={15} aria-hidden="true" />{recordingMode === 'recording' ? t('来源歌曲', 'Source song') : t('试听原唱', 'Listen to original')}</Button> : null}
        {candidates.length || selectedPreview ? <div className="om-score-versions" role="group" aria-label={t('曲谱版本', 'Score versions')}>
          <Button tone="ghost" size="sm" disabled={busy} aria-pressed={!selectedPreview} onClick={returnToCurrentScore}><FileMusic size={14} aria-hidden="true" />{t('当前曲谱', 'Current score')}</Button>
          {candidates.map((revision, index) => <Button tone="ghost" size="sm" key={revision.id} aria-pressed={candidate?.id === revision.id} onClick={() => showRevision(revision)}><Sparkles size={13} aria-hidden="true" />{t('候选', 'Candidate')} {index + 1}</Button>)}
          {selectedPreview && !candidate ? <span className="om-score-version-label" aria-current="true"><History size={14} aria-hidden="true" />{t('历史版本', 'Historical revision')}</span> : null}
        </div> : <div className="om-score-versions"><span className="om-score-version-label"><FileMusic size={14} aria-hidden="true" />{recordingMode === 'recording' ? t('歌词', 'Lyrics') : t('当前曲谱', 'Current score')}</span></div>}
        {contextSelection && !selectedPreview && recordingMode === 'score' ? <div className="om-context-toolbar" role="group" aria-label={t('所选曲谱片段', 'Selected score passage')}>
          <span className="om-context-range" aria-live="polite">
            <span title={selectionPart?.name}>{selectionPart?.name ?? t('当前音轨', 'Current track')}</span>
            <span aria-hidden="true">{' · '}</span>
            <span>{measureRangeLabel(contextSelection.startMeasure + 1, contextSelection.endMeasure + 1, t)}</span>
          </span>
          <Button size="sm" className="om-context-action" aria-label={t('循环试听', 'Loop selection')} title={t('循环试听', 'Loop selection')} disabled={busy || startingSelectionLoop} aria-busy={startingSelectionLoop} onClick={() => void loopSelectedContext()}>
            {startingSelectionLoop ? <LoaderCircle className="om-spin" size={14} aria-hidden="true" /> : <Repeat size={14} aria-hidden="true" />}
            <span>{t('循环试听', 'Loop selection')}</span>
          </Button>
          <Button tone={currentPassage ? 'secondary' : 'primary'} size="sm" className="om-context-add"
            aria-label={currentPassage ? t('已添加，查看草稿', 'Attached, go to draft') : kind === 'compose' ? t('添加并改谱', 'Add for editing') : t('添加到对话', 'Add to conversation')}
            title={currentPassage ? t('已添加，查看草稿', 'Attached, go to draft') : kind === 'compose' ? t('添加片段并切换到改谱', 'Add passage and switch to Edit score') : t('添加到对话', 'Add to conversation')}
            disabled={busy} onClick={addSelectedContext}>
            {currentPassage ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
            <span>{currentPassage ? t('已添加', 'Attached') : kind === 'compose' ? t('添加并改谱', 'Add for editing') : t('添加到对话', 'Add to conversation')}</span>
          </Button>
          <Button tone="ghost" size="icon" aria-label={t('清除谱面选择', 'Clear score selection')} title={t('清除谱面选择', 'Clear score selection')} onClick={() => player.current?.selectContext(undefined)}><X size={14} /></Button>
        </div> : null}
      </div>
      {candidate ? <div className="om-candidate-banner">
        <div className="om-score-preview-copy">
          <strong>{t('先听听这个版本', 'Listen before applying')}</strong>
          {candidate.summary ? <p>{localizeRevision(candidate.summary, t)}</p> : null}
          <p className="om-score-overview">{scoreOverview(candidate, t)}{base ? ` · ${baseLabel}: ${scoreOverview(base, t)}` : ''}</p>
        </div>
        <div className="om-candidate-actions">
          <div className="om-segment" role="group" aria-label={t('试听版本', 'Preview version')} aria-busy={busy || undefined}>
            <button type="button" aria-disabled={busy || undefined} aria-pressed={previewMode === 'candidate'} onClick={() => switchCandidatePreview('candidate')}>{t('候选', 'Candidate')}</button>
            <button type="button" disabled={!base} aria-disabled={busy || undefined} aria-pressed={previewMode === 'original'} onClick={() => switchCandidatePreview('original')}>{baseLabel}</button>
          </div>
          <Button size="sm" tone="primary" disabled={busy || !!activeRun} onClick={() => { setDiscardId(undefined); void apply(candidate, 'revisions.adopt'); }}><Check size={15} aria-hidden="true" />{t('采用', 'Apply')}</Button>
          <Button size="sm" tone="ghost" disabled={busy} aria-expanded={discardId === candidate.id} onClick={() => { setApplyConfirmation(undefined); setDiscardId(discardId === candidate.id ? undefined : candidate.id); }}>{t('放弃', 'Discard')}</Button>
        </div>
        <CandidateChanges candidate={candidate} selected={previewPassage} disabled={busy} onPlay={playCandidatePassage} t={t} />
        {staleCandidate ? <p className="om-candidate-warning">{t('当前曲谱在此候选的基础版本之后已有变化。采用会切换到整个候选版本，当前版本可从历史找回。', 'The current score has changed since this candidate was created. Applying switches to the whole candidate; the current revision remains in history.')}</p> : null}
        {applyConfirmation?.revisionId === candidate.id ? <div className="om-candidate-confirm om-apply-confirm" role="group" aria-label={t('确认替换当前曲谱', 'Confirm replacing the current score')}>
          <span>{t('采用候选的完整曲谱？当前版本将保留在历史中。', 'Apply the complete candidate score? The current revision stays in history.')}</span>
          <Button size="sm" disabled={busy} tone="ghost" onClick={() => setApplyConfirmation(undefined)}>{t('继续比较', 'Keep comparing')}</Button>
          <Button size="sm" disabled={busy || !!activeRun} tone="primary" onClick={() => void apply(candidate, 'revisions.adopt', { currentId: applyConfirmation.currentId })}>{t('确认采用候选', 'Confirm applying candidate')}</Button>
        </div> : null}
        {discardId === candidate.id ? <div className="om-candidate-confirm om-discard-confirm" role="group" aria-label={t('确认放弃候选', 'Confirm candidate discard')}>
          <span>{candidate.source === 'song' ? t('原始歌曲与 ABC 仍可在歌曲版本中打开。', 'The recording and ABC remain available in Song versions.') : t('放弃后仍可从对话预览。', 'It will remain available from the conversation.')}</span>
          <Button size="sm" tone="ghost" disabled={busy} onClick={() => setDiscardId(undefined)}>{t('保留候选', 'Keep candidate')}</Button>
          <Button size="sm" tone="danger" disabled={busy} onClick={() => void perform(async () => {
            await window.openMusic.invoke('revisions.discard', { projectId, revisionId: candidate.id });
            preview.current?.pause();
            setPreviewId(undefined);
            setDiscardId(undefined);
            setDetail(previous => ({ ...previous, revisionSummaries: (previous.revisionSummaries ?? previous.revisions).map(item => item.id === candidate.id ? { ...item, status: 'discarded' as const } : item) }));
            await refresh();
            setNotice({ text: ['已放弃候选，当前曲谱保持不变。', 'Candidate discarded. Your current score is unchanged.'] });
          })}>{t('确认放弃', 'Confirm discard')}</Button>
        </div> : null}
      </div> : null}
      {selectedPreview && !candidate ? <div className="om-history-preview-banner">
        <div className="om-score-preview-copy">
          <strong>{t('历史版本 · 只读', 'Historical revision · Read only')}</strong>
          <p>{localizeRevision(selectedPreview.summary, t)} · {new Date(selectedPreview.createdAt).toLocaleString(settings.language)}</p>
        </div>
        <div className="om-history-actions">
          {selectedPreview.status === 'accepted' && selectedPreview.id !== currentId ? <Button size="sm" disabled={busy || !!activeRun} onClick={() => void apply(selectedPreview, 'revisions.restore')}><RotateCcw size={14} aria-hidden="true" />{t('恢复此版本', 'Restore this revision')}</Button> : null}
          <Button size="sm" tone="ghost" onClick={() => { preview.current?.pause(); setPreviewId(undefined); }}>{t('返回当前曲谱', 'Back to current score')}</Button>
        </div>
      </div> : null}
      <div className="om-player-slot" data-duplicate-score-title={duplicateScoreTitle(snapshot)} hidden={!!selectedPreview} inert={busy}>
        {initialSnapshot ? <PlayerPane key={playerEpoch} ref={player} initial={initialSnapshot} onContextSelection={setContextSelection} language={settings.language} theme={theme} recording={recording} recordingView={selectedPreview ? undefined : recordingView} onSnapshot={next => { if (playerEpoch === playerEpochRef.current && !replacingDocument.current) setSnapshot(next); }} onImport={onImport} onExport={() => setDialog('export')} onPlaybackStart={onScorePlaybackStart} /> : <div className="om-score-state">
          <span className="om-score-state-icon"><FileMusic size={23} aria-hidden="true" /></span>
          <div><h2>{t('让第一段旋律开始', 'Start with a melody')}</h2><p>{t('向助手描述想法，或导入自己的曲谱。', 'Describe your idea to the assistant, or import a score.')}</p></div>
          <div className="om-score-state-actions">
            <Button tone="primary" onClick={focusComposer}>{t('描述音乐想法', 'Describe your music')}</Button>
            <Button onClick={onImport}>{t('导入曲谱', 'Import score')}</Button>
          </div>
        </div>}
      </div>
      {previewRevision ? <div className="om-player-slot om-preview-slot" data-duplicate-score-title={duplicateScoreTitle(previewRevision)} inert={busy}><PlayerPane key={`${selectedPreview?.id}:${previewEpoch}`} ref={preview} preview initial={previewRevision} initialContext={previewSelection} language={settings.language} theme={theme} recording={recording} recordingView={recordingView} onPlaybackStart={onScorePlaybackStart} /></div> : null}
    </div>
    <aside id="openmusic-chat" className="om-chat" aria-labelledby="openmusic-chat-title" hidden={!chatOpen}>
      <header className="om-chat-heading">
        <h2 id="openmusic-chat-title"><Sparkles size={16} aria-hidden="true" />{t('创作助手', 'Music assistant')}</h2>
        <div className="om-chat-heading-actions">
          <SkillPicker t={t} hasScore={!!currentId} disabled={busy} triggerRef={skillButton} onSelect={selectSkill} />
          <Button tone="ghost" size="icon" aria-label={t('收起助手', 'Hide assistant')} title={t('收起助手', 'Hide assistant')} onClick={() => { setChatOpen(false); chatToggle.current?.focus(); }}><X size={15} /></Button>
        </div>
      </header>
      {detail.project.constraints ? <details className="om-workspace-brief">
        <summary><ChevronRight size={13} aria-hidden="true" />{t('创作说明', 'Creative brief')}</summary>
        <p>{detail.project.constraints}</p>
      </details> : null}
      <div className="om-chat-scroll" role="region" aria-label={t('对话记录', 'Conversation history')} tabIndex={0} ref={chatScroll} onScroll={event => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        if (scrollHeight - scrollTop - clientHeight < 72) followMessages.current = true;
        else if (scrollTop < previousScrollTop.current) followMessages.current = false;
        previousScrollTop.current = scrollTop;
        if (followMessages.current) setUnreadMessages(false);
      }}>
        <div className="om-chat-content" ref={chatContent}>
          {detail.pages?.messages?.nextCursor ? <Button className="om-chat-page" tone="ghost" size="sm" disabled={loadingPages.includes('messages')} onClick={() => { followMessages.current = false; void loadPage('messages'); }}>{t('载入更早对话', 'Load earlier messages')}</Button> : null}
          {!detail.messages.length ? <div className="om-chat-welcome">
            <h3>{t('接下来，想听到什么？', 'What would you like to hear?')}</h3>
            <Button tone="ghost" onClick={() => insertExample({ kind: 'compose', context: [], execution: withoutLegacyScope(draftRef.current.execution), prompt: t('用所选乐器写一段 30 秒的温暖小品，用简洁主题、轻柔律动和自然过渡，适合夜晚。', 'Write a warm 30-second piece for the selected instruments, with a simple theme, gentle groove and natural transitions for a quiet evening.') })}>
              <span>{t('写一段温暖的小品', 'Write a warm piece')}</span><ChevronRight size={14} aria-hidden="true" />
            </Button>
            {initialSnapshot ? <Button tone="ghost" onClick={() => insertExample({ kind: 'edit', prompt: t('保留主旋律，让伴奏更轻一些。', 'Keep the melody and make the accompaniment lighter.') })}>
              <span>{t('让这份曲谱的伴奏更轻一些', 'Make the accompaniment lighter')}</span><ChevronRight size={14} aria-hidden="true" />
            </Button> : null}
          </div> : detail.messages.map(message => {
            const requestId = message.role === 'user' ? message.runId : undefined;
            return <article key={message.id} className={`om-message om-message-${message.role}`}>
              <span className="om-message-author">{message.role === 'user' ? t('你', 'You') : <><Sparkles size={13} aria-hidden="true" />OpenMusic</>}</span>
              <p>{message.role === 'assistant' && message.runId && runsById.get(message.runId)?.kind !== 'ask' ? localizeGenerationNotice(message.text, t) : message.text}</p>
              {message.context?.length ? <ContextAttachments items={message.context} t={t} onLocate={locateContext} /> : null}
              {requestId || (message.context?.length && snapshot && currentId) ? <div className="om-message-actions">
                {message.context?.length && snapshot && currentId ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => reusePassages(message.context!)}><Plus size={13} aria-hidden="true" />{t('沿用片段', 'Reuse passages')}</Button> : null}
                {requestId ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => reuseRunFromHistory(requestId, runsById.get(requestId), message)}><Pencil size={13} aria-hidden="true" />{t('编辑这条要求', 'Edit request')}</Button> : null}
              </div> : null}
              {message.revisionId ? <Button size="sm" onClick={() => showRevision({ id: message.revisionId! })}><FileMusic size={15} />{revisionSummaries.find(revision => revision.id === message.revisionId)?.status === 'candidate' ? t('查看候选曲谱', 'Review candidate') : t('查看当时版本', 'View this revision')}</Button> : null}
            </article>;
          })}
          {detail.pages?.runs?.nextCursor ? <Button className="om-chat-page" tone="ghost" size="sm" disabled={loadingPages.includes('runs')} onClick={() => void loadPage('runs')}>{t('载入更早任务', 'Load earlier runs')}</Button> : null}
          {latestRun ? <RunCard run={latestRun} busy={busy} t={t} onReuse={() => reuseRunFromHistory(latestRun.id, latestRun)}
            onCancel={() => void perform(async () => {
              const stopped = await window.openMusic.invoke('runs.cancel', { projectId, runId: latestRun.id });
              await refresh();
              setNotice({ text: stopped.stage === 'cancelling'
                ? ['已请求停止，正在等待当前步骤结束。', 'Stop requested. Waiting for the current step to finish.']
                : ['任务已停止，当前作品已保留。', 'Generation stopped. Your current score is kept.'] });
            })}
            onResume={() => void perform(async () => {
              await window.openMusic.invoke('runs.resume', { projectId, runId: latestRun.id });
              await refresh();
              setNotice({ text: ['已继续任务，将从保存的步骤接续。', 'Resumed from the saved steps.'] });
            })}
          /> : null}
          {detail.runs.some(run => run.id !== latestRun?.id) ? <details className="om-run-history">
            <summary>{t('更早的创作任务', 'Earlier creation tasks')}</summary>
            {detail.runs.filter(run => run.id !== latestRun?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(run => <RunCard key={run.id} run={run} busy={busy || !!activeRun} t={t} onCancel={() => {}} onReuse={() => reuseRunFromHistory(run.id, run)} onResume={() => void perform(async () => {
              await window.openMusic.invoke('runs.resume', { projectId, runId: run.id });
              await refresh();
            })} />)}
          </details> : null}
          {detail.pages?.candidates?.nextCursor ? <Button className="om-chat-page" tone="ghost" size="sm" disabled={loadingPages.includes('candidates')} onClick={() => void loadPage('candidates')}>{t('查看更多候选', 'Load more candidates')}</Button> : null}
          {candidates.length ? <div className="om-candidate-list">{candidates.map(revision => <Button key={revision.id} tone="ghost" onClick={() => showRevision(revision)}>
            <FileMusic size={17} aria-hidden="true" />
            <span>{t('新版本等待试听', 'A new version is ready')}{revision.summary ? <small>{localizeRevision(revision.summary, t)}</small> : null}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </Button>)}</div> : null}
        </div>
      </div>
      {unreadMessages ? <Button className="om-new-messages" tone="secondary" size="sm" onClick={() => {
        followMessages.current = true;
        setUnreadMessages(false);
        scrollToLatest();
        chatScroll.current?.focus({ preventScroll: true });
      }}><ArrowDown size={14} aria-hidden="true" />{t('查看最新消息', 'Latest messages')}</Button> : null}
      <form className="om-composer" onSubmit={event => { event.preventDefault(); void run(); }}>
        <div className="om-composer-body">
          {selectedPreview && kind !== 'compose' ? <div className="om-context-preview" role="status">
            <span>{kind === 'ask' ? t('讨论基于当前曲谱。', 'Discussion uses the current score.') : t('修改基于当前曲谱。', 'Edits use the current score.')}</span>
            <Button tone="ghost" size="sm" onClick={() => { returnToCurrentScore(); focusComposer(); }}>{t('回到当前曲谱', 'Return to current score')}</Button>
          </div> : null}
          {attachedContext.length ? <ContextAttachments items={attachedContext} staleIds={staleContext.map(item => item.id)}
            refreshableIds={refreshedContext.map(item => item.id)} t={t} onLocate={locateContext} onRemove={removePassage}
            onRefresh={refreshPassage} onReselect={id => setPassagePicker({ replacingId: id, selection: contextSelection })} /> : null}
          <Textarea variant="inline" ref={composerInput} aria-describedby="composer-budget composer-shortcut" aria-invalid={promptTooLong || undefined} value={prompt} maxLength={16000} onChange={event => changeDraft({ prompt: event.target.value })} rows={3} aria-label={t('描述音乐想法', 'Describe your music')} placeholder={kind === 'ask' ? t('想了解曲谱的哪个地方？', 'What would you like to know about the score?') : kind === 'edit' ? t('想修改什么？', 'What would you like to change?') : t('描述你想听到的音乐…', 'Describe the music you want to hear…')} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); if (!activeRun) void run(); } }} />
          <div className="om-composer-context">
            <span className={draftSaving === 'error' ? 'om-error' : 'om-sr-only'} role="status">{draftSaving === 'saving' ? t('草稿保存中…', 'Saving draft…') : draftSaving === 'error' ? t('草稿尚未保存，请重试保存', 'Draft not saved. Retry saving.') : t('草稿已保存在本机', 'Draft saved locally')}</span>
          </div>
          <div className={promptLength >= 7200 ? 'om-composer-feedback' : 'om-sr-only'}><span id="composer-budget" className={promptTooLong ? 'om-error' : ''}>{promptLength.toLocaleString(settings.language)} / 8,000{promptTooLong ? t(' · 请精简后发送，草稿已保留', ' · Shorten before sending; your draft is kept') : ''}</span></div>
          <span id="composer-shortcut" className="om-sr-only">{t('⌘ / Ctrl + Enter 发送', '⌘ / Ctrl + Enter to send')}</span>
          {replacedDraft ? <div className="om-draft-replaced" role="status"><span>{t('已保留上一份草稿', 'Previous draft kept')}</span><Button tone="ghost" onClick={() => { changeDraft(replacedDraft); setReplacedDraft(undefined); composerInput.current?.focus(); }}>{t('撤销替换', 'Undo replacement')}</Button></div> : null}
          {ensembleError ? <p className="om-error om-composer-validation" role="alert">{ensembleError}</p> : null}
          {scopeError ? <div className="om-composer-validation">
            <p id="generation-error" className="om-error" role="alert">{scopeError}</p>
          </div> : null}
          {modelConfigurationError ? <p className="om-error om-composer-validation" role="alert">{modelConfigurationError}<Button tone="ghost" onClick={onSettings}>{t('管理模型', 'Manage models')}</Button></p> : null}
          {parameterError || profileError ? <p id={scopeError ? undefined : 'generation-error'} className="om-error om-composer-validation" role="alert">{parameterError || profileError}<Button tone="ghost" onClick={() => setDialog('generation')}>{t('调整设置', 'Adjust settings')}</Button></p> : null}
          <GenerationPreferences visible={kind === 'compose'} styleId={styleId} instruments={instruments} disabled={busy || !!activeRun} onStyle={value => changeExecution({ styleId: value })} onInstruments={value => changeExecution({ instruments: value })} t={t} />
        </div>
        <footer>
          {kind !== 'compose' ? <div className="om-composer-scope">
            <span className="om-context-help" aria-live="polite">{attachedContext.length
              ? kind === 'ask'
                ? t(`讨论范围 · ${attachedContext.length} 个片段`, `Discuss scope · ${attachedContext.length} ${attachedContext.length === 1 ? 'passage' : 'passages'}`)
                : t(`修改范围 · ${attachedContext.length} 个片段`, `Edit scope · ${attachedContext.length} ${attachedContext.length === 1 ? 'passage' : 'passages'}`)
              : needsEditScope || missingLegacyScope ? t('待选范围', 'Choose a scope')
                : kind === 'ask' ? t('讨论范围 · 整份曲谱', 'Discuss scope · Whole score') : t('修改范围 · 整份曲谱', 'Edit scope · Whole score')}</span>
            <Button tone="ghost" size="sm" disabled={!snapshot || !currentId || busy || attachedContext.length >= 8}
              title={attachedContext.length >= 8 ? t('最多添加 8 个片段', 'Up to 8 passages') : undefined}
              aria-haspopup="dialog" onClick={() => setPassagePicker({ selection: contextSelection })}><Plus size={13} aria-hidden="true" />{t('添加片段', 'Add passage')}</Button>
            {needsEditScope ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => {
              changeDraft({ execution: { ...withoutLegacyScope(draftRef.current.execution)!, editScope: 'whole' } });
              focusComposer();
            }}>{t('修改整份曲谱', 'Edit whole score')}</Button> : null}
          </div> : null}
          <div className="om-composer-controls" role="group" aria-label={t('创作工具栏', 'Creation toolbar')}>
            <SelectField aria-label={t('创作方式', 'Creation mode')} value={kind} onValueChange={value => changeKind(value as ComposerDraft['kind'])} options={[{ value: 'ask', label: t('讨论音乐', 'Discuss music') }, { value: 'edit', label: t('修改曲谱', 'Edit score') }, { value: 'compose', label: t('创作新曲', 'Compose') }]} />
            <Button tone="ghost" size="icon" className="om-composer-settings" aria-label={t('创作设置', 'Creation settings')} title={t('创作设置 · 模型与参数', 'Creation settings · model and options')} aria-haspopup="dialog" onClick={() => setDialog('generation')}><SlidersHorizontal size={15} /></Button>
          </div>
          {!profiles.length ? <Button size="sm" onClick={onSettings}>{t('连接模型', 'Connect model')}</Button> : <Button className="om-composer-send" type="submit" tone="primary" size="icon" aria-label={t('发送', 'Send')} aria-keyshortcuts="Meta+Enter Control+Enter" title={activeRun ? t('当前任务完成或停止后可发送', 'Send after the current run finishes or stops') : t('发送 · ⌘ / Ctrl + Enter', 'Send · ⌘ / Ctrl + Enter')} disabled={!prompt.trim() || promptTooLong || !!parameterError || !!scopeError || !!profileError || !!ensembleError || !!modelConfigurationError || previewBlocksSend || busy || !!activeRun}><ArrowUp size={18} aria-hidden="true" /></Button>}
        </footer>
      </form>
    </aside></div>
    {passagePicker && snapshot ? <PassagePicker score={snapshot} initial={passagePicker.selection} replacing={!!passagePicker.replacingId} t={t}
      onClose={() => setPassagePicker(undefined)} onSelect={savePassage} onSavedFocus={focusComposer} /> : null}
    {dialog === 'music' ? <MusicDialog key={sourceRunId ?? 'songs'} ref={musicDialog} draft={musicDraft} projectId={projectId} sourceRunId={sourceRunId} previews={musicPreviews} language={settings.language} t={t}
      onOpenScore={revision => {
        setDialog(null);
        if (revision.id === currentIdRef.current) returnToCurrentScore();
        else showRevision(revision);
      }}
      onClose={() => setDialog(null)} onCloseAutoFocus={event => {
        const trigger = sourceRunId ? sourceButton.current : musicEntry.current === 'skills' ? skillButton.current : musicButton.current;
        if (!trigger?.isConnected) return;
        event.preventDefault();
        trigger.focus();
      }} onSettings={() => { setDialog(null); onMusicSettings(() => { if (mounted.current) setDialog('music'); }); }} onPlaybackStart={pauseScores} /> : null}
    {dialog === 'generation' ? <Dialog closeLabel={t('关闭', 'Close')} title={t('创作设置', 'Creation settings')} description={t('生成结果先作为候选保留，试听后再采用。', 'Results are saved as candidates. Listen before applying.')} onClose={() => setDialog(null)}>
      <div className="om-generation-options">
        <label className="om-generation-profile">{t('AI 配置', 'AI profile')}<SelectField aria-label={t('AI 配置', 'AI profile')} value={profileId} onValueChange={setProfileId} options={[{ value: '', label: t('选择模型', 'Choose model'), disabled: true }, ...(profileId && !selectedProfile ? [{ value: profileId, label: t('配置不可用，请重新选择', 'Profile unavailable; choose again'), disabled: true }] : []), ...profiles.map(profile => ({ value: profile.id, label: profile.name }))]} /></label>
        <Button tone="ghost" className="om-generation-manage" onClick={() => { setDialog(null); onSettings(); }}>{t('管理模型', 'Manage models')}</Button>
        <div className="om-form-grid"><label>{t('时长（秒）', 'Duration (s)')}<Input disabled={kind !== 'compose'} aria-invalid={kind === 'compose' && (!Number.isInteger(duration) || duration < 5 || duration > 600) || undefined} aria-describedby="generation-options-error" type="number" min={5} max={600} step={1} value={duration} onChange={event => setDuration(Number(event.target.value))} /></label><label>{t('演奏难度', 'Difficulty')}<SelectField aria-label={t('演奏难度', 'Difficulty')} value={difficulty} onValueChange={value => setDifficulty(value as typeof difficulty)} options={[{ value: 'beginner', label: t('入门', 'Beginner') }, { value: 'intermediate', label: t('中等', 'Intermediate') }, { value: 'advanced', label: t('进阶', 'Advanced') }]} /></label><label>{t('最多模型调用', 'Maximum calls')}<Input aria-invalid={!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 256 || undefined} aria-describedby="generation-options-error" type="number" min={1} max={256} step={1} value={maxCalls} onChange={event => setMaxCalls(Number(event.target.value))} /></label></div>
        {parameterError || scopeError || profileError || modelConfigurationError ? <p id="generation-options-error" className="om-error om-composer-validation" role="alert">{parameterError || scopeError || profileError || modelConfigurationError}</p> : null}
      </div>
      <footer className="om-form-actions"><Button tone="primary" onClick={() => setDialog(null)}>{t('完成', 'Done')}</Button></footer>
    </Dialog> : null}
    {dialog === 'history' ? <Dialog closeLabel={t('关闭', 'Close')} error={localizeDiagnostic(error, t)} title={t('版本历史', 'Version history')} description={t('先预览，再决定是否恢复。恢复会创建新版本，现有历史仍会保留。', 'Preview a revision before restoring. Restoring creates a new revision and preserves the history.')} onClose={() => setDialog(null)}>
      <div className="om-history-search"><Input aria-label={t('搜索版本历史', 'Search version history')} maxLength={200} placeholder={t('搜索摘要或来源', 'Search summary or source')} value={historyQuery} onChange={event => { setHistoryQuery(event.target.value); setHistoryVisible(WORKSPACE_PAGE_SIZE); }} />{historyQuery ? <Button tone="ghost" onClick={() => { setHistoryQuery(''); setHistoryVisible(WORKSPACE_PAGE_SIZE); }}>{t('清除', 'Clear')}</Button> : null}<span>{filteredHistory.length} / {accepted.length}</span></div>
      <SelectField aria-label={t('筛选版本来源', 'Filter revision source')} value={historySource} onValueChange={value => { setHistorySource(value); setHistoryVisible(WORKSPACE_PAGE_SIZE); }} options={[{ value: 'all', label: t('全部来源', 'All sources') }, { value: 'manual', label: t('手动编辑', 'Manual edits') }, { value: 'ai', label: t('AI 创作与改谱', 'AI compositions and edits') }, { value: 'song', label: revisionSource('song', t) }, { value: 'import', label: t('导入曲谱', 'Imported scores') }, { value: 'restore', label: t('历史恢复', 'Restored revisions') }]} />
      {!filteredHistory.length ? <p className="om-history-empty">{accepted.length ? t('当前筛选下没有历史版本。请调整关键词或来源。', 'No matching revisions for these filters. Adjust the search or source.') : t('还没有保存的版本。', 'No saved revisions yet.')}</p> : null}<div className="om-history">{filteredHistory.slice(0, detail.pages ? filteredHistory.length : historyVisible).map(revision => <article key={revision.id}>
        <span className="om-history-dot" />
        <div><strong>{revision.summary ? localizeRevision(revision.summary, t) : t('曲谱版本', 'Score revision')}</strong><small>{new Date(revision.createdAt).toLocaleString(settings.language)} · {revisionSource(revision.source, t)}</small></div>
        <span className="om-history-actions">
          <Button tone="ghost" disabled={busy} onClick={() => { showRevision(revision); setDialog(null); }}><Eye size={14} />{t('预览', 'Preview')}</Button>
          {revision.id === currentId ? <span className="om-badge">{t('当前', 'Current')}</span> : <Button disabled={busy || !!activeRun} onClick={() => void apply(revision, 'revisions.restore')}><RotateCcw size={14} />{t('恢复', 'Restore')}</Button>}
        </span>
      </article>)}</div>{detail.pages?.revisions?.nextCursor ? <Button disabled={loadingPages.includes('revisions')} onClick={() => void loadPage('revisions')}>{t('载入更早版本', 'Load earlier revisions')}</Button> : null}{!detail.pages && filteredHistory.length > historyVisible ? <Button className="om-list-more" onClick={() => setHistoryVisible(value => value + WORKSPACE_PAGE_SIZE)}>{t(`查看更多版本（剩余 ${filteredHistory.length - historyVisible}）`, `Show more revisions (${filteredHistory.length - historyVisible} remaining)`)}</Button> : null}
    </Dialog> : null}
    {dialog === 'export' ? <Dialog closeLabel={t('关闭', 'Close')} closeDisabled={busy} error={localizeDiagnostic(error, t)} title={t('导出曲谱', 'Export score')} description={t('WAV 按当前曲谱、音源和混音渲染器乐音频。采样署名文件会与 WAV 一起保存。', 'WAV renders instrumental audio from the current score, soundfonts and mix. Its sample credits are saved alongside the WAV.')} onClose={() => { if (!busy) setDialog(null); }}><div className="om-export-source"><strong>{t('导出版本', 'Exporting revision')}: {localizeRevision(detail.revisions.find(revision => revision.id === currentId)?.summary ?? '', t) || displayTitle}</strong><p>{selectedPreview ? t('导出使用当前保存的曲谱。若要导出正在试听的版本，请先采用或恢复它。', 'Exports use the current saved score. To export the version you’re previewing, apply or restore it first.') : t('导出当前保存的曲谱。', 'Export the current saved score.')}</p></div><div className="om-export-grid" aria-busy={!!exportingFormat}>{([['json', 'JSON', t('可再次编辑的曲谱源文件', 'Editable score source')], ['gp', 'Guitar Pro', t('与其他曲谱软件协作', 'Use in other score editors')], ['mid', 'MIDI', t('带入你的音乐工作站', 'Bring into your DAW')], ['wav', 'WAV', t('离线渲染的器乐音频', 'Offline instrumental audio')]] as const).map(([format, title, description]) => <button key={format} disabled={busy} onClick={() => void exportRevision(format)}><Download size={20} /><strong>{title}{exportingFormat === format ? t(' · 正在导出…', ' · Exporting…') : ''}</strong><span>{description}</span></button>)}</div>{busy ? <p className="om-help" role="status">{exportingFormat ? t(`正在生成 ${exportingFormat.toUpperCase()} 并准备保存…`, `Preparing your ${exportingFormat.toUpperCase()} export…`) : t('正在另存为…', 'Saving your export…')}</p> : null}{localizedNotice ? <p className="om-export-notice" role="status">{localizedNotice}</p> : null}{detail.artifacts.length ? <div className="om-artifacts"><h3>{t('已有导出', 'Previous exports')}</h3><div className="om-artifact-filters"><Input aria-label={t('搜索导出文件', 'Search exports')} maxLength={200} placeholder={t('搜索文件名', 'Search filename')} value={artifactQuery} onChange={event => { setArtifactQuery(event.target.value); setArtifactsVisible(WORKSPACE_PAGE_SIZE); }} /><SelectField aria-label={t('筛选导出格式', 'Filter export format')} value={artifactFormat} onValueChange={value => { setArtifactFormat(value); setArtifactsVisible(WORKSPACE_PAGE_SIZE); }} options={[{ value: 'all', label: t('全部格式', 'All formats') }, ...(['json', 'gp', 'mid', 'wav'] as const).map(format => ({ value: format, label: format.toUpperCase() }))]} /></div>{!filteredArtifacts.length ? <div className="om-history-empty"><p>{t('没有匹配的导出文件。', 'No matching exports.')}</p><Button tone="ghost" onClick={() => { setArtifactQuery(''); setArtifactFormat('all'); setArtifactsVisible(WORKSPACE_PAGE_SIZE); }}>{t('清除导出筛选', 'Clear export filters')}</Button></div> : null}{filteredArtifacts.slice(0, detail.pages ? filteredArtifacts.length : artifactsVisible).map(artifact => <div key={artifact.id} className="om-artifact-item"><button disabled={busy} onClick={() => void savePreviousExport(artifact)}><FileMusic size={15} /><span>{artifact.name}</span><Download size={14} /></button><small>{new Date(artifact.createdAt).toLocaleString(settings.language)} · {artifact.revisionId === currentId ? t('当前版本', 'Current revision') : t('历史版本', 'Earlier revision')} · {artifact.format.toUpperCase()}</small>{artifact.warnings?.length ? <ul className="om-artifact-warnings">{artifact.warnings.map((warning, index) => <li key={index}>{localizeDiagnostic(warning, t)}</li>)}</ul> : null}</div>)}{detail.pages?.artifacts?.nextCursor ? <Button disabled={loadingPages.includes('artifacts')} onClick={() => void loadPage('artifacts')}>{t('载入更多导出', 'Load more exports')}</Button> : null}{!detail.pages && filteredArtifacts.length > artifactsVisible ? <Button className="om-list-more" onClick={() => setArtifactsVisible(value => value + WORKSPACE_PAGE_SIZE)}>{t(`查看更多导出（剩余 ${filteredArtifacts.length - artifactsVisible}）`, `Show more exports (${filteredArtifacts.length - artifactsVisible} remaining)`)}</Button> : null}</div> : null}</Dialog> : null}
    {dialog === 'project' ? <Dialog closeLabel={t('关闭', 'Close')} closeDisabled={busy} error={localizeDiagnostic(error, t)} title={t('项目设置', 'Project settings')} onClose={() => { if (!busy) setDialog(null); }}><form onSubmit={event => { event.preventDefault(); void perform(async () => { if (!projectTitle.trim() || projectTitle.trim().length > 160) throw new Error(t('项目名称需要 1–160 个字符。', 'Use a project name of 1–160 characters.')); if (constraints.length > 16000) throw new Error(t('创作说明最多 16,000 个字符。', 'Use at most 16,000 characters for the creative brief.')); await window.openMusic.invoke('projects.update', { projectId, constraints, ...(projectTitle.trim() !== displayTitle ? { title: projectTitle.trim() } : {}) }); await refresh(); setDialog(null); }); }}><label className="om-field">{t('项目名称', 'Project name')}<Input required maxLength={160} disabled={busy} value={projectTitle} onChange={event => setProjectTitle(event.target.value)} /></label><label className="om-field">{t('创作说明', 'Creative brief')}<Textarea rows={6} maxLength={16000} disabled={busy} value={constraints} onChange={event => setConstraints(event.target.value)} placeholder={t('例如：标准吉他调弦、保持原调、适合初学者。', 'For example: standard guitar tuning, retain the key, beginner friendly.')} /></label><code className="om-directory">{detail.project.directory}</code><div className="om-form-actions"><Button tone="ghost" disabled={busy} onClick={() => setDialog(null)}>{t('取消', 'Cancel')}</Button><Button type="submit" tone="primary" disabled={busy || !projectTitle.trim()}>{busy ? t('保存中…', 'Saving…') : t('保存', 'Save')}</Button></div></form></Dialog> : null}
  </section>;
});

function RunCard({ run, t, busy, onCancel, onResume, onReuse }: { run: Run; t: Translate; busy: boolean; onCancel(): void; onResume(): void; onReuse(): void }) {
  const running = run.status === 'running' || run.status === 'created';
  const labels: Record<Run['status'], string> = { created: t('等待开始', 'Queued'), running: t('正在创作', 'Creating'), completed: run.kind === 'ask' ? t('已回答', 'Answered') : t('创作完成', 'Completed'), cancelled: t('已停止', 'Stopped'), interrupted: t('任务中断', 'Interrupted'), failed: t('未能完成', 'Failed') };
  const modelLabels = { planner: t('规划', 'Planner'), composer: t('作曲', 'Composer'), reviewer: t('审阅', 'Reviewer') };
  return <div className="om-run-card"><div><span>{running ? <LoaderCircle className="om-spin" size={15} /> : <Clock3 size={15} />}{labels[run.status]}</span>{running ? <Button tone="ghost" aria-label={run.stage === 'cancelling' ? t('正在停止生成', 'Stopping generation') : t('停止生成', 'Stop generation')} disabled={busy || run.stage === 'cancelling'} onClick={onCancel}><Pause size={14} /></Button> : ['interrupted', 'cancelled', 'failed'].includes(run.status) ? <Button tone="ghost" disabled={busy} onClick={onResume}><RotateCcw size={14} />{t('继续', 'Resume')}</Button> : null}</div><p role="status">{run.kind === 'ask' && run.status === 'completed' ? t('已回答，曲谱保持不变。', 'Answered. The score is unchanged.') : runStage(run.stage, t)}</p><details className="om-run-request"><summary>{t('查看本次创作要求', 'View this request')} · {run.kind === 'compose' ? t('创作新曲', 'Compose') : run.kind === 'ask' ? t('讨论音乐', 'Discuss music') : t('修改曲谱', 'Edit score')}</summary><p>{run.prompt}</p>{run.composition ? <p className="om-run-composition">{musicStyleLabel(run.composition.styleId, t)} · {run.composition.durationSeconds}s<br />{run.composition.instruments.map(name => instrumentLabel(name, t)).join(' · ')}</p> : null}<Button tone="ghost" disabled={busy || running} onClick={onReuse}>{t('复用这条要求', 'Reuse this request')}</Button></details>{run.error ? <p className="om-error">{localizeDiagnostic(run.error, t)}</p> : null}<label className="om-run-budget">{t('模型调用额度', 'Model call budget')}<meter min={0} max={Math.max(1, run.maxCalls)} value={Math.min(run.usage.calls, run.maxCalls)} aria-label={t('已用模型调用额度', 'Used model call budget')} /></label><small>{run.usage.calls} / {run.maxCalls} {t('次调用', 'calls')} · {run.usage.inputTokens + run.usage.outputTokens} tokens</small>{run.modelSnapshot ? <details className="om-run-models"><summary>{t('本次使用的模型配置', 'Models used for this run')}</summary><dl>{requiredModelRoles(run.kind).map(role => { const model = run.modelSnapshot?.[role]; return model ? <div key={role}><dt>{modelLabels[role]}</dt><dd>{model.provider} · {model.model}<code>{model.baseURL || t('官方默认接口', 'Official default endpoint')} · {model.mode}</code></dd></div> : null; })}</dl></details> : null}</div>;
}

function latestMessageId(messages: ProjectDetail['messages']) { return messages[messages.length - 1]?.id; }

function mergeById<T extends { id: string }>(previous: T[], updates: T[]): T[] {
  const entries = new Map(previous.map(item => [item.id, item]));
  for (const item of updates) entries.set(item.id, item);
  return [...entries.values()];
}
function summaryOf(revision: ScoreRevision): ScoreRevisionSummary {
  const { song, identity: _identity, editorRevision: _revision, selection: _selection, ...summary } = revision;
  return { ...summary, overview: { tracks: song.parts.length, measures: song.parts.reduce((count, part) => Math.max(count, part.measures.length), 0) } };
}
function recordingChanged(payload: unknown) {
  return !!payload && typeof payload === 'object' && 'recordingChanged' in payload && payload.recordingChanged === true;
}

function isRun(value: unknown): value is Run {
  return !!value && typeof value === 'object' && 'id' in value && 'status' in value && 'usage' in value;
}

function cacheRevisions(revisions: ScoreRevision[], currentId?: string): ScoreRevision[] {
  const current = revisions.find(revision => revision.id === currentId);
  const recent = revisions.filter(revision => revision.id !== currentId).slice(-7);
  return [...(current ? [current] : []), ...recent];
}
function updatedRevisions(detail: ProjectDetail, updates: ScoreRevision[], currentId = detail.project.currentRevisionId): ScoreRevision[] {
  const touched = new Set(updates.map(revision => revision.id));
  const merged = [...detail.revisions.filter(revision => !touched.has(revision.id)), ...updates];
  return detail.pages ? cacheRevisions(merged, currentId) : merged;
}

function withoutLegacyScope(execution?: ComposerExecution): ComposerExecution | undefined {
  if (!execution) return undefined;
  const { scope: _scope, scopeEnabled: _scopeEnabled, editScope: _editScope, ...clean } = execution;
  return clean;
}

function ContextAttachments({ items, staleIds = [], refreshableIds = [], t, onLocate, onRemove, onRefresh, onReselect }: {
  items: ScoreContextAttachment[]; staleIds?: string[]; refreshableIds?: string[]; t: Translate;
  onLocate(context: ScoreContextAttachment): void; onRemove?(id: string): void;
  onRefresh?(id: string): void; onReselect?(id: string): void;
}) {
  return <ul className="om-context-attachments" aria-label={t('已附加的曲谱片段', 'Attached score passages')}>{items.map(context => {
    const range = measureRangeLabel(context.startMeasure, context.endMeasure, t);
    const label = `${context.label} · ${range}`;
    const stale = staleIds.includes(context.id);
    return <li className={`om-context-chip ${stale ? 'is-stale' : ''}`} key={context.id}>
      <div className="om-context-chip-row">
      <Button tone="ghost" className="om-context-locate" aria-label={stale ? t(`${label} · 需重选`, `${label} · select again`) : label} title={stale ? t(`${label} · 点击预览来源`, `${label} · Preview source`) : label} onClick={() => onLocate(context)}>
        <FileMusic size={13} aria-hidden="true" />
        <span>{context.label}</span>
        <span>{` · ${range}`}{stale ? t(' · 需重选', ' · select again') : ''}</span>
      </Button>
      {onRemove ? <Button tone="ghost" aria-label={t(`移除片段：${label}`, `Remove passage: ${label}`)} onClick={() => onRemove(context.id)}><X size={12} aria-hidden="true" /></Button> : null}
      </div>
      {stale ? <div className="om-context-chip-actions">
        {onRefresh && refreshableIds.includes(context.id) ? <Button tone="ghost" onClick={() => onRefresh(context.id)}>{t('更新到当前版', 'Update to current version')}</Button> : null}
        {onReselect ? <Button tone="ghost" aria-haspopup="dialog" onClick={() => onReselect(context.id)}>{t('重新选择片段', 'Reselect passage')}</Button> : null}
      </div> : null}
    </li>;
  })}</ul>;
}

import { localizeDiagnostic, localizeProjectTitle, localizeRevision, revisionMatchesQuery, revisionSource } from '../shared/localization';
import { instrumentsForTemplate, isMusicStyleId } from '@local-score/music-generation/presets';
import { handleComparisonKey } from '@openmusic/ui';
import { GenerationPreferences } from './GenerationPreferences';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUp, AudioLines, Check, ChevronRight, Crosshair, Download, Eye, FileJson, FileMusic, Guitar, Headphones, History, LoaderCircle, Music, PanelRightClose, PanelRightOpen, Pause, Piano, Plus, Repeat, RotateCcw, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type { AppSettings, ComposerDraft, Message, ProjectDetail, ProviderProfile, Run, ScoreRevisionSummary, ScoreSnapshot, ScoreContextAttachment } from '../shared/contracts';
import { MAX_CONTEXT_PASSAGES, MAX_PASSAGE_MEASURES } from '../shared/contracts';
import { PlayerPane, type PlayerHandle, type PracticeState } from './PlayerPane';
import { CandidateChanges } from './CandidateChanges';
import { PassagePicker } from './PassagePicker';
import { ComposerScope, ContextAttachments, DraftUndo } from './workspace/ComposerContext';
import { ConversationHistory } from './workspace/ConversationHistory';
import { useChatActions } from './workspace/useChatActions';
import { SkillPicker, type BuiltinSkillId } from './SkillPicker';
import { MusicDialog, type MusicDialogHandle, type MusicDraft } from './MusicDialog';
import { MusicPreviewSession, RecordingPlayback, type RecordingReference } from './recording-playback';
import { RecordingLyrics } from './RecordingLyrics';
import { currentRevision, errorMessage } from './state';
import { Button, Dialog, SelectField, type Translate } from './ui';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { generationValidation, scoreOverview, WORKSPACE_PAGE_SIZE } from './workspace-utils';
import { adoptedDynamicsSelection, captureScoreContext, resolveScoreContext, retargetScoreContext, sameScorePassage, sameScoreSelection, scoreContextLineage } from './score-context';
import { documentHash } from '@local-score/engine/document';
import type { ScoreContextSelection } from '@local-score/engine';
import { requiresApiKey } from '../shared/provider-presets';
import { requiredModelRoles } from '../shared/model-readiness';

import { useConversationScroll } from './workspace/useConversationScroll';
import { useProjectSync } from './workspace/useProjectSync';
import { useComposerDraft, withoutLegacyScope } from './workspace/useComposerDraft';
import { useRevisionPreview } from './workspace/useRevisionPreview';
import { useWorkspaceExport } from './workspace/useWorkspaceExport';
import { FirstScoreProgress, FirstScoreStage, type PendingComposition } from './workspace/FirstScoreStage';
import { MeasureNavigator } from './workspace/MeasureNavigator';
import { practiceTrackLabels } from './workspace/measure-navigation';
import { PassageNavigation } from './workspace/PassageNavigation';
import { PassageDynamics } from './workspace/PassageDynamics';
import { usePassagePlayback } from './workspace/usePassagePlayback';
import { BookmarkSelectionButton } from './workspace/ScoreBookmarks';
import { isBlankTemplate, isRun, mergeById, recordingChanged, summaryOf, updatedRevisions } from './workspace/workspace-data';

export interface WorkspaceHandle { flush(): Promise<void> }
interface Props {
  initial: ProjectDetail; initialPrompt?: string; profiles: ProviderProfile[]; settings: AppSettings; theme: 'light' | 'dark'; t: Translate;
  onImport(): void; onSettings(): void; onMusicSettings?(reopen: () => void): void; onProjectsChanged(): void; onChatOpenChange?(open: boolean): void;
}
export const Workspace = forwardRef<WorkspaceHandle, Props>(function Workspace({ initial, initialPrompt = '', profiles, settings, theme, t, onImport, onSettings, onMusicSettings = onSettings, onProjectsChanged, onChatOpenChange }, ref) {
  const [error, setError] = useState('');
  const {
    detail, setDetail, refresh, invalidateRefresh, settleCandidate, mounted, loadPage, loadingPages,
    historyQuery, setHistoryQuery, historySource, setHistorySource, historyVisible, setHistoryVisible,
    artifactQuery, setArtifactQuery, artifactFormat, setArtifactFormat, artifactsVisible, setArtifactsVisible,
  } = useProjectSync(initial, onProjectsChanged, setError);
  const [initialSnapshot, setInitialSnapshot] = useState(() => currentRevision(initial.revisions, initial.project.currentRevisionId));
  const [showTemplate, setShowTemplate] = useState(false);
  const [startingComposition, setStartingComposition] = useState<PendingComposition>();
  const [snapshot, setSnapshot] = useState<ScoreSnapshot | undefined>(initialSnapshot);
  const [currentId, setCurrentId] = useState(initial.project.currentRevisionId);
  const currentIdRef = useRef(currentId);
  const player = useRef<PlayerHandle>(null);
  const passageToolbar = useRef<HTMLDivElement>(null);
  const openDynamics = useRef<(() => boolean) | null>(null);
  const firstPreviewLoop = useRef<HTMLButtonElement>(null);
  const previewVersions = useRef<HTMLDivElement>(null);
  const focusAfterReview = useRef<'loop' | 'score' | undefined>(undefined);
  const [contextSelection, setContextSelection] = useState<ScoreContextSelection>();
  const [passageToReveal, setPassageToReveal] = useState<ScoreContextAttachment>();
  const [passagePicker, setPassagePicker] = useState<{ replacingId?: string; selection?: ScoreContextSelection; forEditing?: boolean }>();
  const [passageError, setPassageError] = useState('');
  const [pasteRejected, setPasteRejected] = useState(false);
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
  const [dialog, setDialog] = useState<'history' | 'export' | 'project' | 'generation' | 'music' | { practice?: PracticeState } | null>(null);
  const [notice, setNotice] = useState<{ text: [string, string]; warnings?: string[] }>();
  const localizedNotice = notice && [t(...notice.text), ...(notice.warnings ?? []).map(warning => localizeDiagnostic(warning, t))].join('\n');
  const [replacedDraft, setReplacedDraft] = useState<{ previous: ComposerDraft; scopeOnly: boolean }>();
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const chatToggle = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const {
    draft, draftRef, draftSaving, flushDraft, clearSubmitted, prompt, kind, execution,
    profileId, duration, difficulty, maxCalls, instruments, styleId, changeDraft, changeExecution, changePassages, passageUndo,
    setProfileId, setDuration, setDifficulty, setMaxCalls,
  } = useComposerDraft(initial, initialPrompt, initialSnapshot, profiles, setError);
  const submission = useRef<Promise<void> | undefined>(undefined);
  const operation = useRef<Promise<void> | undefined>(undefined);
  const displayTitle = localizeProjectTitle(detail.project, t);
  const [projectTitle, setProjectTitle] = useState(displayTitle);
  const [constraints, setConstraints] = useState(initial.project.constraints);
  const projectId = initial.project.id;
  const translate = useRef(t);
  translate.current = t;
  const pausePassages = useRef<() => void>(() => {});
  const pauseScores = useCallback(() => pausePassages.current(), []);
  const [musicPreviews] = useState(() => new MusicPreviewSession(projectId));
  const [recording] = useState(() => new RecordingPlayback(musicPreviews, pauseScores, () => {
    setError(translate.current('原曲无法播放，请重试或切换到曲谱试听。', 'Could not play the recording. Retry or switch to score preview.'));
  }));
  const recordingMode = useSyncExternalStore(
    useCallback(listener => recording.subscribe(listener), [recording]),
    useCallback(() => recording.getState().mode, [recording]),
  );
  const [linkedRecording, setLinkedRecording] = useState<{ runId: string; audio?: RecordingReference }>();
  const loadingEarlier = loadingPages.includes('messages');
  const { chatScroll, chatContent, unreadMessages, scrollToLatest, onScroll, loadEarlier } =
    useConversationScroll(chatOpen, detail.messages.at(-1)?.id, loadingEarlier);
  const insertExample = (change: Pick<ComposerDraft, 'prompt' | 'kind'> & Partial<Pick<ComposerDraft, 'execution' | 'context'>>) => {
    const previous = draftRef.current;
    changeDraft(change);
    if (previous.prompt || previous.context?.length || previous.execution?.scope || previous.execution?.editScope || change.execution) {
      setReplacedDraft({ previous, scopeOnly: false });
    } else setReplacedDraft(undefined);
    composerInput.current?.focus();
  };
  const undoReplacement = () => {
    if (!replacedDraft) return;
    const { previous: { prompt, kind, context, execution }, scopeOnly } = replacedDraft;
    // A mode change did not replace any text or model preferences.
    changeDraft(scopeOnly ? { kind, context, execution: {
      ...withoutLegacyScope(draftRef.current.execution)!,
      scope: execution?.scope, scopeEnabled: execution?.scopeEnabled, editScope: execution?.editScope,
    } } : { prompt, kind, context, execution });
    setReplacedDraft(undefined);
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
    const requestedDraft = draftRef.current;
    const original = await window.openMusic.invoke('runs.request', { projectId, runId });
    if (draftRef.current !== requestedDraft) {
      setNotice({ text: ['草稿已更新，已保留你的修改。可再次选择复用。', 'Draft updated. Your changes were kept. Select reuse again to replace them.'] });
      return;
    }
    if (!original) throw new Error(t('找不到这条任务的原始消息，无法确认它的曲谱范围。', 'The original message could not be found, so its score scope could not be restored.'));
    reuseRun(original.run, original.message);
  });
  useImperativeHandle(ref, () => ({ flush: async () => {
    await operation.current;

    await flushDraft();
    // Registration can atomically consume the submitted draft. Wait before
    // leaving, then persist any input made while that request was in flight.
    await submission.current;

    await flushDraft();
  } }), []);
  useEffect(() => {
    return () => {
      recording.setSource(undefined, undefined);
      if (musicOpened.current) void Promise.resolve().then(() => {
        if (!mounted.current) return window.openMusic.invoke('music.clearPreview', { projectId, leave: true });
      }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    onChatOpenChange?.(chatOpen);
    try { localStorage.setItem('openmusic.chat-collapsed', String(!chatOpen)); } catch { /* Optional layout preference. */ }
  }, [chatOpen, onChatOpenChange]);

  const perform = (action: () => Promise<void>, signal?: AbortSignal) => {
    if (busyRef.current) return operation.current ?? Promise.resolve();
    busyRef.current = true; setBusy(true); setError(''); setPassageError(''); setNotice(undefined);
    // Only read-only previews are interruptible. A late IPC reply must not
    // release a newer operation's lock or surface an obsolete error.
    const release = () => { busyRef.current = false; setBusy(false); operation.current = undefined; };
    signal?.addEventListener('abort', release, { once: true });
    const task = (async () => {
      try { await action(); }
      catch (cause) { if (!signal?.aborted) setError(errorMessage(cause)); }
      finally {
        if (!signal?.aborted) {
          signal?.removeEventListener('abort', release);
          release();
        }
      }
    })();
    operation.current = task;
    return task;
  };
  const {
    selectedPreview, loadingPreviewId, candidate, base, baseLabel, previewRevision, previewSelection, previewEpoch, previewMode, previewPassage,
    setPreviewId, applyConfirmation, setApplyConfirmation, discardId, setDiscardId,
    returnToCurrentScore, showRevision, adjustDynamics, switchCandidatePreview, playCandidatePassage, previewPlayback, previewTargets,
  } = useRevisionPreview({ detail, setDetail, player, preview, recording, busyRef, mounted, perform, setError, t });
  // Never guess which passage to play when a candidate has several changes.
  const loopIndex = previewPlayback.audition.startingId ?? previewPlayback.audition.playingId
    ?? previewPassage ?? (previewTargets.length === 1 ? 0 : undefined);
  const togglePreviewLoop = !busy && loopIndex !== undefined && previewTargets[loopIndex]?.selection
    ? () => playCandidatePassage(loopIndex) : undefined;
  const { exportingFormat, exportRevision, savePreviousExport } = useWorkspaceExport({
    projectId, currentIdRef, player, setDetail, setNotice, perform, refresh, t,
    resetFilters: () => { setArtifactQuery(''); setArtifactFormat('all'); setArtifactsVisible(WORKSPACE_PAGE_SIZE); },
  });
  const revisionSummaries = detail.revisionSummaries ?? detail.revisions;
  const candidates = useMemo(() => revisionSummaries.filter(revision => revision.status === 'candidate'), [revisionSummaries]);
  const current = currentRevision(detail.revisions, currentId);
  useLayoutEffect(() => {
    if (busy || !focusAfterReview.current) return;
    const target = focusAfterReview.current;
    focusAfterReview.current = undefined;
    // Do not pull focus back from a draft or another control used during the request.
    if (document.activeElement && document.activeElement !== document.body) return;
    if (target === 'loop' && firstPreviewLoop.current) firstPreviewLoop.current.focus({ preventScroll: true });
    else if (target === 'score' && !selectedPreview && player.current?.focusScore()) return;
    else passageToolbar.current?.querySelector<HTMLElement>('.om-passage-dynamics')?.focus({ preventScroll: true });
  });
  const displayedMusicRunId = (selectedPreview ? previewRevision : current)?.musicRunId;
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
  useLayoutEffect(() => {
    if (previewSelection) recording.select('score');
  }, [recording, previewSelection]);
  const recordingView = displayedRecording
    ? <RecordingLyrics key={displayedRecording.id} projectId={projectId} assetId={displayedRecording.id} recording={recording} t={t} />
    : <div className="om-score-state" role="status">{t('正在载入原曲…', 'Loading the recording…')}</div>;
  const { activeRun, latestRun } = useMemo(() => {
    const activeRun = detail.runs.find(run => run.status === 'running' || run.status === 'created');
    const latestRun = activeRun ?? detail.runs.reduce<Run | undefined>((latest, run) =>
      !latest || run.createdAt > latest.createdAt ? run : latest, undefined);
    return { activeRun, latestRun };
  }, [detail.runs]);
  const blankTemplate = isBlankTemplate(detail, current);
  const firstScore = blankTemplate && (!!startingComposition ||
    (activeRun ? activeRun.kind === 'compose' : !showTemplate && kind === 'compose'));
  const hasPlayerScore = !!initialSnapshot && !firstScore;
  const canLocate = hasPlayerScore && !selectedPreview && recordingMode === 'score' && snapshot?.song.parts.some(part => part.measures.length);
  const measureDialog = canLocate && dialog && typeof dialog === 'object' ? dialog : undefined;
  const passageBanner = !measureDialog && passageError;
  const bannerError = passageBanner || error;
  const openMeasureNavigator = useCallback(() => {
    if (busyRef.current || replacingDocument.current) return;
    setPassageError('');
    setDialog({ practice: player.current?.currentPractice() });
  }, []);
  const passageShortcut = (key: string) => {
    if (!passageToolbar.current || busyRef.current || dialog || passagePicker || loadingPreviewId) return false;
    if (selectionLoopPending.current && !(selectionLoopPending.current.fromSelection && key.toLowerCase() === 'l')) return false;
    if (key.toLowerCase() === 'd') return openDynamics.current?.() ?? false;
    const actions = passageToolbar.current.querySelectorAll<HTMLButtonElement>('button[aria-keyshortcuts]');
    const button = Array.from(actions).find(item => item.getAttribute('aria-keyshortcuts') === key.toUpperCase());
    // An unavailable bookmark action explains storage errors without saving.
    if (!button || button.disabled) return false;
    button.click();
    return true;
  };
  useEffect(() => {
    if (!canLocate || dialog || busy || loadingPreviewId) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'g' || event.ctrlKey === event.metaKey || event.shiftKey || event.altKey
        || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return;
      if (document.querySelector('main[aria-busy="true"], [role="dialog"], dialog[open], [role="menu"]:not([hidden]), [role="listbox"]:not([hidden])')) return;
      event.preventDefault();
      openMeasureNavigator();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [canLocate, dialog, busy, loadingPreviewId, openMeasureNavigator]);
  const compositionRun = latestRun?.kind === 'compose' ? latestRun : undefined;
  const accepted = useMemo(() => revisionSummaries.filter(revision => revision.status === 'accepted').sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [revisionSummaries]);
  const selectionPart = snapshot?.song.parts.find(part => part.partId === contextSelection?.partId);
  const trackLabels = useMemo(() => practiceTrackLabels(snapshot?.song.parts ?? [], t), [snapshot?.song.parts, t]);
  const contextHash = useMemo(() => snapshot ? documentHash(snapshot.song) : undefined, [snapshot]);
  const attachedContext = kind === 'compose' ? [] : draft.context ?? [];
  const canAddPassage = kind !== 'compose' && !!snapshot && !!currentId && !busy && attachedContext.length < MAX_CONTEXT_PASSAGES;
  const openPassagePicker = () => {
    if (canAddPassage && !busyRef.current && !dialog && !passagePicker) setPassagePicker({ selection: contextSelection });
  };
  const compatibleRevisions = useMemo(() => scoreContextLineage(currentId, revisionSummaries, detail.previousEdits),
    [currentId, revisionSummaries, detail.previousEdits]);
  const locatedContext = useMemo(() => draft.context?.map(context => ({ id: context.id, context, selection: resolveScoreContext(snapshot, currentId, context, contextHash) })) ?? [], [draft.context, snapshot, currentId, contextHash]);
  const chipLabels = useMemo(() => new Map(locatedContext.map(({ context, selection }) =>
    [context.id, selection ? trackLabels.get(selection.partId) ?? context.label : context.label])), [locatedContext, trackLabels]);
  const repeatedIds = useMemo(() => locatedContext.filter(({ selection }, index) => selection &&
    locatedContext.findIndex(other => sameScoreSelection(other.selection, selection)) !== index).map(item => item.id), [locatedContext]);
  const staleIds = useMemo(() => kind === 'compose' ? [] : locatedContext.filter(item => !item.selection)
    .map(item => item.context.id), [kind, locatedContext]);
  const currentPassage = !!contextSelection && kind !== 'compose' && locatedContext.some(({ selection }) => sameScoreSelection(selection, contextSelection));
  const rangeLimit = contextSelection && contextSelection.endMeasure - contextSelection.startMeasure >= MAX_PASSAGE_MEASURES
    ? t('每个片段最多选择 1,024 小节，请缩小范围后再添加。', 'Select up to 1,024 measures per passage.') : undefined;
  const attachmentLimit = currentPassage ? undefined : rangeLimit ?? (attachedContext.length >= MAX_CONTEXT_PASSAGES
    ? t('最多附加 8 个片段，请先移除不需要的片段。', 'You can attach up to 8 passages. Remove one before adding more.') : undefined);
  const refreshedContext = useMemo(() => snapshot && currentId && contextHash
    ? locatedContext.flatMap(({ context, selection }) => {
      if (selection) return [];
      const refreshed = retargetScoreContext(snapshot, currentId, context, contextHash, compatibleRevisions);
      return refreshed ? [refreshed] : [];
    }) : [], [locatedContext, snapshot, currentId, contextHash, compatibleRevisions]);
  const refreshableIds = useMemo(() => refreshedContext.map(item => item.id), [refreshedContext]);
  const duplicateIds = useMemo(() => [...repeatedIds, ...refreshedContext.filter(updated =>
    locatedContext.some(({ selection, context }) => selection && sameScorePassage(updated, context))).map(item => item.id)],
  [refreshedContext, locatedContext, repeatedIds]);
  const batchUpdates = useMemo(() => refreshedContext.filter(updated => !duplicateIds.includes(updated.id) &&
    !refreshedContext.some(other => other !== updated && sameScorePassage(updated, other))),
  [duplicateIds, refreshedContext]);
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
  const scopeError = kind !== 'compose' && repeatedIds.length
    ? t('请移除或调整重复片段再发送。', 'Remove or change duplicate passages before sending.')
    : staleIds.length
    ? t('请先处理失效片段再发送。', 'Resolve the unavailable passages before sending.')
    : missingLegacyScope
      ? t('已保存的范围已失效，请重新添加片段。', 'The saved range is unavailable. Attach a new passage.')
      : needsEditScope
        ? t('请添加片段，或明确选择修改整份曲谱。', 'Add a passage or choose to edit the whole score.')
        : '';
  const filteredHistory = useMemo(() => accepted.filter(revision => (historySource === 'all' || revision.source === historySource || (historySource === 'ai' && ['generation', 'ai-edit'].includes(revision.source))) && revisionMatchesQuery(revision.summary, revision.source, historyQuery)), [accepted, historySource, historyQuery]);
  // A filtered server page may be empty. Keep the controls mounted so the
  // reader can edit or clear the query without losing keyboard focus.
  const [hasExportHistory, setHasExportHistory] = useState(initial.artifacts.length > 0);
  useEffect(() => {
    if (detail.artifacts.length) setHasExportHistory(true);
  }, [detail.artifacts.length]);
  const filteredArtifacts = useMemo(() => detail.artifacts.filter(artifact => (artifactFormat === 'all' || artifact.format === artifactFormat) && `${artifact.name} ${artifact.format}`.toLocaleLowerCase().includes(artifactQuery.trim().toLocaleLowerCase())).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [detail.artifacts, artifactFormat, artifactQuery]);
  const staleCandidate = !!candidate && candidate.parentId !== currentId;
  const focusComposer = () => { setChatOpen(true); requestAnimationFrame(() => composerInput.current?.focus()); };
  const nextCandidate = useMemo(() => candidates.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0], [candidates]);
  const firstCandidate = firstScore && compositionRun?.status === 'completed'
    ? candidates.find(item => item.id === compositionRun.candidateRevisionId && item.source === 'generation' && item.parentId === currentId)
    : undefined;
  const firstScoreLoading = firstCandidate && (loadingPreviewId === firstCandidate.id || previewRevision?.id === firstCandidate.id)
    ? <FirstScoreProgress t={t} stage="completed" composition={compositionRun?.composition} /> : undefined;
  const reviewed = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    // Compact loads only have the summary. Use the normal read-only preview
    // path once, without playing audio or replacing the saved base.
    if (!firstCandidate || reviewed.current === firstCandidate.id || busy || busyRef.current || dialog || selectedPreview) return;
    reviewed.current = firstCandidate.id;
    showRevision(firstCandidate);
  }, [firstCandidate, busy, dialog, selectedPreview, showRevision]);

  const canAudition = kind !== 'compose' && !selectedPreview && !loadingPreviewId && hasPlayerScore;
  const { loop: loopSelectedContext, pause: pauseLoop, cancel: cancelLoop, pending: selectionLoopPending, starting, playing, setPlaying, audition } = usePassagePlayback({
    player, busy: busyRef, mounted, recording, passages: locatedContext, available: canAudition, t, onError: setPassageError,
    onSettled: practice => setDialog(open => open && typeof open === 'object' ? { practice } : open),
  });
  useLayoutEffect(() => {
    // Cancel the requests as well as the audio output when switching sources.
    pausePassages.current = () => { pauseLoop(); previewPlayback.pause(); };
  });
  const startingSelectionLoop = !!starting;
  const playingSelection = !!contextSelection && sameScoreSelection(playing, contextSelection);
  const loopLabel = starting?.fromSelection ? t('取消试听', 'Cancel audition')
    : playingSelection ? t('暂停试听', 'Pause loop') : t('循环试听', 'Loop selection');

  const selectedContext = () => {
    const captured = player.current?.snapshot() ?? snapshot;
    if (!captured || !currentId || !contextSelection) return;
    if (rangeLimit) { setError(rangeLimit); return; }
    const context = captureScoreContext(captured, currentId, contextSelection);
    if (!context) { setError(t('所选片段尚未就绪，请重新载入曲谱后再试。', 'The selected passage is not ready. Reload the score and try again.')); return; }
    return context;
  };

  const addSelectedContext = () => {
    if (busyRef.current) return;
    if (currentPassage) { focusComposer(); return; }
    if (attachmentLimit) { setPassageError(attachmentLimit); return; }
    setPassageError('');
    const context = selectedContext();
    if (context && attachPassages([context])) player.current?.selectContext(undefined);
  };

  const attachPassages = (passages: ScoreContextAttachment[], replacingId?: string, forEditing = false) => {
    const draft = draftRef.current;
    const existing = draft.kind === 'compose' ? [] : draft.context ?? [];
    const next = [...existing];
    if (replacingId) {
      const index = next.findIndex(item => item.id === replacingId);
      if (index < 0 || passages.length !== 1 || next.some((item, i) => i !== index && sameScorePassage(item, passages[0]!))) return false;
      next[index] = passages[0]!;
    } else {
      for (const item of passages) if (!next.some(other => sameScorePassage(item, other))) next.push(item);
    }
    if (next.length > MAX_CONTEXT_PASSAGES) {
      setError(t('最多附加 8 个片段，请先移除不需要的片段。', 'You can attach up to 8 passages. Remove one before adding more.'));
      focusComposer();
      return false;
    }
    setError('');
    const execution = { ...withoutLegacyScope(draft.execution)!, editScope: 'passages' as const };
    const nextKind = draft.kind === 'compose' || forEditing ? 'edit' : draft.kind;
    if (draft.kind !== nextKind && draft.prompt) {
      setReplacedDraft({ previous: draft, scopeOnly: true });
      changeDraft({ kind: nextKind, context: next, execution });
    } else if (replacingId) {
      changePassages(next, 'edit');
    } else if (next.length !== existing.length || draft.kind !== nextKind) {
      setReplacedDraft(current => current?.scopeOnly ? undefined : current);
      changeDraft({ context: next, execution, kind: nextKind });
    }
    // The picker returns focus on close. An extra frame callback here can
    // steal focus back after the user has moved on to another control.
    if (passagePicker) setChatOpen(true);
    else focusComposer();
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
    const current = draftRef.current.context;
    if (!current?.some(item => item.id === id)) return;
    changePassages(current.filter(item => item.id !== id), 'remove');
    composerInput.current?.focus();
  };

  const refreshPassages = (id?: string) => {
    if (busyRef.current || draftRef.current.context !== attachedContext) return;
    const updates = id ? refreshedContext.filter(item => item.id === id && !duplicateIds.includes(id)) : batchUpdates;
    if (!updates.length) return;
    setError('');
    changePassages(attachedContext.map(item => updates.find(update => update.id === item.id) ?? item), 'update');
    returnToCurrentScore();
    focusComposer();
  };

  const savePassage = (selection: ScoreContextSelection) => {
    if (busyRef.current) return false;
    const captured = player.current?.snapshot() ?? snapshot;
    const passage = captured && currentIdRef.current && captureScoreContext(captured, currentIdRef.current, selection);
    if (!passage || !resolveScoreContext(snapshot, currentId, passage, contextHash)) {
      setPassagePicker(undefined);
      setError(t('无法添加这个片段，请检查当前曲谱后重试。', 'This passage could not be attached. Check the current score and try again.'));
    } else if (attachPassages([{ ...passage, id: passagePicker?.replacingId ?? passage.id }], passagePicker?.replacingId, passagePicker?.forEditing)) {
      setPassagePicker(undefined);
      returnToCurrentScore();
      if (!passagePicker?.replacingId) player.current?.selectContext(undefined);
      return true;
    }
    return false;
  };

  // Wait for the current score to be visible again before measuring and
  // revealing a passage. The project may have opened on its recording.
  useLayoutEffect(() => {
    if (!passageToReveal || selectedPreview) return;
    setPassageToReveal(undefined);
    const selection = resolveScoreContext(snapshot, currentId, passageToReveal, contextHash);
    if (!selection) {
      setPassageError(t('请重新选择这个片段。', 'Select this passage again.'));
      return;
    }
    recording.select('score');
    if (!player.current || player.current.selectContext(selection) === false)
      setPassageError(t('曲谱尚未就绪，请稍后重试。', 'The score is not ready. Try again shortly.'));
    else setPassageError('');
  }, [passageToReveal, selectedPreview, snapshot, currentId, contextHash, recording, t]);
  const locateContext = (context: ScoreContextAttachment) => {
    if (!resolveScoreContext(snapshot, currentId, context, contextHash)) {
      showRevision({ id: context.revisionId }, context);
      return;
    }
    returnToCurrentScore();
    setPassageToReveal(context);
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

      const composition = submitted.kind === 'compose' ? {
        durationSeconds: duration, instruments: [...(submitted.execution?.instruments ?? instrumentsForTemplate(initial.project.template))],
        styleId: submitted.execution?.styleId ?? 'auto',
      } : undefined;
      if (composition && blankTemplate) {
        setStartingComposition(composition);
        setShowTemplate(false);
        setContextSelection(undefined);
      }
      await flushDraft();
      const captured = player.current?.snapshot() ?? snapshot;
      if (submitted.kind !== 'compose' && !captured) throw new Error(t('先创建或导入一份曲谱。', 'Create or import a score first.'));
      const registered = await window.openMusic.invoke('runs.create', { projectId, profileId, kind: submitted.kind, prompt: submitted.prompt.trim(), draftId: submitted.id, baseRevisionId: currentIdRef.current,
        snapshot: captured, ...(composition ?? { context: submitted.context }), difficulty, maxCalls });
      if (isRun(registered)) setDetail(previous => previous.runs.some(run => run.id === registered.id) ? previous : { ...previous, runs: [...previous.runs, registered] });
      if (clearSubmitted(submitted)) {
        setReplacedDraft(undefined);
        setPasteRejected(false);
      }
      try {
        await refresh();
        // Run progress and older-task details can change the chat height in
        // the same render. Follow after that layout, within the chat only.
        requestAnimationFrame(scrollToLatest);
      }
      catch (cause) { throw new Error(`${t('请求已发送，暂时无法刷新对话。', 'Request sent, but the conversation could not refresh.')} ${localizeDiagnostic(errorMessage(cause), t)}`); }
    });
    submission.current = task;
    void task.finally(() => {
      if (submission.current === task) {
        submission.current = undefined;
        setStartingComposition(undefined);
      }
    });
    return task;
  };
  const resumeRun = (run: Run) => void perform(async () => {
    await window.openMusic.invoke('runs.resume', { projectId, runId: run.id });
    await refresh();
    setNotice({ text: ['已继续任务，将从保存的步骤接续。', 'Resumed from the saved steps.'] });
  });
  const apply = (revision: ScoreRevisionSummary, operation: 'revisions.adopt' | 'revisions.restore', confirmation?: { currentId?: string }) => perform(async () => {
    if (activeRun) return;

    const staleBase = operation === 'revisions.adopt' && revision.parentId !== currentIdRef.current;
    const confirmedReplacement = confirmation !== undefined && confirmation.currentId === currentIdRef.current;
    if (staleBase && !confirmedReplacement) {
      setApplyConfirmation({ revisionId: revision.id, currentId: currentIdRef.current });
      return;
    }
    previewPlayback.pause(); player.current?.pause();
    replacingDocument.current = true;
    try {
      const applied = await window.openMusic.invoke(operation, { projectId, revisionId: revision.id, expectedCurrentRevisionId: currentIdRef.current, ...(staleBase && confirmedReplacement ? { allowStaleBase: true } : {}) });
      invalidateRefresh();
      if (operation === 'revisions.adopt') settleCandidate(revision.id);
      currentIdRef.current = applied.id; setCurrentId(applied.id);
      let recoveryError: unknown;
      if (hasPlayerScore) {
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
      const retained = !recoveryError && hasPlayerScore && operation === 'revisions.adopt' && !staleBase && applied.id === revision.id
        ? adoptedDynamicsSelection(current, applied) : undefined;
      let restoredRange: ScoreContextSelection | undefined;
      if (retained) {
        // Adoption is already durable. A view-only failure must never leave an
        // actionable candidate for a revision that has just been accepted.
        try {
          if (player.current?.selectContext(retained)) restoredRange = retained;
        } catch { /* Fall back to the new score with no selection. */ }
      }
      if (restoredRange) focusAfterReview.current = 'score';
      setSnapshot(applied); setApplyConfirmation(undefined); setPreviewId(undefined); setDiscardId(undefined); setDialog(null); setContextSelection(restoredRange);
      const nextDraft = draftRef.current;
      if (nextDraft.kind === 'compose' && !nextDraft.prompt.trim() && !nextDraft.context?.length) changeDraft({ kind: 'edit' });
      setDetail(previous => ({ ...previous, project: { ...previous.project, currentRevisionId: applied.id }, revisions: updatedRevisions(previous, [applied], applied.id), ...(previous.revisionSummaries ? { revisionSummaries: mergeById(previous.revisionSummaries, [summaryOf(applied)]) } : {}) }));
      await refresh();
      if (recoveryError) {
        setError(`${t('新版本已保存，正在重新载入播放器；需要恢复时请使用版本历史。', 'The new revision was saved. Reloading the player; use version history to restore an earlier revision.')} ${localizeDiagnostic(errorMessage(recoveryError), t)}`);
      } else if (retained && !restoredRange) {
        setNotice({ text: ['已采用新版本。要继续调整，请重新选择片段。', 'Applied the new revision. To keep editing, select the passage again.'] });
      } else setNotice({ text: operation === 'revisions.restore'
        ? ['已恢复此版本，之前的作品仍保留在历史中。', 'Restored this revision. Earlier versions remain in History.']
        : ['已采用新版本，可从历史恢复之前的作品。', 'Applied the new revision. Earlier versions remain in History.'] });
    } finally { replacingDocument.current = false; }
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
      // Composing does not use attached passages. Remember the restriction
      // independently so switching back cannot silently widen this prompt.
      const limited = previous.context?.length || previous.execution?.editScope === 'passages' ||
        (previous.execution?.scopeEnabled !== false && (previous.execution?.scope || previous.execution?.scopeEnabled));
      const execution = withoutLegacyScope(previous.execution);
      changeDraft({ kind: next, context: [], execution: limited ? { ...execution!, editScope: 'passages' } : execution });
      if (previous.context?.length || previous.execution?.scope || previous.execution?.editScope)
        setReplacedDraft({ previous, scopeOnly: true });
    } else changeDraft({ kind: next });
  };
  const selectSkill = (skill: BuiltinSkillId) => {
    switch (skill) {
      case 'generate-music': changeKind('compose'); focusComposer(); break;
      case 'edit-score':
        if (!attachedContext.length) setPassagePicker({ selection: contextSelection, forEditing: true });
        else { changeKind('edit'); focusComposer(); }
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
  const unreadHint = !chatOpen && unreadMessages ? t('有新消息', 'New messages') : undefined;
  const candidateToReview = nextCandidate?.id === selectedPreview?.id ? undefined : nextCandidate;
  const optionsError = parameterError || scopeError || profileError || modelConfigurationError;
  const canSend = profiles.length > 0 && promptLength > 0 && !promptTooLong && !parameterError && !scopeError &&
    !profileError && !ensembleError && !modelConfigurationError && !previewBlocksSend && !busy && !activeRun;
  const chatActions = useChatActions({
    removePassage, refreshPassages, toggleAudition: audition.toggle,
    editPassage: id => setPassagePicker({
      replacingId: id,
      selection: locatedContext.find(item => item.context.id === id)?.selection,
    }),
    locateContext, reusePassages, reuseRunFromHistory, showRevision, resumeRun,
    loadRuns: () => void loadPage('runs'),
    cancelRun: run => void perform(async () => {
      const stopped = await window.openMusic.invoke('runs.cancel', { projectId, runId: run.id });
      await refresh();
      setNotice({ text: stopped.stage === 'cancelling'
        ? ['已请求停止，正在等待当前步骤结束。', 'Stop requested. Waiting for the current step to finish.']
        : ['任务已停止，当前作品已保留。', 'Generation stopped. Your current score is kept.'] });
    }),
  });

  return <section className="om-workspace">
    <div className="om-workspace-header">
      <header className="om-project-heading">
        <h1 title={displayTitle}>{displayTitle}</h1>
        <span className={`om-save-state is-${saveState}`} aria-live="polite">
          <span className="om-save-dot" aria-hidden="true" />
          {saveState === 'saving' ? t('保存中', 'Saving') : saveState === 'error' ? t('保存失败', 'Save failed') : t('已保存', 'Saved')}
        </span>
        <div className="om-toolbar">
          <div className="om-toolbar-actions">
            {saveState === 'error' ? <Button size="sm" className="om-toolbar-compact" disabled={busy} aria-label={t('重试保存', 'Retry saving')} title={t('重试保存', 'Retry saving')} onClick={() => void perform(async () => {
              await flushDraft();
              setNotice({ text: ['修改已保存。', 'Your changes are saved.'] });
            })}><RotateCcw size={15} /><span>{t('重试保存', 'Retry saving')}</span></Button> : null}
            <Button tone="ghost" size="icon" aria-label={t('项目设置', 'Project settings')} title={t('项目设置', 'Project settings')} onClick={() => { setProjectTitle(displayTitle); setConstraints(detail.project.constraints); setDialog('project'); }}><SlidersHorizontal size={17} /></Button>
            <Button ref={musicButton} tone="ghost" size="sm" className="om-toolbar-compact" aria-label={t('生成歌曲', 'Generate song')} title={t('生成歌曲', 'Generate song')} aria-haspopup="dialog" onClick={() => openMusicDialog('toolbar')}><Music size={16} /><span>{t('生成歌曲', 'Generate song')}</span></Button>
            <Button tone="ghost" size="sm" className="om-toolbar-compact" aria-label={t('历史', 'History')} title={t('历史', 'History')} aria-haspopup="dialog" onClick={() => setDialog('history')}><History size={16} /><span>{t('历史', 'History')}</span></Button>
            <Button size="sm" className="om-toolbar-export" aria-label={t('导出', 'Export')} title={t('导出', 'Export')} aria-haspopup="dialog" onClick={() => setDialog('export')} disabled={!hasPlayerScore}><Download size={16} /><span>{t('导出', 'Export')}</span></Button>
          </div>
          <Button ref={chatToggle} tone="ghost" size="icon" className="om-chat-toggle" aria-controls="openmusic-chat" aria-expanded={chatOpen}
            data-unread={unreadHint ? true : undefined} aria-label={toggleChatLabel} aria-description={unreadHint}
            title={unreadHint ? `${toggleChatLabel} · ${unreadHint}` : toggleChatLabel} onClick={() => setChatOpen(open => !open)}>
            {chatOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
          </Button>
        </div>
      </header>
      {bannerError ? <div className="om-banner om-error" role="alert"><span>{localizeDiagnostic(bannerError, t)}</span>
        <Button tone="ghost" onClick={() => passageBanner ? setPassageError('') : setError('')} aria-label={t('关闭错误', 'Dismiss error')}><X size={15} /></Button></div> : null}
      {localizedNotice ? <div className="om-banner om-success" role="status"><span>{localizedNotice}</span><Button tone="ghost" onClick={() => setNotice(undefined)} aria-label={t('关闭提示', 'Dismiss message')}><X size={15} /></Button></div> : null}
      {showDemoHelp ? <aside className="om-demo-banner" aria-label={t('示范曲创作提示', 'Example score tips')}><FileMusic size={17} aria-hidden="true" /><p>{t('播放示范曲，拖选几小节添加到对话，试听改谱后再决定是否采用。', 'Play the example, select a few bars and add them to the chat. Listen to edits before applying them.')}</p><Button tone="ghost" aria-label={t('收起示范曲说明', 'Dismiss example tips')} onClick={() => { setShowDemoHelp(false); try { localStorage.setItem(`openmusic.demo-help.${initial.project.id}`, 'dismissed'); } catch { /* Tips can still be dismissed for this visit. */ } }}><X size={15} /></Button></aside> : null}
      {!firstScore && (candidateToReview || activeRun) ? <div className="om-workspace-next">
        {candidateToReview ? <Sparkles size={14} aria-hidden="true" /> : <LoaderCircle className="om-spin" size={14} aria-hidden="true" />}
        <span role="status">{candidateToReview ? t(`${candidates.length} 个候选等待试听，选择喜欢的版本后采用。`, `${candidates.length} candidate${candidates.length === 1 ? '' : 's'} ready. Preview before applying.`) : t('创作正在进行，当前曲谱仍可试听。', 'Creation is in progress. You can still listen to the current score.')}</span>
        {candidateToReview ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => showRevision(candidateToReview)}>{t('试听最新候选', 'Review latest candidate')}</Button> : null}
      </div> : null}
    </div>
    <div className={`om-studio ${chatOpen ? '' : 'om-chat-collapsed'}`}><div className="om-score-area">
      <div className={`om-score-bar ${candidates.length || selectedPreview ? 'om-score-tabs' : ''}`}>
        {displayedMusicRunId ? <Button ref={sourceButton} size="sm" tone="ghost" aria-haspopup="dialog" onClick={() => openMusicDialog('toolbar', displayedMusicRunId)}><Headphones size={15} aria-hidden="true" />{recordingMode === 'recording' ? t('来源歌曲', 'Source song') : t('试听原唱', 'Listen to original')}</Button> : null}
        {candidates.length || selectedPreview ? <div className="om-score-versions" role="group" aria-label={t('曲谱版本', 'Score versions')}>
          <Button tone="ghost" size="sm" disabled={busy && !loadingPreviewId} aria-pressed={!selectedPreview} onClick={returnToCurrentScore}><FileMusic size={14} aria-hidden="true" />{firstScore ? t('创作新曲', 'New score') : t('当前曲谱', 'Current score')}</Button>
          {candidates.map((revision, index) => <Button tone="ghost" size="sm" key={revision.id} aria-pressed={candidate?.id === revision.id}
            disabled={busy && !loadingPreviewId} aria-busy={loadingPreviewId === revision.id || undefined} onClick={() => showRevision(revision)}>
            {loadingPreviewId === revision.id ? <LoaderCircle className="om-spin" size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
            {t('候选', 'Candidate')} {index + 1}</Button>)}
          {selectedPreview && !candidate ? <span className="om-score-version-label" aria-current="true"><History size={14} aria-hidden="true" />{t('历史版本', 'Historical revision')}</span> : null}
        </div> : <div className="om-score-versions"><span className="om-score-version-label"><FileMusic size={14} aria-hidden="true" />{firstScore ? t('创作新曲', 'New score') : recordingMode === 'recording' ? t('歌词', 'Lyrics') : t('当前曲谱', 'Current score')}</span></div>}
        {canLocate && <Button tone="ghost" size="sm" className="om-locate-measures" disabled={busy || !!loadingPreviewId}
          aria-haspopup="dialog" aria-keyshortcuts="Meta+G Control+G" aria-label={t('定位小节', 'Go to measure')}
          title={t('定位小节（⌘ / Ctrl + G）', 'Go to measure (⌘ / Ctrl + G)')} onClick={openMeasureNavigator}>
          <Crosshair size={15} /><span>{t('定位小节', 'Go to measure')}</span>
        </Button>}
        {hasPlayerScore && contextSelection && !selectedPreview && recordingMode === 'score' ? <div ref={passageToolbar} className="om-context-toolbar" role="group" aria-label={t('所选曲谱片段', 'Selected score passage')}>
          <PassageNavigation selection={contextSelection} trackName={trackLabels.get(contextSelection.partId)} count={selectionPart?.measures.length ?? 0}
            disabled={busy || startingSelectionLoop} t={t} onMove={(selection, focusScore) => {
              if (!player.current?.selectContext(selection)) {
                setPassageError(t('曲谱尚未就绪，请稍后重试。', 'The score is not ready. Try again shortly.'));
                return;
              }
              setPassageError('');
              if (focusScore) player.current.focusScore();
            }} />
          <Button size="sm" className="om-context-action" aria-keyshortcuts="L" aria-label={loopLabel} title={loopLabel + ' (L)'}
            disabled={busy || (startingSelectionLoop && !starting?.fromSelection)} aria-busy={startingSelectionLoop}
            onClick={() => playingSelection || starting?.fromSelection ? pauseLoop() : void loopSelectedContext()}>
            {startingSelectionLoop ? <LoaderCircle className="om-spin" size={14} aria-hidden="true" />
              : playingSelection ? <Pause size={14} aria-hidden="true" /> : <Repeat size={14} aria-hidden="true" />}
            <span>{loopLabel}</span>
          </Button>
          <PassageDynamics ref={openDynamics} t={t} part={selectionPart} selection={contextSelection}
            onFocusScore={() => player.current?.focusScore() ?? false}
            disabled={busy || startingSelectionLoop || !!activeRun || !currentId || !snapshot?.identity}
            onAdjust={steps => {
              const context = selectedContext();
              if (context) {
                focusAfterReview.current = 'loop';
                adjustDynamics(context, steps);
              }
            }} />
          {snapshot && <BookmarkSelectionButton projectId={projectId} revisionId={currentId} hash={contextHash}
            score={snapshot} range={contextSelection} disabled={busy || startingSelectionLoop} t={t}
            onError={setPassageError} onFocusScore={() => player.current?.focusScore()} />}
          <Button tone={currentPassage || attachmentLimit ? 'secondary' : 'primary'} size="sm" className="om-context-add" aria-keyshortcuts="A"
            aria-disabled={!!attachmentLimit || undefined} aria-description={attachmentLimit}
            aria-label={currentPassage ? t('已添加，查看草稿', 'Attached, go to draft') : kind === 'compose' ? t('添加并改谱', 'Add for editing') : t('添加到对话', 'Add to conversation')}
            title={attachmentLimit ?? (currentPassage ? t('已添加，查看草稿', 'Attached, go to draft') : kind === 'compose' ? t('添加片段并切换到改谱', 'Add passage and switch to Edit score') : t('添加到对话', 'Add to conversation')) + ' (A)'}
            disabled={busy} onClick={addSelectedContext}>
            {currentPassage ? <Check size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
            <span>{currentPassage ? t('已添加', 'Attached') : kind === 'compose' ? t('添加并改谱', 'Add for editing') : t('添加到对话', 'Add to conversation')}</span>
          </Button>
          <Button tone="ghost" size="icon" aria-label={t('清除谱面选择', 'Clear score selection')} title={t('清除谱面选择', 'Clear score selection')} onClick={() => player.current?.selectContext(undefined)}><X size={14} /></Button>
        </div> : null}
        {candidate ? <div className="om-candidate-actions">
          {!firstScore ? <div className="om-segment" role="group" ref={previewVersions} aria-label={t('试听版本', 'Preview version')} aria-busy={busy || undefined}
            aria-keyshortcuts={togglePreviewLoop && 'L'} onKeyDown={event => handleComparisonKey(event, { onLoop: togglePreviewLoop })}>
            <button type="button" disabled={!base} aria-disabled={busy || undefined} aria-pressed={previewMode === 'original'} onClick={() => switchCandidatePreview('original')}>{baseLabel}</button>
            <button type="button" aria-disabled={busy || undefined} aria-pressed={previewMode === 'candidate'} onClick={() => switchCandidatePreview('candidate')}>{t('候选', 'Candidate')}</button>
          </div> : null}
          <Button size="sm" tone="primary" disabled={busy || !!activeRun} onClick={() => { setDiscardId(undefined); void apply(candidate, 'revisions.adopt'); }}><Check size={15} aria-hidden="true" />{t('采用', 'Apply')}</Button>
          <Button size="sm" tone="ghost" disabled={busy} aria-expanded={discardId === candidate.id} onClick={() => { setApplyConfirmation(undefined); setDiscardId(discardId === candidate.id ? undefined : candidate.id); }}>{t('放弃', 'Discard')}</Button>
        </div> : null}
      </div>
      {candidate ? <div className="om-candidate-banner">
        <CandidateChanges firstButton={firstPreviewLoop} versions={previewVersions} candidate={candidate} base={base} selected={previewPassage}
          revision={previewRevision ?? candidate} targets={previewTargets}
          starting={previewPlayback.audition.startingId} playing={previewPlayback.audition.playingId}
          disabled={busy} onPlay={playCandidatePassage} t={t} />
        <details key={candidate.id} className="om-score-preview-copy">
          <summary>{t('改动详情', 'Edit details')}</summary>
          {candidate.summary ? <p>{localizeRevision(candidate.summary, t)}</p> : null}
          <p className="om-score-overview">{scoreOverview(candidate, t)}{base && !firstScore ? ` · ${baseLabel}: ${scoreOverview(base, t)}` : ''}</p>
        </details>
        {staleCandidate ? <p className="om-candidate-warning">{t('当前曲谱在此候选的基础版本之后已有变化。采用会切换到整个候选版本，当前版本可从历史找回。', 'The current score has changed since this candidate was created. Applying switches to the whole candidate; the current revision remains in history.')}</p> : null}
        {applyConfirmation?.revisionId === candidate.id ? <div className="om-candidate-confirm om-apply-confirm" role="group" aria-label={t('确认替换当前曲谱', 'Confirm replacing the current score')}>
          <span>{t('采用候选的完整曲谱？当前版本将保留在历史中。', 'Apply the complete candidate score? The current revision stays in history.')}</span>
          <Button size="sm" disabled={busy} tone="ghost" onClick={() => setApplyConfirmation(undefined)}>{t('继续比较', 'Keep comparing')}</Button>
          <Button size="sm" disabled={busy || !!activeRun} tone="primary" onClick={() => void apply(candidate, 'revisions.adopt', { currentId: applyConfirmation.currentId })}>{t('确认采用候选', 'Confirm applying candidate')}</Button>
        </div> : null}
        {discardId === candidate.id ? <div className="om-candidate-confirm om-discard-confirm" role="group" aria-label={t('确认放弃候选', 'Confirm candidate discard')}>
          <span>{candidate.dynamicsShift ? t('放弃力度调整？当前曲谱会保留。', 'Discard this dynamics change? Your current score will be kept.')
            : candidate.source === 'song' ? t('原始歌曲与 ABC 仍可在歌曲版本中打开。', 'The recording and ABC remain available in Song versions.') : t('放弃后仍可从对话预览。', 'It will remain available from the conversation.')}</span>
          <Button size="sm" tone="ghost" disabled={busy} onClick={() => setDiscardId(undefined)}>{t('保留候选', 'Keep candidate')}</Button>
          <Button size="sm" tone="danger" disabled={busy} onClick={() => void perform(async () => {
            await window.openMusic.invoke('revisions.discard', { projectId, revisionId: candidate.id });
            settleCandidate(candidate.id);
            invalidateRefresh();
            previewPlayback.pause();
            if (candidate.dynamicsShift && contextSelection) focusAfterReview.current = 'score';
            setPreviewId(undefined);
            setDiscardId(undefined);
            const discarded = { ...candidate, status: 'discarded' as const };
            setDetail(previous => ({ ...previous, revisions: updatedRevisions(previous, [discarded]),
              ...(previous.revisionSummaries ? { revisionSummaries: mergeById(previous.revisionSummaries, [summaryOf(discarded)]) } : {}) }));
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
          <Button size="sm" tone="ghost" onClick={returnToCurrentScore}>{t('返回当前曲谱', 'Back to current score')}</Button>
        </div>
      </div> : null}
      <div className="om-player-slot" data-duplicate-score-title={duplicateScoreTitle(snapshot)} hidden={!!selectedPreview} inert={busy}>
        {hasPlayerScore ? <PlayerPane key={playerEpoch} projectId={projectId} ref={player} initial={initialSnapshot}
          onScoreShortcut={passageShortcut} onContextSelection={setContextSelection} onPlayingPassage={setPlaying} language={settings.language} theme={theme}
          recording={recording} recordingView={selectedPreview ? undefined : recordingView}
          onSnapshot={next => { if (playerEpoch === playerEpochRef.current && !replacingDocument.current) setSnapshot(next); }}
          onImport={onImport} onExport={() => setDialog('export')} onPlaybackStart={onScorePlaybackStart} onPlaybackCancel={cancelLoop} /> : !selectedPreview && (
          firstScoreLoading ?? <FirstScoreStage t={t} run={compositionRun} starting={startingComposition} hasPrompt={promptLength > 0}
            onStart={chatOpen && kind === 'compose' && canSend ? run : undefined}
            onFocus={focusComposer} onImport={onImport} onOpenBlank={initialSnapshot ? () => setShowTemplate(true) : undefined}
            onResume={resumeRun} onReview={firstCandidate ? () => showRevision(firstCandidate) : undefined} />
        )}
      </div>
      {previewRevision ? <div className="om-player-slot om-preview-slot" data-first-score={firstScoreLoading ? '' : undefined} data-duplicate-score-title={duplicateScoreTitle(previewRevision)} inert={busy}>
        <PlayerPane key={`${selectedPreview?.id}:${previewEpoch}`} projectId={projectId} ref={preview} preview initial={previewRevision}
          loadingView={firstScoreLoading} initialContext={previewSelection} language={settings.language} theme={theme}
          onPlayingPassage={previewPlayback.setPlaying} onPlaybackCancel={previewPlayback.cancel}
          recording={recording} recordingView={recordingView} onPlaybackStart={onScorePlaybackStart} />
      </div> : null}
    </div>
    <aside id="openmusic-chat" className="om-chat" aria-labelledby="openmusic-chat-title" hidden={!chatOpen}>
      <header className="om-chat-heading">
        <h2 id="openmusic-chat-title"><Sparkles size={16} aria-hidden="true" />{t('创作助手', 'Music assistant')}</h2>
        <div className="om-chat-heading-actions">
          <SkillPicker t={t} hasScore={hasPlayerScore} disabled={busy} triggerRef={skillButton} onSelect={selectSkill} />
          <Button tone="ghost" size="icon" aria-label={t('收起助手', 'Hide assistant')} title={t('收起助手', 'Hide assistant')} onClick={() => { setChatOpen(false); chatToggle.current?.focus(); }}><X size={15} /></Button>
        </div>
      </header>
      {detail.project.constraints ? <details className="om-workspace-brief">
        <summary><ChevronRight size={13} aria-hidden="true" />{t('创作说明', 'Creative brief')}</summary>
        <p>{detail.project.constraints}</p>
      </details> : null}
      <div className="om-chat-scroll" role="region" aria-label={t('对话记录', 'Conversation history')} tabIndex={0} ref={chatScroll}
        aria-busy={loadingEarlier || undefined} onScroll={onScroll}>
        <div className="om-chat-content" ref={chatContent}>
          {detail.pages?.messages?.nextCursor ? <Button className="om-chat-page" tone="ghost" size="sm" aria-disabled={loadingEarlier}
            onClick={event => loadEarlier(event.currentTarget, () => void loadPage('messages'))}>
            {loadingEarlier ? t('正在载入…', 'Loading…') : t('载入更早对话', 'Load earlier messages')}
          </Button> : null}
          {!detail.messages.length ? <div className="om-chat-welcome">
            <h3>{t('接下来，想听到什么？', 'What would you like to hear?')}</h3>
            <Button tone="ghost" onClick={() => insertExample({ kind: 'compose', context: [], execution: withoutLegacyScope(draftRef.current.execution), prompt: t('用所选乐器写一段 30 秒的温暖小品，用简洁主题、轻柔律动和自然过渡，适合夜晚。', 'Write a warm 30-second piece for the selected instruments, with a simple theme, gentle groove and natural transitions for a quiet evening.') })}>
              <Piano size={16} aria-hidden="true" /><span>{t('写一段温暖的小品', 'Write a warm piece')}</span><ChevronRight size={14} aria-hidden="true" />
            </Button>
            {hasPlayerScore ? <Button tone="ghost" onClick={() => insertExample({ kind: 'edit', prompt: t('保留主旋律，让伴奏更轻一些。', 'Keep the melody and make the accompaniment lighter.') })}>
              <AudioLines size={16} aria-hidden="true" /><span>{t('让这份曲谱的伴奏更轻一些', 'Make the accompaniment lighter')}</span><ChevronRight size={14} aria-hidden="true" />
            </Button> : null}
          </div> : null}
          <ConversationHistory messages={detail.messages} runs={detail.runs} latestRun={latestRun} revisions={revisionSummaries}
            canReusePassages={!!snapshot && !!currentId} busy={busy} actions={chatActions} t={t}
            hasEarlierRuns={!!detail.pages?.runs?.nextCursor} loadingRuns={loadingPages.includes('runs')} />
          {detail.pages?.candidates?.nextCursor ? <Button className="om-chat-page" tone="ghost" size="sm" disabled={loadingPages.includes('candidates')} onClick={() => void loadPage('candidates')}>{t('查看更多候选', 'Load more candidates')}</Button> : null}
          {candidates.length ? <div className="om-candidate-list">{candidates.map(revision => <Button key={revision.id} tone="ghost" onClick={() => showRevision(revision)}>
            <FileMusic size={17} aria-hidden="true" />
            <span>{t('新版本等待试听', 'A new version is ready')}{revision.summary ? <small>{localizeRevision(revision.summary, t)}</small> : null}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </Button>)}</div> : null}
        </div>
      </div>
      {unreadMessages ? <Button className="om-new-messages" tone="secondary" size="sm" onClick={() => {
        scrollToLatest();
        chatScroll.current?.focus({ preventScroll: true });
      }}><ArrowDown size={14} aria-hidden="true" />{t('查看最新消息', 'Latest messages')}</Button> : null}
      <form className="om-composer" onSubmit={event => { event.preventDefault(); void run(); }}>
        <div className="om-composer-body">
          {selectedPreview && kind !== 'compose' ? <div className="om-context-preview" role="status">
            <span>{kind === 'ask' ? t('讨论基于当前曲谱。', 'Discussion uses the current score.') : t('修改基于当前曲谱。', 'Edits use the current score.')}</span>
            <Button tone="ghost" size="sm" onClick={() => { returnToCurrentScore(); focusComposer(); }}>{t('回到当前曲谱', 'Return to current score')}</Button>
          </div> : null}
          {attachedContext.length ? <ContextAttachments editable items={attachedContext} labels={chipLabels} t={t}
            staleIds={staleIds} refreshableIds={refreshableIds} duplicateIds={duplicateIds} actions={chatActions}
            canAudition={canAudition} playingId={audition.playingId} startingId={audition.startingId}
            disabled={busy || !!(starting && !starting.passage)} /> : null}
          <Textarea variant="inline" ref={composerInput} rows={2} maxLength={16000}
            aria-describedby={kind === 'compose' ? 'composer-budget composer-shortcut' : 'composer-scope composer-budget composer-shortcut'}
            aria-invalid={promptTooLong || undefined} aria-label={t('描述音乐想法', 'Describe your music')}
            value={prompt} onChange={event => { setPasteRejected(false); changeDraft({ prompt: event.target.value }); }}
            onPaste={event => {
              const { value, selectionStart, selectionEnd, maxLength } = event.currentTarget;
              const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
              const exceedsLimit = value.length - (selectionEnd - selectionStart) + text.length > maxLength;
              if (exceedsLimit) event.preventDefault();
              setPasteRejected(exceedsLimit);
            }}
            placeholder={kind === 'ask' ? t('想了解曲谱的哪个地方？', 'What would you like to know about the score?')
              : kind === 'edit' ? t('想修改什么？', 'What would you like to change?')
              : t('描述你想听到的音乐…', 'Describe the music you want to hear…')}
            onKeyDown={event => {
              if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229
                || event.ctrlKey === event.metaKey || event.altKey) return;
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                if (!activeRun && !event.repeat) void run();
              } else if (canAddPassage && !event.repeat && event.shiftKey && event.key.toLowerCase() === 'g') {
                event.preventDefault();
                openPassagePicker();
              }
            }} />
          <div className="om-composer-context">
            {pasteRejected ? <span className="om-error" role="alert">{t('未粘贴，草稿最多可存 16,000 个字符。请缩短后重试。',
              'Nothing pasted. Shorten the text to fit the 16,000-character draft limit.')}</span> : null}
            <span className={draftSaving === 'error' ? 'om-error' : 'om-sr-only'} role="status">{draftSaving === 'saving' ? t('草稿保存中…', 'Saving draft…') : draftSaving === 'error' ? t('草稿尚未保存，请重试保存', 'Draft not saved. Retry saving.') : t('草稿已保存在本机', 'Draft saved locally')}</span>
          </div>
          <div className={promptLength >= 7200 ? 'om-composer-feedback' : 'om-sr-only'}><span id="composer-budget" className={promptTooLong ? 'om-error' : ''}>{promptLength.toLocaleString(settings.language)} / 8,000{promptTooLong ? t(' · 请精简后发送，草稿已保留', ' · Shorten before sending; your draft is kept') : ''}</span></div>
          <span id="composer-shortcut" className="om-sr-only">{t('⌘ / Ctrl + Enter 发送', '⌘ / Ctrl + Enter to send')}</span>
          {passageUndo ? <DraftUndo action={passageUndo.action} t={t} disabled={busy}
            onUndo={() => { passageUndo.restore(); composerInput.current?.focus(); }} />
            : replacedDraft ? <DraftUndo action={replacedDraft.scopeOnly ? 'mode' : 'replace'} t={t} disabled={busy} onUndo={undoReplacement} /> : null}
          {ensembleError ? <p className="om-error om-composer-validation" role="alert">{ensembleError}</p> : null}
          {scopeError ? <div className="om-composer-validation">
            <p id="generation-error" className="om-error" role="alert">{scopeError}</p>
            {batchUpdates.length > 1 ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => refreshPassages()}>
              {t(`将 ${batchUpdates.length} 个片段更新到当前版`, `Update ${batchUpdates.length} passages to current version`)}
            </Button> : null}
            {needsEditScope ? <Button tone="ghost" size="sm" disabled={busy} onClick={() => {
              setReplacedDraft(current => current?.scopeOnly ? undefined : current);
              changeDraft({ execution: { ...withoutLegacyScope(draftRef.current.execution)!, editScope: 'whole' } });
              focusComposer();
            }}>{t('修改整份曲谱', 'Edit whole score')}</Button> : null}
          </div> : null}
          {modelConfigurationError ? <p className="om-error om-composer-validation" role="alert">{modelConfigurationError}<Button tone="ghost" onClick={onSettings}>{t('管理模型', 'Manage models')}</Button></p> : null}
          {parameterError || profileError ? <p id={scopeError ? undefined : 'generation-error'} className="om-error om-composer-validation" role="alert">{parameterError || profileError}<Button tone="ghost" onClick={() => setDialog('generation')}>{t('调整设置', 'Adjust settings')}</Button></p> : null}
          <GenerationPreferences visible={kind === 'compose'} styleId={styleId} instruments={instruments} disabled={busy || !!activeRun} onStyle={value => changeExecution({ styleId: value })} onInstruments={value => changeExecution({ instruments: value })} t={t} />
        </div>
        <footer>
          <div className="om-composer-controls" role="group" aria-label={t('创作工具栏', 'Creation toolbar')}>
            <SelectField aria-label={t('创作方式', 'Creation mode')} value={kind} onValueChange={value => changeKind(value as ComposerDraft['kind'])} options={[{ value: 'ask', label: t('讨论音乐', 'Discuss music') }, { value: 'edit', label: t('修改曲谱', 'Edit score') }, { value: 'compose', label: t('创作新曲', 'Compose') }]} />
            {kind !== 'compose' && <ComposerScope count={attachedContext.length} needsScope={needsEditScope || missingLegacyScope}
              disabled={!canAddPassage} t={t} onOpen={openPassagePicker} />}
          </div>
          <div className="om-composer-actions">
            <Button tone="ghost" size="icon" className="om-composer-settings" aria-label={t('创作设置', 'Creation settings')} title={t('创作设置 · 模型与参数', 'Creation settings · model and options')} aria-haspopup="dialog" onClick={() => setDialog('generation')}><SlidersHorizontal size={15} /></Button>
            {!profiles.length ? <Button size="sm" onClick={onSettings}>{t('连接模型', 'Connect model')}</Button> : <Button className="om-composer-send" type="submit" tone="primary" size="icon" aria-label={t('发送', 'Send')} aria-keyshortcuts="Meta+Enter Control+Enter" title={activeRun ? t('当前任务完成或停止后可发送', 'Send after the current run finishes or stops') : t('发送 · ⌘ / Ctrl + Enter', 'Send · ⌘ / Ctrl + Enter')} disabled={!canSend}><ArrowUp size={18} aria-hidden="true" /></Button>}
          </div>
        </footer>
      </form>
    </aside></div>
    {measureDialog && snapshot && <MeasureNavigator score={snapshot} trackLabels={trackLabels} practice={measureDialog.practice}
      projectId={projectId} revisionId={currentId} hash={contextHash} compatibleRevisions={compatibleRevisions}
      startingLoop={startingSelectionLoop} onLoop={loopSelectedContext}
      error={passageError} onError={setPassageError}
      initial={contextSelection} t={t} onClose={() => { setPassageError(''); setDialog(null); }} onFocusScore={() => player.current?.focusScore() ?? false}
      onLocate={selection => player.current?.selectContext(selection) ?? false} />}
    {passagePicker && snapshot ? <PassagePicker projectId={projectId} revisionId={currentId} hash={contextHash}
      score={snapshot} initial={passagePicker.selection} replacing={!!passagePicker.replacingId} t={t}
      scoreSelection={passagePicker.replacingId && !currentPassage && !rangeLimit && canAudition && recordingMode === 'score'
        ? contextSelection : undefined}
      trackLabels={trackLabels} attached={locatedContext.flatMap(({ context, selection }) => selection && context.id !== passagePicker.replacingId ? [selection] : [])}
      onClose={() => setPassagePicker(undefined)} onSelect={savePassage} onSavedFocus={() => composerInput.current?.focus()} /> : null}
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
        <div className="om-form-grid"><label>{t('时长（秒）', 'Duration (s)')}<Input disabled={kind !== 'compose'} aria-invalid={kind === 'compose' && (!Number.isInteger(duration) || duration < 5 || duration > 600) || undefined} aria-describedby={optionsError ? 'generation-options-error' : undefined} type="number" min={5} max={600} step={1} value={duration} onChange={event => setDuration(Number(event.target.value))} /></label><label>{t('演奏难度', 'Difficulty')}<SelectField aria-label={t('演奏难度', 'Difficulty')} value={difficulty} onValueChange={value => setDifficulty(value as typeof difficulty)} options={[{ value: 'beginner', label: t('入门', 'Beginner') }, { value: 'intermediate', label: t('中等', 'Intermediate') }, { value: 'advanced', label: t('进阶', 'Advanced') }]} /></label><label>{t('最多模型调用', 'Maximum calls')}<Input aria-invalid={!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 256 || undefined} aria-describedby={optionsError ? 'generation-options-error' : undefined} type="number" min={1} max={256} step={1} value={maxCalls} onChange={event => setMaxCalls(Number(event.target.value))} /></label></div>
        {optionsError ? <p id="generation-options-error" className="om-error om-composer-validation" role="alert">{optionsError}</p> : null}
      </div>
      <footer className="om-form-actions"><Button tone="primary" onClick={() => setDialog(null)}>{t('完成', 'Done')}</Button></footer>
    </Dialog> : null}
    {dialog === 'history' ? <Dialog closeLabel={t('关闭', 'Close')} error={localizeDiagnostic(error, t)} title={t('版本历史', 'Version history')} description={t('先预览，再决定是否恢复。恢复会创建新版本，现有历史仍会保留。', 'Preview a revision before restoring. Restoring creates a new revision and preserves the history.')} onClose={() => setDialog(null)}>
      <div className="om-history-search"><Input aria-label={t('搜索版本历史', 'Search version history')} maxLength={200} placeholder={t('搜索摘要或来源', 'Search summary or source')} value={historyQuery} onChange={event => { setHistoryQuery(event.target.value); setHistoryVisible(WORKSPACE_PAGE_SIZE); }} />{historyQuery ? <Button tone="ghost" onClick={() => { setHistoryQuery(''); setHistoryVisible(WORKSPACE_PAGE_SIZE); }}>{t('清除', 'Clear')}</Button> : null}<span>{filteredHistory.length} / {accepted.length}</span></div>
      <SelectField aria-label={t('筛选版本来源', 'Filter revision source')} value={historySource} onValueChange={value => { setHistorySource(value); setHistoryVisible(WORKSPACE_PAGE_SIZE); }} options={[{ value: 'all', label: t('全部来源', 'All sources') }, { value: 'manual', label: t('手动编辑', 'Manual edits') }, { value: 'ai', label: t('AI 创作与改谱', 'AI compositions and edits') }, { value: 'song', label: revisionSource('song', t) }, { value: 'import', label: t('导入曲谱', 'Imported scores') }, { value: 'restore', label: t('历史恢复', 'Restored revisions') }]} />
      {!filteredHistory.length ? <p className="om-history-empty">{accepted.length || historyQuery || historySource !== 'all' ? t('当前筛选下没有历史版本。请调整关键词或来源。', 'No matching revisions for these filters. Adjust the search or source.') : t('还没有保存的版本。', 'No saved revisions yet.')}</p> : null}<div className="om-history">{filteredHistory.slice(0, detail.pages ? filteredHistory.length : historyVisible).map(revision => <article key={revision.id}>
        <span className="om-history-dot" />
        <div><strong>{revision.summary ? localizeRevision(revision.summary, t) : t('曲谱版本', 'Score revision')}</strong><small>{new Date(revision.createdAt).toLocaleString(settings.language)} · {revisionSource(revision.source, t)}</small></div>
        <span className="om-history-actions">
          <Button tone="ghost" disabled={busy} onClick={() => { showRevision(revision); setDialog(null); }}><Eye size={14} />{t('预览', 'Preview')}</Button>
          {revision.id === currentId ? <span className="om-badge">{t('当前', 'Current')}</span> : <Button disabled={busy || !!activeRun} onClick={() => void apply(revision, 'revisions.restore')}><RotateCcw size={14} />{t('恢复', 'Restore')}</Button>}
        </span>
      </article>)}</div>{detail.pages?.revisions?.nextCursor ? <Button disabled={loadingPages.includes('revisions')} onClick={() => void loadPage('revisions')}>{t('载入更早版本', 'Load earlier revisions')}</Button> : null}{!detail.pages && filteredHistory.length > historyVisible ? <Button className="om-list-more" onClick={() => setHistoryVisible(value => value + WORKSPACE_PAGE_SIZE)}>{t(`查看更多版本（剩余 ${filteredHistory.length - historyVisible}）`, `Show more revisions (${filteredHistory.length - historyVisible} remaining)`)}</Button> : null}
    </Dialog> : null}
    {dialog === 'export' ? <Dialog closeLabel={t('关闭', 'Close')} closeDisabled={busy} error={localizeDiagnostic(error, t)} title={t('导出曲谱', 'Export score')} description={t('WAV 按当前曲谱、音源和混音渲染器乐音频。采样署名文件会与 WAV 一起保存。', 'WAV renders instrumental audio from the current score, soundfonts and mix. Its sample credits are saved alongside the WAV.')} onClose={() => { if (!busy) setDialog(null); }}><div className="om-export-source"><strong>{t('导出版本', 'Exporting revision')}: {localizeRevision(detail.revisions.find(revision => revision.id === currentId)?.summary ?? '', t) || displayTitle}</strong><p>{selectedPreview ? t('导出使用当前保存的曲谱。若要导出正在试听的版本，请先采用或恢复它。', 'Exports use the current saved score. To export the version you’re previewing, apply or restore it first.') : t('导出当前保存的曲谱。', 'Export the current saved score.')}</p></div>
      <div className="om-export-grid" aria-busy={!!exportingFormat}>
        {([
          ['json', FileJson, 'JSON', t('可再次编辑的曲谱源文件', 'Editable score source')],
          ['gp', Guitar, 'Guitar Pro', t('与其他曲谱软件协作', 'Use in other score editors')],
          ['mid', Piano, 'MIDI', t('带入你的音乐工作站', 'Bring into your DAW')],
          ['wav', AudioLines, 'WAV', t('离线渲染的器乐音频', 'Offline instrumental audio')],
        ] as const).map(([format, Icon, title, description]) => (
          <button key={format} disabled={busy} onClick={() => void exportRevision(format)}>
            <Icon size={20} aria-hidden="true" />
            <strong>{title}{exportingFormat === format ? t(' · 正在导出…', ' · Exporting…') : ''}</strong>
            <span>{description}</span>
          </button>
        ))}
      </div>
      {busy ? <p className="om-help" role="status">{exportingFormat ? t(`正在生成 ${exportingFormat.toUpperCase()} 并准备保存…`, `Preparing your ${exportingFormat.toUpperCase()} export…`) : t('正在另存为…', 'Saving your export…')}</p> : null}{localizedNotice ? <p className="om-export-notice" role="status">{localizedNotice}</p> : null}{hasExportHistory ? <div className="om-artifacts"><h3>{t('已有导出', 'Previous exports')}</h3><div className="om-artifact-filters"><Input aria-label={t('搜索导出文件', 'Search exports')} maxLength={200} placeholder={t('搜索文件名', 'Search filename')} value={artifactQuery} onChange={event => { setArtifactQuery(event.target.value); setArtifactsVisible(WORKSPACE_PAGE_SIZE); }} /><SelectField aria-label={t('筛选导出格式', 'Filter export format')} value={artifactFormat} onValueChange={value => { setArtifactFormat(value); setArtifactsVisible(WORKSPACE_PAGE_SIZE); }} options={[{ value: 'all', label: t('全部格式', 'All formats') }, ...(['json', 'gp', 'mid', 'wav'] as const).map(format => ({ value: format, label: format.toUpperCase() }))]} /></div>{!filteredArtifacts.length ? <div className="om-history-empty"><p>{t('没有匹配的导出文件。', 'No matching exports.')}</p><Button tone="ghost" onClick={() => { setArtifactQuery(''); setArtifactFormat('all'); setArtifactsVisible(WORKSPACE_PAGE_SIZE); }}>{t('清除导出筛选', 'Clear export filters')}</Button></div> : null}{filteredArtifacts.slice(0, detail.pages ? filteredArtifacts.length : artifactsVisible).map(artifact => <div key={artifact.id} className="om-artifact-item"><button disabled={busy} onClick={() => void savePreviousExport(artifact)}><FileMusic size={15} /><span>{artifact.name}</span><Download size={14} /></button><small>{new Date(artifact.createdAt).toLocaleString(settings.language)} · {artifact.revisionId === currentId ? t('当前版本', 'Current revision') : t('历史版本', 'Earlier revision')} · {artifact.format.toUpperCase()}</small>{artifact.warnings?.length ? <ul className="om-artifact-warnings">{artifact.warnings.map((warning, index) => <li key={index}>{localizeDiagnostic(warning, t)}</li>)}</ul> : null}</div>)}{detail.pages?.artifacts?.nextCursor ? <Button disabled={loadingPages.includes('artifacts')} onClick={() => void loadPage('artifacts')}>{t('载入更多导出', 'Load more exports')}</Button> : null}{!detail.pages && filteredArtifacts.length > artifactsVisible ? <Button className="om-list-more" onClick={() => setArtifactsVisible(value => value + WORKSPACE_PAGE_SIZE)}>{t(`查看更多导出（剩余 ${filteredArtifacts.length - artifactsVisible}）`, `Show more exports (${filteredArtifacts.length - artifactsVisible} remaining)`)}</Button> : null}</div> : null}</Dialog> : null}
    {dialog === 'project' ? <Dialog closeLabel={t('关闭', 'Close')} closeDisabled={busy} error={localizeDiagnostic(error, t)} title={t('项目设置', 'Project settings')} onClose={() => { if (!busy) setDialog(null); }}><form onSubmit={event => { event.preventDefault(); void perform(async () => { if (!projectTitle.trim() || projectTitle.trim().length > 160) throw new Error(t('项目名称需要 1–160 个字符。', 'Use a project name of 1–160 characters.')); if (constraints.length > 16000) throw new Error(t('创作说明最多 16,000 个字符。', 'Use at most 16,000 characters for the creative brief.')); await window.openMusic.invoke('projects.update', { projectId, constraints, ...(projectTitle.trim() !== displayTitle ? { title: projectTitle.trim() } : {}) }); await refresh(); setDialog(null); }); }}><label className="om-field">{t('项目名称', 'Project name')}<Input required maxLength={160} disabled={busy} value={projectTitle} onChange={event => setProjectTitle(event.target.value)} /></label><label className="om-field">{t('创作说明', 'Creative brief')}<Textarea rows={6} maxLength={16000} disabled={busy} value={constraints} onChange={event => setConstraints(event.target.value)} placeholder={t('例如：标准吉他调弦、保持原调、适合初学者。', 'For example: standard guitar tuning, retain the key, beginner friendly.')} /></label><code className="om-directory">{detail.project.directory}</code><div className="om-form-actions"><Button tone="ghost" disabled={busy} onClick={() => setDialog(null)}>{t('取消', 'Cancel')}</Button><Button type="submit" tone="primary" disabled={busy || !projectTitle.trim()}>{busy ? t('保存中…', 'Saving…') : t('保存', 'Save')}</Button></div></form></Dialog> : null}
  </section>;
});

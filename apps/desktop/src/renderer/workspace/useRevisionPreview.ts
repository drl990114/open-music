import { useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { DynamicsShift, ProjectDetail, ScoreContextAttachment, ScoreRevision, ScoreRevisionSummary } from '../../shared/contracts';
import type { PlayerHandle } from '../PlayerPane';
import type { RecordingPlayback } from '../recording-playback';
import { findScorePassage, resolveScoreContext } from '../score-context';
import type { Translate } from '../ui';
import { mergeRevisionSummaries, summaryOf, updatedRevisions } from './workspace-data';
import { usePassagePlayback } from './usePassagePlayback';

interface PreviewOptions {
  detail: ProjectDetail;
  setDetail: Dispatch<SetStateAction<ProjectDetail>>;
  player: RefObject<PlayerHandle | null>;
  preview: RefObject<PlayerHandle | null>;
  recording: RecordingPlayback;
  busyRef: RefObject<boolean>;
  mounted: RefObject<boolean>;
  perform(action: () => Promise<void>, signal?: AbortSignal): Promise<void>;
  setError(value: string): void;
  t: Translate;
}

export function useRevisionPreview({ detail, setDetail, player, preview, recording, busyRef, mounted, perform, setError, t }: PreviewOptions) {
  const projectId = detail.project.id;
  const [previewContext, setPreviewContext] = useState<ScoreContextAttachment>();
  const [previewId, setPreviewId] = useState<string>();
  const [loadingPreviewId, setLoadingPreviewId] = useState<string>();
  const loading = useRef<AbortController | undefined>(undefined);
  const [previewMode, setPreviewMode] = useState<'candidate' | 'original'>('candidate');
  const [previewPassage, setPreviewPassage] = useState<number>();
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [applyConfirmation, setApplyConfirmation] = useState<{ revisionId: string; currentId?: string }>();
  const [discardId, setDiscardId] = useState<string>();
  const selectedPreview = previewId ? detail.revisions.find(revision => revision.id === previewId) : undefined;
  const candidate = selectedPreview?.status === 'candidate' ? selectedPreview : undefined;
  const base = candidate ? detail.revisions.find(revision => revision.id === candidate.parentId) : undefined;
  const baseLabel = candidate?.source === 'song' ? t('转换前的曲谱', 'Previous score') : t('原版', 'Original');
  const previewRevision = candidate ? (previewMode === 'original' ? base : candidate) : selectedPreview;
  const passages = useMemo(() => candidate?.changedPassages?.map((passage, id) => ({
    id, selection: previewRevision && findScorePassage(previewRevision, passage),
  })) ?? [], [candidate, previewRevision]);
  const previewPlayback = usePassagePlayback({
    player: preview, busy: busyRef, mounted, recording, passages, available: !!candidate, t, onError: setError,
  });
  const index = previewPassage ?? (candidate?.dynamicsShift ? 0 : undefined);
  const selectedPassage = index !== undefined ? candidate?.changedPassages?.[index] : undefined;
  const previewSelection = useMemo(() => index !== undefined ? passages[index]?.selection
    : previewRevision && previewContext ? resolveScoreContext(previewRevision, previewRevision.id, previewContext) : undefined,
  [previewRevision, passages, index, previewContext]);
  const returnToCurrentScore = () => {
    loading.current?.abort();
    loading.current = undefined;
    setLoadingPreviewId(undefined);
    previewPlayback.pause();
    setPreviewId(undefined);
    setPreviewContext(undefined);
  };
  const presentRevision = async (loaded: ScoreRevision, context?: ScoreContextAttachment, signal?: AbortSignal) => {
    const original = loaded.parentId && loaded.status === 'candidate'
      ? detail.revisions.find(item => item.id === loaded.parentId) ?? await window.openMusic.invoke('revisions.get', { projectId, revisionId: loaded.parentId }) : undefined;
    if (signal?.aborted || !mounted.current) return;
    setDetail(previous => ({ ...previous, revisions: updatedRevisions(previous, [loaded, ...(original ? [original] : [])]),
      ...(previous.revisionSummaries ? { revisionSummaries: mergeRevisionSummaries(previous.revisionSummaries, [summaryOf(loaded)]) } : {}) }));
    setPreviewContext(context);
    setPreviewId(loaded.id);
    setDiscardId(undefined);
    setPreviewMode('candidate');
    setPreviewPassage(undefined);
    setPreviewEpoch(value => value + 1);
    setApplyConfirmation(undefined);
  };
  const adjustDynamics = (passage: ScoreContextAttachment, steps: DynamicsShift) => {
    void perform(async () => {
      const loaded = await window.openMusic.invoke('revisions.adjustDynamics', { projectId, passage, steps });
      player.current?.pause();
      await presentRevision(loaded);
    });
  };
  const showRevision = (revision: Pick<ScoreRevisionSummary, 'id'> | ScoreRevision, context?: ScoreContextAttachment) => {
    if (busyRef.current && !loading.current) return;
    loading.current?.abort();
    const request = new AbortController();
    loading.current = request;
    player.current?.pause(); previewPlayback.pause();
    setLoadingPreviewId(revision.id);
    void perform(async () => {
      const loaded = 'song' in revision ? revision : detail.revisions.find(item => item.id === revision.id) ?? await window.openMusic.invoke('revisions.get', { projectId, revisionId: revision.id });
      if (request.signal.aborted || !mounted.current) return;
      await presentRevision(loaded, context, request.signal);
    }, request.signal).finally(() => {
      if (loading.current !== request) return;
      loading.current = undefined;
      if (mounted.current) setLoadingPreviewId(undefined);
    });
  };

  const switchCandidatePreview = (mode: 'candidate' | 'original') => {
    const revision = mode === 'original' ? base : candidate;
    if (!revision || mode === previewMode || busyRef.current) return;
    if (previewPlayback.pending.current) previewPlayback.pause();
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
    if (!passages[index]?.selection) { setError(t('这个片段在所选版本中不存在。', 'This passage is unavailable in the selected version.')); return; }
    void previewPlayback.audition.toggle(index)?.then(started => { if (started) setPreviewPassage(index); });
  };

  return {
    selectedPreview, loadingPreviewId, candidate, base, baseLabel, previewRevision, previewSelection, previewEpoch, previewMode, previewPassage,
    setPreviewId, applyConfirmation, setApplyConfirmation, discardId, setDiscardId,
    returnToCurrentScore, showRevision, adjustDynamics, switchCandidatePreview, playCandidatePassage, previewPlayback,
    previewTargets: passages,
  };
}

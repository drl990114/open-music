import { useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ProjectDetail, ScoreContextAttachment, ScoreRevision, ScoreRevisionSummary } from '../../shared/contracts';
import type { PlayerHandle } from '../PlayerPane';
import type { RecordingPlayback } from '../recording-playback';
import { findScorePassage, resolveScoreContext } from '../score-context';
import type { Translate } from '../ui';
import { mergeById, summaryOf, updatedRevisions } from './workspace-data';

interface PreviewOptions {
  detail: ProjectDetail;
  setDetail: Dispatch<SetStateAction<ProjectDetail>>;
  player: RefObject<PlayerHandle | null>;
  preview: RefObject<PlayerHandle | null>;
  recording: RecordingPlayback;
  busyRef: RefObject<boolean>;
  perform(action: () => Promise<void>): Promise<void>;
  setError(value: string): void;
  t: Translate;
}

export function useRevisionPreview({ detail, setDetail, player, preview, recording, busyRef, perform, setError, t }: PreviewOptions) {
  const projectId = detail.project.id;
  const [previewContext, setPreviewContext] = useState<ScoreContextAttachment>();
  const [previewId, setPreviewId] = useState<string>();
  const [loadingPreviewId, setLoadingPreviewId] = useState<string>();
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
  const selectedPassage = candidate?.changedPassages?.[previewPassage ?? -1];
  const previewSelection = previewRevision && (selectedPassage ? findScorePassage(previewRevision, selectedPassage)
    : previewContext ? resolveScoreContext(previewRevision, previewRevision.id, previewContext) : undefined);
  const returnToCurrentScore = () => { preview.current?.pause(); setPreviewId(undefined); setPreviewContext(undefined); };
  const showRevision = (revision: Pick<ScoreRevisionSummary, 'id'> | ScoreRevision, context?: ScoreContextAttachment) => {
    if (busyRef.current) return;
    player.current?.pause(); preview.current?.pause();
    setLoadingPreviewId(revision.id);
    void perform(async () => {
      const loaded = 'song' in revision ? revision : detail.revisions.find(item => item.id === revision.id) ?? await window.openMusic.invoke('revisions.get', { projectId, revisionId: revision.id });
      const original = loaded.parentId && loaded.status === 'candidate'
        ? detail.revisions.find(item => item.id === loaded.parentId) ?? await window.openMusic.invoke('revisions.get', { projectId, revisionId: loaded.parentId }) : undefined;
      setDetail(previous => ({ ...previous, revisions: updatedRevisions(previous, [loaded, ...(original ? [original] : [])]), ...(previous.revisionSummaries ? { revisionSummaries: mergeById(previous.revisionSummaries, [summaryOf(loaded)]) } : {}) }));
      setPreviewContext(context); setPreviewId(revision.id); setDiscardId(undefined); setPreviewMode('candidate'); setPreviewPassage(undefined); setPreviewEpoch(value => value + 1); setApplyConfirmation(undefined);
    }).finally(() => setLoadingPreviewId(undefined));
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

  return {
    selectedPreview, loadingPreviewId, candidate, base, baseLabel, previewRevision, previewSelection, previewEpoch, previewMode, previewPassage,
    setPreviewId, applyConfirmation, setApplyConfirmation, discardId, setDiscardId,
    returnToCurrentScore, showRevision, switchCandidatePreview, playCandidatePassage,
  };
}

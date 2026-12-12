import { useEffect, useRef, useState } from 'react';
import { instrumentsForTemplate } from '@local-score/music-generation/presets';
import type { ComposerDraft, ComposerExecution, ProjectDetail, ProviderProfile, ScoreSnapshot } from '../../shared/contracts';
import { migrateScoreContext } from '../score-context';
import { SaveQueue, errorMessage } from '../state';

export function useComposerDraft(initial: ProjectDetail, initialPrompt: string, initialSnapshot: ScoreSnapshot | undefined,
  profiles: ProviderProfile[], setError: (value: string) => void) {
  const projectId = initial.project.id;
  const [draft, setDraft] = useState<ComposerDraft>(() => migrateScoreContext({ ...(initial.composerDraft ?? {
    id: crypto.randomUUID(), prompt: initialPrompt,
    kind: (initial.revisionSummaries ?? initial.revisions).some(revision => revision.source === 'import' || revision.source === 'generation' || revision.source === 'ai-edit') || initialSnapshot?.song.parts.some(part => part.measures.some(measure => measure.voices.some(voice => voice.beats.some(beat => !beat.rest && beat.notes.some(note => !note.rest))))) ? 'edit' : 'compose',
  }), version: 2, execution: { profileId: profiles[0]?.id, durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, ...initial.composerDraft?.execution, instruments: initial.composerDraft?.execution?.instruments ?? instrumentsForTemplate(initial.project.template), styleId: initial.composerDraft?.execution?.styleId ?? 'auto' } }, initialSnapshot, initial.project.currentRevisionId));
  const draftRef = useRef(draft);
  const { prompt, kind } = draft;
  const [draftSaving, setDraftSaving] = useState<'saved' | 'saving' | 'error'>(!initial.composerDraft && initialPrompt ? 'saving' : 'saved');
  const draftQueue = useRef<SaveQueue<ComposerDraft> | undefined>(undefined);
  const execution = draft.execution;
  const profileId = execution?.profileId ?? profiles[0]?.id ?? '';
  const duration = execution?.durationSeconds ?? 30;
  const difficulty = execution?.difficulty ?? 'intermediate';
  const maxCalls = execution?.maxCalls ?? 64;
  const instruments = execution?.instruments ?? instrumentsForTemplate(initial.project.template);
  const styleId = execution?.styleId ?? 'auto';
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

  useEffect(() => {
    if ((!initial.composerDraft && initialPrompt) || (initial.composerDraft && (!initial.composerDraft.execution || JSON.stringify(initial.composerDraft.context) !== JSON.stringify(draftRef.current.context)))) draftQueue.current!.enqueue(draftRef.current);
    return () => draftQueue.current?.dispose();
  }, []);

  const clearSubmitted = (submitted: ComposerDraft) => {
    if (draftRef.current.id !== submitted.id) return false;
    // Registration already consumed this exact draft. Preserve newer local edits.
    const cleared = { ...submitted, prompt: '', context: [], execution: withoutLegacyScope(submitted.execution) };
    draftRef.current = cleared;
    setDraft(cleared);
    return true;
  };
  return {
    draft, draftRef, draftSaving, flushDraft: () => draftQueue.current!.flush(), clearSubmitted,
    prompt, kind, execution, profileId, duration, difficulty, maxCalls, instruments, styleId,
    changeDraft, changeExecution, setProfileId, setDuration, setDifficulty, setMaxCalls,
  };
}

export function withoutLegacyScope(execution?: ComposerExecution): ComposerExecution | undefined {
  if (!execution) return undefined;
  const { scope: _scope, scopeEnabled: _scopeEnabled, editScope: _editScope, ...clean } = execution;
  return clean;
}

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { instrumentsForTemplate } from '@local-score/music-generation/presets';
import { MAX_CONTEXT_PASSAGES, type ComposerDraft, type ComposerExecution, type ProjectDetail, type ProviderProfile, type ScoreContextAttachment, type ScoreSnapshot } from '../../shared/contracts';
import { migrateScoreContext } from '../score-context';
import { SaveQueue, errorMessage } from '../state';
import { hasNotes } from './workspace-data';

type DraftChange = Partial<Omit<ComposerDraft, 'id'>>;
type PassageChange = 'remove' | 'edit' | 'update';
interface PassageUndo {
  action: PassageChange;
  before: ScoreContextAttachment[];
  after: ScoreContextAttachment[];
}

export function useComposerDraft(initial: ProjectDetail, initialPrompt: string, initialSnapshot: ScoreSnapshot | undefined,
  profiles: ProviderProfile[], setError: Dispatch<SetStateAction<string>>) {
  const projectId = initial.project.id;
  const [draft, setDraft] = useState<ComposerDraft>(() => migrateScoreContext({ ...(initial.composerDraft ?? {
    id: crypto.randomUUID(), prompt: initialPrompt,
    kind: (initial.revisionSummaries ?? initial.revisions).some(revision => revision.status === 'accepted' && (revision.source === 'import' || revision.source === 'generation' || revision.source === 'ai-edit')) || (initialSnapshot && hasNotes(initialSnapshot)) ? 'edit' : 'compose',
  }), version: 2, execution: { profileId: profiles[0]?.id, durationSeconds: 30, difficulty: 'intermediate', maxCalls: 64, ...initial.composerDraft?.execution, instruments: initial.composerDraft?.execution?.instruments ?? instrumentsForTemplate(initial.project.template), styleId: initial.composerDraft?.execution?.styleId ?? 'auto' } }, initialSnapshot, initial.project.currentRevisionId));
  const draftRef = useRef(draft);
  const [passageHistory, setPassageHistory] = useState<PassageUndo[]>([]);
  const { prompt, kind } = draft;
  const [draftSaving, setDraftSaving] = useState<'saved' | 'saving' | 'error'>(!initial.composerDraft && initialPrompt ? 'saving' : 'saved');
  const draftQueue = useRef<SaveQueue<ComposerDraft> | undefined>(undefined);
  const lastSaveError = useRef<string | undefined>(undefined);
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
      if (draftRef.current.id === next.id) {
        setDraftSaving('saved');
        const previousFailure = lastSaveError.current;
        if (previousFailure) {
          lastSaveError.current = undefined;
          setError(current => current === previousFailure ? '' : current);
        }
      }
    } catch (cause) {
      if (draftRef.current.id === next.id) {
        setDraftSaving('error');
        lastSaveError.current = errorMessage(cause);
        setError(lastSaveError.current);
      }
      throw cause;
    }
  }, () => { /* Save failures are shown for both autosave and explicit flush. */ });
  const saveDraft = (change: DraftChange) => {
    const next = { ...draftRef.current, ...change, id: crypto.randomUUID() };
    draftRef.current = next; setDraft(next); setDraftSaving('saving');
    // Drafts, attachments and execution choices are replaced immutably. Let
    // IPC copy only the snapshot that actually survives the debounce window.
    draftQueue.current!.enqueue(next, { immutable: true });
  };
  const changeDraft = (change: DraftChange) => {
    if ('context' in change || 'kind' in change || change.execution?.editScope === 'whole') setPassageHistory([]);
    saveDraft(change);
  };
  // Retain one set of immutable passage edits independently of text editing.
  // Restoring a range must never bring back an old prompt or provider setting.
  const changePassages = (after: ScoreContextAttachment[], action: PassageChange) => {
    const { context: before, execution } = draftRef.current;
    if (!before?.length) return;
    setPassageHistory(history => [...history, { action, before, after }].slice(-MAX_CONTEXT_PASSAGES));
    saveDraft({ context: after, execution: { ...withoutLegacyScope(execution)!, editScope: 'passages' } });
  };
  const last = passageHistory.at(-1);
  const passageUndo = last && draft.context === last.after ? {
    action: last.action,
    restore() {
      if (draftRef.current.context !== last.after) return;
      setPassageHistory(history => history.slice(0, -1));
      saveDraft({ context: last.before });
    },
  } : undefined;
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
    setPassageHistory([]);
    setDraft(cleared);
    return true;
  };
  return {
    draft, draftRef, draftSaving, flushDraft: () => draftQueue.current!.flush(), clearSubmitted,
    prompt, kind, execution, profileId, duration, difficulty, maxCalls, instruments, styleId,
    changeDraft, changeExecution, changePassages, passageUndo, setProfileId, setDuration, setDifficulty, setMaxCalls,
  };
}

export function withoutLegacyScope(execution?: ComposerExecution): ComposerExecution | undefined {
  if (!execution) return undefined;
  const { scope: _scope, scopeEnabled: _scopeEnabled, editScope: _editScope, ...clean } = execution;
  return clean;
}

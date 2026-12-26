import { useLayoutEffect, useRef } from 'react';
import type { Message, Run, ScoreContextAttachment, ScoreRevisionSummary } from '../../shared/contracts';

export interface ChatActions {
  removePassage(id: string): void;
  editPassage(id: string): void;
  refreshPassages(id: string): void;
  toggleAudition(id: string): void;
  locateContext(context: ScoreContextAttachment): void;
  reusePassages(passages: ScoreContextAttachment[]): void;
  reuseRunFromHistory(id: string, run?: Run, message?: Message): void;
  showRevision(revision: Pick<ScoreRevisionSummary, 'id'>): void;
  resumeRun(run: Run): void;
  cancelRun(run: Run): void;
  loadRuns(): void;
}

// Keep the transcript and draft attachments stable during typing. Handlers still see the currently
// committed draft, selection and revision when an action is invoked.
export function useChatActions(actions: ChatActions) {
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  return latest;
}

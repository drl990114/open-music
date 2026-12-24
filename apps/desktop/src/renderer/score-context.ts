import { documentHash } from '@local-score/engine/document';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ComposerDraft, ScoreContextAttachment, ScorePassage, ScoreRevisionSummary, ScoreSnapshot } from '../shared/contracts';
import { MAX_PASSAGE_MEASURES } from '../shared/contracts';
import { resolveComposerScope } from './composer-execution';

export function captureScoreContext(snapshot: ScoreSnapshot, revisionId: string, selection: ScoreContextSelection): ScoreContextAttachment | undefined {
  const identity = snapshot.identity?.entities[selection.partId];
  const part = snapshot.song.parts.find(part => part.partId === selection.partId);
  const { startMeasure, endMeasure } = selection;
  if (!identity || !part || !Number.isInteger(startMeasure) || !Number.isInteger(endMeasure) || startMeasure < 0 || endMeasure < startMeasure || endMeasure - startMeasure + 1 > MAX_PASSAGE_MEASURES || endMeasure >= part.measures.length || endMeasure >= identity.measures.length) return undefined;
  return { id: crypto.randomUUID(), revisionId, documentHash: documentHash(snapshot.song), partId: identity.id,
    measureIds: identity.measures.slice(startMeasure, endMeasure + 1).map(measure => measure.id), label: part.name,
    startMeasure: startMeasure + 1, endMeasure: endMeasure + 1 };
}

export function resolveScoreContext(snapshot: ScoreSnapshot | undefined, revisionId: string | undefined, context: ScoreContextAttachment, hash?: string): ScoreContextSelection | undefined {
  if (!snapshot?.identity || context.revisionId !== revisionId || context.documentHash !== (hash ?? documentHash(snapshot.song)) || !context.measureIds.length) return undefined;
  return findScorePassage(snapshot, context);
}

/** Reattach only on explicit request and only if every original measure still exists. */
export function retargetScoreContext(snapshot: ScoreSnapshot, revisionId: string, context: ScoreContextAttachment, hash: string, compatibleRevisions: ReadonlySet<string>): ScoreContextAttachment | undefined {
  if (context.documentHash !== hash && !compatibleRevisions.has(context.revisionId)) return undefined;
  const selection = findScorePassage(snapshot, context);
  if (!selection) return undefined;
  const part = snapshot.song.parts.find(part => part.partId === selection.partId)!;
  return {
    ...context, revisionId, documentHash: hash, label: part.name,
    startMeasure: selection.startMeasure + 1, endMeasure: selection.endMeasure + 1,
  };
}

/** Only AI edits guarantee continuity of entity IDs when the content changes. */
export function scoreContextLineage(currentId: string | undefined, revisions: readonly Pick<ScoreRevisionSummary, 'id' | 'source' | 'parentId'>[]): ReadonlySet<string> {
  const lineage = new Set<string>();
  if (!currentId) return lineage;
  lineage.add(currentId);
  const byId = new Map(revisions.map(revision => [revision.id, revision]));
  let revision = byId.get(currentId);
  while (revision?.source === 'ai-edit' && revision.parentId && !lineage.has(revision.parentId)) {
    lineage.add(revision.parentId);
    revision = byId.get(revision.parentId);
  }
  return lineage;
}

export function findScorePassage(snapshot: ScoreSnapshot, context: ScorePassage): ScoreContextSelection | undefined {
  if (!snapshot.identity || !context.measureIds.length) return undefined;
  const entry = Object.entries(snapshot.identity.entities).find(([, part]) => part.id === context.partId);
  if (!entry) return undefined;
  const [partId, part] = entry;
  const startMeasure = part.measures.findIndex(measure => measure.id === context.measureIds[0]);
  if (startMeasure < 0 || context.measureIds.some((id, i) => part.measures[startMeasure + i]?.id !== id)) return undefined;
  const endMeasure = startMeasure + context.measureIds.length - 1;
  const track = snapshot.song.parts.find(track => track.partId === Number(partId));
  if (!track || endMeasure >= track.measures.length) return undefined;
  return { partId: track.partId, startMeasure, endMeasure };
}

export function sameScorePassage(left: ScoreContextAttachment, right: ScoreContextAttachment): boolean {
  return left.revisionId === right.revisionId && left.documentHash === right.documentHash && left.partId === right.partId
    && left.measureIds.length === right.measureIds.length && left.measureIds.every((id, index) => id === right.measureIds[index]);
}

/** Existing saved single-range drafts become explicit attachments once reopened. */
export function migrateScoreContext(draft: ComposerDraft, snapshot?: ScoreSnapshot, revisionId?: string): ComposerDraft {
  if (draft.context || !draft.execution?.scope || draft.execution.scopeEnabled === false || !snapshot || !revisionId) return draft;
  const selection = resolveComposerScope(snapshot, draft.execution.scope);
  if (!selection) return draft;
  const context = captureScoreContext(snapshot, revisionId, { partId: selection.partId, startMeasure: selection.start - 1, endMeasure: selection.end - 1 });
  if (!context) return draft;
  const execution = { ...draft.execution };
  delete execution.scope; delete execution.scopeEnabled;
  return { ...draft, execution, context: [context] };
}

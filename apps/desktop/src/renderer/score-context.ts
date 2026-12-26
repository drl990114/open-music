import { documentHash } from '@local-score/engine/document';
import type { ScoreContextSelection } from '@local-score/engine';
import type { ComposerDraft, ScoreContextAttachment, ScorePassage, ScoreRevision, ScoreRevisionSummary, ScoreSnapshot } from '../shared/contracts';
import { MAX_PASSAGE_MEASURES } from '../shared/contracts';
import { passageLabel } from '../shared/passage-label';

export function sameScoreSelection(left: ScoreContextSelection | undefined, right: ScoreContextSelection): boolean {
  return left?.partId === right.partId && left.startMeasure === right.startMeasure && left.endMeasure === right.endMeasure;
}

/** Only a local, nonstructural edit on this very base can carry its range back to the editor. */
export function adoptedDynamicsSelection(base: ScoreRevision | undefined, applied: ScoreRevision) {
  if (!base || applied.parentId !== base.id || applied.projectId !== base.projectId || applied.status !== 'accepted'
    || applied.source !== 'manual' || !applied.dynamicsShift || applied.changedPassages?.length !== 1) return;
  const passage = applied.changedPassages[0]!;
  const selection = findScorePassage(applied, passage);
  if (selection && sameScoreSelection(findScorePassage(base, passage), selection)) return selection;
}

export function captureScoreContext(snapshot: ScoreSnapshot, revisionId: string, selection: ScoreContextSelection, purpose: 'chat' | 'bookmark' = 'chat'): ScoreContextAttachment | undefined {
  const identity = snapshot.identity?.entities[selection.partId];
  const part = snapshot.song.parts.find(part => part.partId === selection.partId);
  const { startMeasure, endMeasure } = selection;
  if (!identity || !part || !Number.isInteger(startMeasure) || !Number.isInteger(endMeasure) || startMeasure < 0 || endMeasure < startMeasure || endMeasure - startMeasure + 1 > MAX_PASSAGE_MEASURES || endMeasure >= part.measures.length || endMeasure >= identity.measures.length) return undefined;
  return { id: crypto.randomUUID(), revisionId, documentHash: documentHash(snapshot.song), partId: identity.id,
    measureIds: identity.measures.slice(startMeasure, endMeasure + 1).map(measure => measure.id), label: purpose === 'bookmark' ? part.name : passageLabel(snapshot.song.parts, part),
    startMeasure: startMeasure + 1, endMeasure: endMeasure + 1 };
}

export function resolveScoreContext(snapshot: ScoreSnapshot | undefined, revisionId: string | undefined, context: ScoreContextAttachment, hash?: string): ScoreContextSelection | undefined {
  if (!snapshot?.identity || context.revisionId !== revisionId || context.documentHash !== (hash ?? documentHash(snapshot.song)) || !context.measureIds.length) return undefined;
  if (!Number.isInteger(context.startMeasure) || context.startMeasure < 1 ||
      context.endMeasure !== context.startMeasure + context.measureIds.length - 1) return undefined;
  return findScorePassage(snapshot, context, context.startMeasure - 1);
}

/** Reattach only on explicit request and only if every original measure still exists. */
export function retargetScoreContext(snapshot: ScoreSnapshot, revisionId: string, context: ScoreContextAttachment, hash: string, compatibleRevisions: ReadonlySet<string>, purpose: 'chat' | 'bookmark' = 'chat'): ScoreContextAttachment | undefined {
  if (context.documentHash !== hash && !compatibleRevisions.has(context.revisionId)) return undefined;
  const selection = findScorePassage(snapshot, context);
  if (!selection) return undefined;
  const part = snapshot.song.parts.find(part => part.partId === selection.partId)!;
  return {
    ...context, revisionId, documentHash: hash, label: purpose === 'bookmark' ? part.name : passageLabel(snapshot.song.parts, part),
    startMeasure: selection.startMeasure + 1, endMeasure: selection.endMeasure + 1,
  };
}

type EditLink = Pick<ScoreRevisionSummary, 'id' | 'source' | 'parentId' | 'dynamicsShift'>;

/** Retain only the two IDs needed for locating a passage after a history search. */
export function scoreEditParents(revisions: readonly EditLink[], known?: ReadonlyMap<string, string>) {
  const parents = new Map(known);
  for (const revision of revisions) {
    if (revision.parentId && (revision.source === 'ai-edit' || (revision.source === 'manual' && revision.dynamicsShift)))
      parents.set(revision.id, revision.parentId);
  }
  return parents;
}

/** Follow only edits that preserve entity IDs. Other manual versions can be unrelated arrangements. */
export function scoreContextLineage(currentId: string | undefined, revisions: readonly EditLink[], known?: ReadonlyMap<string, string>): ReadonlySet<string> {
  const lineage = new Set<string>();
  if (!currentId) return lineage;
  const parents = scoreEditParents(revisions, known);
  while (currentId && !lineage.has(currentId)) {
    lineage.add(currentId);
    currentId = parents.get(currentId);
  }
  return lineage;
}

export function findScorePassage(snapshot: ScoreSnapshot, context: ScorePassage, expectedStart?: number): ScoreContextSelection | undefined {
  if (!snapshot.identity || !context.measureIds.length) return undefined;
  const entry = Object.entries(snapshot.identity.entities).find(([, part]) => part.id === context.partId);
  if (!entry) return undefined;
  const [partId, part] = entry;
  const startMeasure = expectedStart ?? part.measures.findIndex(measure => measure.id === context.measureIds[0]);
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
  const selection = findScorePassage(snapshot, draft.execution.scope);
  if (!selection) return draft;
  const context = captureScoreContext(snapshot, revisionId, selection);
  if (!context) return draft;
  const execution = { ...draft.execution };
  delete execution.scope; delete execution.scopeEnabled;
  return { ...draft, execution, context: [context] };
}

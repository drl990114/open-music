import { documentHash } from '@local-score/score-tools/edits';
import type { Message, ScoreContextAttachment, ScoreRevision } from '../shared/contracts.ts';
import { passageLabel } from '../shared/passage-label.ts';
import type { ProjectStore } from './store.ts';

/** UI labels are presentation only; resolve every range against the saved source. */
export function resolveScoreContext(base: ScoreRevision, references: ScoreContextAttachment[] = []): ScoreContextAttachment[] {
  if (!references.length) return [];
  const hash = documentHash(base.song);
  const seen = new Set<string>();
  return references.map(reference => {
    const { partId, passage } = resolveSavedPassage(base, reference, hash);
    const key = [partId, passage.startMeasure, passage.endMeasure].join('/');
    if (seen.has(key)) throw new Error('上下文片段不能重复');
    seen.add(key);
    return passage;
  });
}

export function resolveSavedPassage(base: ScoreRevision, reference: ScoreContextAttachment, hash = documentHash(base.song)) {
  if (reference.revisionId !== base.id || reference.documentHash !== hash) throw new Error('上下文片段来自其他作品版本，请重新选择后发送');
  const identityEntry = Object.entries(base.identity?.entities ?? {}).find(([, part]) => part.id === reference.partId);
  if (!identityEntry) throw new Error('上下文音轨已失效，请重新选择');
  const [numericId, identity] = identityEntry;
  const part = base.song.parts.find(candidate => candidate.partId === Number(numericId));
  if (!part) throw new Error('上下文音轨已失效，请重新选择');
  // The saved one-based range is only a hint. Verify every ID in order at that exact location.
  const { startMeasure, endMeasure, measureIds } = reference;
  if (!Number.isInteger(startMeasure) || startMeasure < 1 || !measureIds.length || endMeasure !== startMeasure + measureIds.length - 1
    || endMeasure > part.measures.length) throw new Error('上下文小节标记与实际范围不一致，请重新选择');
  if (measureIds.some((id, offset) => identity.measures[startMeasure - 1 + offset]?.id !== id)) throw new Error('上下文小节范围已失效，请重新选择');
  return {
    partId: part.partId,
    passage: { ...reference, label: passageLabel(base.song.parts, part), measureIds: [...measureIds] },
  };
}

export function scoreContextScope(references: ScoreContextAttachment[]) {
  return { partIds: [...new Set(references.map(reference => reference.partId))], measureIds: [...new Set(references.flatMap(reference => reference.measureIds))] };
}

/** Freeze a bounded conversation at submission, so retries never see later turns. */
export function conversationContext(store: ProjectStore, conversationId: string) {
  return store.page<Message>('message', { limit: 12, where: "json_extract(value,'$.conversationId')=?", parameters: [conversationId] }).items.reverse().map(message => ({
    role: message.role,
    text: message.text.slice(0, 2000),
    ...(message.context?.length ? { context: message.context.map(reference => ({ label: reference.label, startMeasure: reference.startMeasure, endMeasure: reference.endMeasure, revisionId: reference.revisionId })) } : {}),
  }));
}

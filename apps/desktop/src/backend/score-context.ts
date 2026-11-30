import { documentHash } from '@local-score/score-tools/edits';
import type { Message, ScoreContextAttachment, ScoreRevision } from '../shared/contracts.ts';
import type { ProjectStore } from './store.ts';

/** UI labels are presentation only; resolve every range against the saved source. */
export function resolveScoreContext(base: ScoreRevision, references: ScoreContextAttachment[] = []): ScoreContextAttachment[] {
  const hash = documentHash(base.song);
  return references.map(reference => {
    if (reference.revisionId !== base.id || reference.documentHash !== hash) throw new Error('上下文片段来自其他作品版本，请重新选择后发送');
    const identityEntry = Object.entries(base.identity?.entities ?? {}).find(([, part]) => part.id === reference.partId);
    if (!identityEntry) throw new Error('上下文音轨已失效，请重新选择');
    const [numericId, identity] = identityEntry;
    const part = base.song.parts.find(candidate => candidate.partId === Number(numericId));
    if (!part) throw new Error('上下文音轨已失效，请重新选择');
    const indices = reference.measureIds.map(id => identity.measures.findIndex(measure => measure.id === id));
    if (!indices.length || indices.some((index, offset) => index < 0 || offset > 0 && index !== indices[offset - 1]! + 1)) throw new Error('上下文小节范围已失效，请重新选择');
    const startMeasure = indices[0]! + 1;
    const endMeasure = indices[indices.length - 1]! + 1;
    if (reference.startMeasure !== startMeasure || reference.endMeasure !== endMeasure) throw new Error('上下文小节标记与实际范围不一致，请重新选择');
    return { ...reference, documentHash: hash, label: part.name, startMeasure, endMeasure, measureIds: [...reference.measureIds] };
  });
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

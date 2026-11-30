import type { ComposerExecution, ScoreSnapshot } from '../shared/contracts';

export function resolveComposerScope(snapshot: ScoreSnapshot | undefined, scope: ComposerExecution['scope']) {
  if (!snapshot?.identity || !scope?.measureIds.length) return undefined;
  const entry = Object.entries(snapshot.identity.entities).find(([, part]) => part.id === scope.partId);
  if (!entry) return undefined;
  const [partId, part] = entry;
  const indices = scope.measureIds.map(id => part.measures.findIndex(measure => measure.id === id));
  if (indices.some((index, offset) => index < 0 || (offset > 0 && index !== indices[offset - 1]! + 1))) return undefined;
  return { partId: Number(partId), start: indices[0]! + 1, end: indices[indices.length - 1]! + 1 };
}

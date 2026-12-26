import type { ProjectDetail, Run, ScoreRevision, ScoreRevisionSummary, ScoreSnapshot } from '../../shared/contracts';

export function hasNotes(score: ScoreSnapshot) {
  return score.song.parts.some(part => part.measures.some(measure => measure.voices.some(voice =>
    voice.beats.some(beat => !beat.rest && beat.notes.some(note => !note.rest)))));
}

// The initial template is a saved base for the first candidate. Imported rests,
// restored scores, copies and actual recordings still belong in the player.
export function isBlankTemplate(detail: ProjectDetail, current?: ScoreRevision) {
  if (detail.project.builtinDemo || detail.project.origin || detail.recording) return false;
  if (!current) return !detail.project.currentRevisionId;
  return current.source === 'manual' && current.status === 'accepted' && !current.parentId &&
    current.editorRevision === 0 && !hasNotes(current);
}

export function mergeById<T extends { id: string }>(previous: T[], updates: T[]): T[] {
  const entries = new Map(previous.map(item => [item.id, item]));
  for (const item of updates) entries.set(item.id, item);
  return [...entries.values()];
}

/** A candidate can be decided only once. A page read before the decision can
 * still contain other useful versions, so keep those without reverting it. */
export function mergeRevisionSummaries(previous: ScoreRevisionSummary[], updates: ScoreRevisionSummary[]) {
  const entries = new Map(previous.map(item => [item.id, item]));
  for (const item of updates) {
    const prior = entries.get(item.id);
    if (item.status === 'candidate' && prior && prior.status !== 'candidate') continue;
    entries.set(item.id, item);
  }
  return [...entries.values()];
}
export function summaryOf(revision: ScoreRevision): ScoreRevisionSummary {
  const { song, identity: _identity, editorRevision: _revision, selection: _selection, ...summary } = revision;
  return { ...summary, overview: { tracks: song.parts.length, measures: song.parts.reduce((count, part) => Math.max(count, part.measures.length), 0) } };
}
export function recordingChanged(payload: unknown) {
  return !!payload && typeof payload === 'object' && 'recordingChanged' in payload && payload.recordingChanged === true;
}

export function isRun(value: unknown): value is Run {
  return !!value && typeof value === 'object' && 'id' in value && 'status' in value && 'usage' in value;
}

export function cacheRevisions(revisions: ScoreRevision[], currentId?: string): ScoreRevision[] {
  const current = revisions.find(revision => revision.id === currentId);
  const recent = revisions.filter(revision => revision.id !== currentId).slice(-7);
  return [...(current ? [current] : []), ...recent];
}
export function updatedRevisions(detail: ProjectDetail, updates: ScoreRevision[], currentId = detail.project.currentRevisionId): ScoreRevision[] {
  const touched = new Set(updates.map(revision => revision.id));
  const merged = [...detail.revisions.filter(revision => !touched.has(revision.id)), ...updates];
  return detail.pages ? cacheRevisions(merged, currentId) : merged;
}

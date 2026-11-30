import { randomUUID } from 'node:crypto';
import { normalizeSnapshot, type Backend } from '../apps/desktop/src/backend/index';
import { ProjectStore } from '../apps/desktop/src/backend/store';
import type { ScoreRevision, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { documentHash } from '@local-score/score-tools/edits';

/** Seed model output locally, then exercise the real review/adopt persistence path. */
export async function adoptSnapshotFixture(backend: Backend, input: { projectId: string; baseRevisionId?: string; snapshot: ScoreSnapshot }) {
  const detail = await backend.invoke('projects.open', { projectId: input.projectId });
  if (detail.project.currentRevisionId !== input.baseRevisionId) throw new Error('当前作品版本已变化');
  const snapshot = normalizeSnapshot(input.snapshot);
  const candidate: ScoreRevision = { ...snapshot, id: randomUUID(), projectId: input.projectId, parentId: input.baseRevisionId,
    hash: documentHash(snapshot.song), source: 'ai-edit', status: 'candidate', summary: 'Local candidate fixture', createdAt: new Date().toISOString() };
  const store = new ProjectStore(detail.project.directory);
  try { store.put('revision', candidate.id, candidate); } finally { store.close(); }
  return backend.invoke('revisions.adopt', { projectId: input.projectId, revisionId: candidate.id, expectedCurrentRevisionId: input.baseRevisionId });
}


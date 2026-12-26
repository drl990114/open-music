import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { documentHash } from '@local-score/score-tools/edits';
import { ScoreDocumentSession } from '@local-score/engine/document';
import { resolveSavedPassage } from './score-context.ts';
import type { ApiMap, Project, ScoreRevision, ScoreSnapshot } from '../shared/contracts.ts';
import { musicScoreRevisionRecord } from './music.ts';
import { atomicFile, now, requireId, stageFile, type Catalog, type ProjectStore } from './store.ts';

type RevisionInfo = Pick<ScoreRevision, 'source' | 'status' | 'summary' | 'parentId' | 'runId' | 'musicRunId' | 'changedMeasures' | 'changedPassages' | 'dynamicsShift'> & { id?: string };

function currentMatches(store: ProjectStore, expected: string | undefined) {
  if (store.project().currentRevisionId !== expected) throw new Error('当前曲谱版本已变化，请先保存或重新加载，不能覆盖其他修改');
}

// SQLite owns review status and the current pointer. Content files never encode
// a decision, so a crash between rename and COMMIT cannot publish a false one.
async function commitSnapshot<T>(store: ProjectStore, revision: ScoreRevision, commit: () => T) {
  const { status: _status, ...snapshot } = revision;
  const file = join(store.directory, 'revisions', requireId(revision.id) + '.json');
  const contents = JSON.stringify(snapshot);
  const previous = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previous === contents) return store.transaction(commit);
  // Rebuild missing copies and strip legacy status only on first use. Stage
  // all expensive IO outside the transaction. A failed rename rolls back SQL.
  const temporary = await stageFile(file, contents);
  try {
    return store.transaction(() => {
      const result = commit();
      renameSync(temporary, file);
      return result;
    });
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export class RevisionRepository {
  private readonly manifestWrites = new WeakMap<ProjectStore, Promise<void>>();

  constructor(private readonly catalog: Catalog, private readonly normalize: (value: unknown) => ScoreSnapshot) {}

  private async publish(store: ProjectStore, project: Project) {
    // Atomic replaces can still finish in reverse order. Serialize each project's
    // manifest writes and read the latest committed row when a write starts.
    const previous = this.manifestWrites.get(store) ?? Promise.resolve();
    const write = previous.then(() => atomicFile(join(store.directory, 'project.json'), JSON.stringify(store.project(), null, 2))).catch(() => {
      this.catalog.event({ type: 'backend', projectId: project.id, payload: { status: 'project-manifest-warning', message: '作品已保存到数据库，但 project.json 清单同步失败。请检查项目目录写权限；修复后再次保存会重建清单。' } });
    });
    this.manifestWrites.set(store, write);
    await write;
    this.catalog.event({ type: 'project', projectId: project.id, payload: store.project() });
    return project;
  }

  updateProject(store: ProjectStore, update: Partial<Pick<Project, 'title' | 'constraints'>>) {
    const project = { ...store.project(), ...update, updatedAt: now() };
    store.put('project', 'current', project);
    return this.publish(store, project);
  }

  async write(store: ProjectStore, snapshot: ScoreSnapshot, info: RevisionInfo, compareCurrent = false, previousDefaultTitle?: string) {
    const checked = this.normalize(snapshot);
    const revision: ScoreRevision = { ...checked, id: info.id ?? randomUUID(), projectId: store.project().id, createdAt: now(), hash: documentHash(checked.song), ...info };
    if (info.id) {
      const existing = store.get<ScoreRevision>('revision', info.id);
      if (existing) {
        if (existing.hash !== revision.hash || existing.runId !== info.runId) throw new Error('版本内容不匹配');
        return existing; // A retried generation must not undo a review decision.
      }
    }
    if (info.source === 'ai-edit' && info.parentId) {
      const parent = store.db.prepare("SELECT json_extract(value,'$.musicRunId') AS musicRunId FROM records WHERE kind='revision' AND id=?").get(info.parentId) as { musicRunId: string | null } | undefined;
      if (parent?.musicRunId) revision.musicRunId = parent.musicRunId;
    }
    const project = await commitSnapshot(store, revision, () => {
      if (compareCurrent) currentMatches(store, info.parentId);
      if (store.get('revision', revision.id)) throw new Error('版本已存在');
      store.put('revision', revision.id, revision);
      if (info.source === 'song' && info.musicRunId) store.put(musicScoreRevisionRecord, info.musicRunId, revision.id);
      const next = { ...store.project(), updatedAt: now() };
      if (revision.status === 'accepted') {
        if (next.title === previousDefaultTitle) next.title = revision.song.title;
        next.currentRevisionId = revision.id;
      }
      store.put('project', 'current', next);
      return next;
    });
    if (info.source === 'song' && info.musicRunId)
      this.catalog.event({ type: 'music', projectId: revision.projectId, runId: info.musicRunId, payload: { scoreRevisionId: revision.id } });
    await this.publish(store, project);
    return revision;
  }

  async adjustDynamics(input: ApiMap['revisions.adjustDynamics']['input']) {
    const { projectId, passage: reference, steps } = input;
    const store = this.catalog.get(projectId);
    currentMatches(store, reference.revisionId);
    const base = store.require<ScoreRevision>('revision', reference.revisionId);
    const { partId, passage } = resolveSavedPassage(base, reference);
    const { startMeasure, endMeasure, measureIds } = passage;
    const session = new ScoreDocumentSession(base.song, 1, base);
    session.revision = base.editorRevision;
    const applied = session.applyTransaction([{
      selection: { partId, measure: startMeasure - 1, voice: 0, beat: 0, string: 0 },
      command: { type: 'shiftDynamics', endMeasure: endMeasure - 1, steps },
    }]);
    if (!applied) throw new Error('片段没有可调整的起音，或力度已到极限。请更换片段或方向。');

    const changed = new Set(session.lastChange!.changedMeasureIds);
    const range = startMeasure === endMeasure ? String(startMeasure) : `${startMeasure}–${endMeasure}`;
    return this.write(store, {
      song: session.song, identity: session.identitySnapshot, selection: session.selection, editorRevision: session.revision,
    }, {
      status: 'candidate', source: 'manual', parentId: base.id, musicRunId: base.musicRunId, dynamicsShift: steps,
      summary: `力度 ${steps > 0 ? '+' : ''}${steps} 档 · 第 ${range} 小节 · ${passage.label}`,
      changedMeasures: measureIds.flatMap((id, offset) => changed.has(id) ? [startMeasure - 1 + offset] : []),
      // Loop the requested phrase including rests, even when only some bars changed.
      changedPassages: [{ partId: passage.partId, measureIds }],
    }, true);
  }

  async decide(input: ApiMap['revisions.adopt']['input'], status: 'accepted' | 'discarded') {
    const store = this.catalog.get(input.projectId);
    const adopt = status === 'accepted';
    if (adopt) currentMatches(store, input.expectedCurrentRevisionId);
    const candidate = store.require<ScoreRevision>('revision', input.revisionId);
    if (candidate.status !== 'candidate') throw new Error(adopt ? '只能采用候选版本' : '只能丢弃未采用候选');
    if (adopt && candidate.parentId !== store.project().currentRevisionId && !input.allowStaleBase)
      throw new Error('候选基于旧版本，请先试听并确认采用完整候选，或在最新版本上重新生成');
    const revision = { ...candidate, status };
    const { project, unlinked } = await commitSnapshot(store, revision, () => {
      if (adopt) currentMatches(store, input.expectedCurrentRevisionId);
      const current = store.require<ScoreRevision>('revision', revision.id);
      if (current.status !== 'candidate' || current.hash !== candidate.hash) throw new Error('候选状态已变化');
      store.put('revision', revision.id, revision);
      const project = store.project();
      if (adopt) {
        project.currentRevisionId = revision.id;
        project.updatedAt = now();
        store.put('project', 'current', project);
      } else if (revision.source === 'song' && revision.musicRunId && store.get(musicScoreRevisionRecord, revision.musicRunId) === revision.id) {
        store.delete(musicScoreRevisionRecord, revision.musicRunId);
        return { project, unlinked: revision.musicRunId };
      }
      return { project };
    });
    if (unlinked) this.catalog.event({ type: 'music', projectId: input.projectId, runId: unlinked, payload: { scoreRevisionId: null } });
    if (adopt) await this.publish(store, project);
    else this.catalog.event({ type: 'project', projectId: input.projectId, payload: project });
    return revision;
  }

  restore(input: ApiMap['revisions.restore']['input']) {
    const store = this.catalog.get(input.projectId);
    currentMatches(store, input.expectedCurrentRevisionId);
    const source = store.require<ScoreRevision>('revision', input.revisionId);
    if (source.status !== 'accepted') throw new Error('只能恢复已经采用的历史版本，候选请通过采用操作检查版本冲突');
    return this.write(store, { ...source, editorRevision: source.editorRevision + 1 }, { source: 'restore', status: 'accepted', parentId: input.expectedCurrentRevisionId, musicRunId: source.musicRunId, summary: `恢复版本 ${source.createdAt}` }, true);
  }
}

import { statSync } from 'node:fs';
import Database from 'better-sqlite3';
import { mkdir, readdir, readFile, rename, writeFile, rm, stat, lstat } from 'node:fs/promises';
import { join, resolve, basename } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { EVENT_PAGE_SIZE, type AppEvent, type Conversation, type Project, type Run, type ScoreRevision } from '../shared/contracts.ts';
import { revisionMatchesQuery } from '../shared/localization.ts';
import { requireAbsoluteDirectory, type ProjectsDirectoryState } from '../shared/workspace-paths.ts';

export const now = () => new Date().toISOString();
export const hashBytes = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
export function requireId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new Error('无效的项目或记录 ID');
  return value;
}
export async function stageFile(path: string, contents: string | Uint8Array) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    return temporary;
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
export async function atomicFile(path: string, contents: string | Uint8Array) {
  const temporary = await stageFile(path, contents);
  try { await rename(temporary, path); }
  catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
function database(path: string, fileMustExist = false) {
  const db = new Database(path, { fileMustExist });
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  return db;
}

const pendingRuns = "kind='run' AND json_extract(value,'$.status') IN ('running','created')";

export class ProjectStore {
  readonly db: Database.Database;
  constructor(readonly directory: string, create = false) {
    this.db = database(join(directory, 'project.sqlite'), !create);
    this.db.exec('CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,id)); CREATE INDEX IF NOT EXISTS records_kind_order ON records(kind)');
    this.db.exec(`CREATE INDEX IF NOT EXISTS pending_runs ON records(kind) WHERE ${pendingRuns}`);
    this.db.function('revision_matches_query', { deterministic: true }, (summary: string | null, source: ScoreRevision['source'], query: string) =>
      Number(revisionMatchesQuery(summary ?? '', source, query)));
  }
  get<T>(kind: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind, id) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as T : undefined;
  }
  require<T>(kind: string, id: string): T {
    const value = this.get<T>(kind, id);
    if (!value) throw new Error('记录不存在');
    return value;
  }
  put(kind: string, id: string, value: unknown) {
    this.db.prepare('INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value').run(kind, id, JSON.stringify(value));
  }
  delete(kind: string, id: string) { this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, id); }
  page<T>(kind: string, options: { before?: number; limit: number; where?: string; parameters?: unknown[]; projection?: string }) {
    // records_kind_order implicitly ends in rowid, so SQLite can walk this
    // collection backwards without sorting/projecting all historical scores.
    const rows = this.db.prepare(`SELECT rowid AS cursor, ${options.projection ?? 'value'} AS value FROM records WHERE kind=? AND rowid<? ${options.where ? `AND (${options.where})` : ''} ORDER BY rowid DESC LIMIT ?`).all(kind, options.before ?? Number.MAX_SAFE_INTEGER, ...(options.parameters ?? []), options.limit + 1) as Array<{ cursor: number; value: string }>;
    return { items: rows.slice(0, options.limit).map(row => JSON.parse(row.value) as T), ...(rows.length > options.limit ? { nextCursor: String(rows[options.limit - 1].cursor) } : {}) };
  }
  list<T>(kind: string): T[] {
    return (this.db.prepare('SELECT value FROM records WHERE kind=? ORDER BY rowid').all(kind) as Array<{ value: string }>).map(row => JSON.parse(row.value) as T);
  }
  activeRuns(): Run[] {
    const rows = this.db.prepare(`SELECT value FROM records WHERE ${pendingRuns} ORDER BY rowid DESC`).all() as Array<{ value: string }>;
    return rows.map(row => JSON.parse(row.value) as Run);
  }
  needsRecovery() {
    return !!this.db.prepare(`SELECT 1 FROM records WHERE ${pendingRuns} LIMIT 1`).get()
      || !!this.db.prepare("SELECT 1 FROM records WHERE kind='event-outbox' LIMIT 1").get();
  }
  project(): Project { return { ...this.require<Project>('project', 'current'), directory: this.directory }; }
  isWelcomeArrangement(revision: ScoreRevision) {
    return this.get<{ revisionId: string }>('welcome-arrangement', revision.hash)?.revisionId === revision.id;
  }
  transaction<T>(operation: () => T): T { return this.db.transaction(operation)(); }
  close() { this.db.close(); }
}

/** First release has one durable conversation per project; old workspaces
 * receive it without changing message/run IDs or their execution state. */
export function defaultConversation(store: ProjectStore): Conversation {
  const existing = store.page<Conversation>('conversation', { limit: 1 }).items[0];
  const version = store.db.pragma('user_version', { simple: true }) as number;
  if (existing && version >= 1) return existing;
  return store.transaction(() => {
    const conversation = existing ?? { id: randomUUID(), projectId: store.project().id, title: '创作对话', createdAt: now() };
    if (!existing) store.put('conversation', conversation.id, conversation);
    store.db.prepare(`UPDATE records SET value=json_set(value,'$.conversationId',?)
      WHERE kind IN ('message','run') AND coalesce(json_extract(value,'$.conversationId'),'')=''`).run(conversation.id);
    if (version < 1) store.db.pragma('user_version = 1');
    return conversation;
  });
}

export interface WelcomeSeed { state: 'pending' | 'complete'; project: Project; revisionId: string }
type WelcomeSeedState = WelcomeSeed | { state: 'skipped' };

interface SummaryRow { id: string; directory: string; summary: string; stamp: string }
function stamp(file: import('node:fs').BigIntStats) {
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join('-');
}

export class Catalog {
  private readonly db: Database.Database;
  private readonly open = new Map<string, ProjectStore>();
  private onOpen?: (store: ProjectStore) => void;
  private readonly unavailable = new Set<string>();
  private readonly discoveredDirectories = new Set<string>();
  private directoryError?: string;
  private eventWarning = false;
  private constructor(readonly dataRoot: string, public projectsDirectory: string, private readonly emit: (event: AppEvent) => void) {
    this.db = database(join(dataRoot, 'catalog.sqlite'));
    this.db.exec('CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, directory TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS app_state(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
    if (!(this.db.pragma('table_info(events)') as Array<{ name: string }>).some(column => column.name === 'event_id')) this.db.exec('ALTER TABLE events ADD COLUMN event_id TEXT');
    // Only cleanly closed stores have a reusable summary. A crashed process
    // leaves no row, which also marks the project for task and outbox recovery.
    this.db.exec(`CREATE TABLE IF NOT EXISTS project_summaries(
      id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      directory TEXT NOT NULL, stamp TEXT NOT NULL, summary TEXT NOT NULL)`);
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS events_event_id ON events(event_id)');
  }
  static async create(dataRoot: string, projectsDirectory: string, emit: (event: AppEvent) => void) {
    const root = requireAbsoluteDirectory(dataRoot);
    const projects = requireAbsoluteDirectory(projectsDirectory);
    await mkdir(root, { recursive: true });
    const catalog = new Catalog(root, projects, emit);
    await catalog.validateSummaries();
    try { await catalog.prepareDirectory(projects); }
    catch { catalog.directoryError = '新项目存储目录不可用。请在设置中重新选择目录；已有作品仍可打开。'; catalog.event({ type: 'backend', payload: { status: 'projects-directory-unavailable', message: catalog.directoryError } }); }
    return catalog;
  }
  private async validateSummaries() {
    const rows = this.db.prepare('SELECT * FROM project_summaries').all() as SummaryRow[];
    const forget = this.db.prepare('DELETE FROM project_summaries WHERE id=?');
    for (let i = 0; i < rows.length; i += 24) {
      await Promise.all(rows.slice(i, i + 24).map(async row => {
        try {
          const file = join(row.directory, 'project.sqlite');
          const info = await stat(file, { bigint: true });
          if (info.isFile() && stamp(info) === row.stamp && JSON.parse(row.summary).id === row.id
            && !(await stat(file + '-wal').catch(error => { if (error.code !== 'ENOENT') throw error; }))) return;
        } catch { /* Missing, changed or corrupt caches are rebuilt from the project. */ }
        forget.run(row.id);
      }));
    }
  }

  // Called only between operations, never while an async command holds a store.
  trimIdle(busy: (id: string) => boolean) {
    for (const [id, store] of this.open) {
      if (this.open.size <= 4) break;
      if (!busy(id)) this.release(id, store);
    }
  }

  private release(id: string, store: ProjectStore) {
    this.open.delete(id);
    let project: Project | undefined;
    try { if (!store.needsRecovery()) project = store.project(); }
    catch { /* Leave the project marked for recovery. */ }
    finally { store.close(); }
    if (!project) return;
    try {
      const file = join(store.directory, 'project.sqlite');
      if (statSync(file + '-wal', { throwIfNoEntry: false })) return;
      const signature = stamp(statSync(file, { bigint: true }));
      this.db.prepare('INSERT OR REPLACE INTO project_summaries(id,directory,stamp,summary) VALUES(?,?,?,?)')
        .run(id, store.directory, signature, JSON.stringify(project));
    } catch { /* The summary is expendable. Recovery will read SQLite directly. */ }
  }

  private async prepareDirectory(directory: string) {
    await mkdir(directory, { recursive: true });
    // A small temporary write checks actual access rather than guessing from
    // permission bits, including mounted/network directories.
    const probe = join(directory, `.openmusic-access-${randomUUID()}.tmp`);
    try { await writeFile(probe, '', { flag: 'wx', mode: 0o600 }); }
    finally { await rm(probe, { force: true }); }
    await this.discover(directory);
  }
  storageError() { return this.directoryError; }
  async refreshDiscovery() {
    try { await this.discover(this.projectsDirectory); }
    catch {
      this.directoryError = '新项目存储目录不可用。请在设置中重新选择目录；已有作品仍可打开。';
      this.event({ type: 'backend', payload: { status: 'projects-directory-unavailable', message: this.directoryError } });
    }
  }
  async discover(directory: string) {
    const known = new Set((this.db.prepare('SELECT directory FROM project_summaries').all() as {directory:string}[]).map(row => row.directory));
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.endsWith('.openmusic')) this.discoveredDirectories.add(resolve(directory, entry.name));
      if (!entry.isDirectory() || !entry.name.endsWith('.openmusic')) continue;
      if (known.has(resolve(directory, entry.name))) continue;
      try {
        const manifest = JSON.parse(await readFile(join(directory, entry.name, 'project.json'), 'utf8')) as Project;
        requireId(manifest.id);
        const path = resolve(directory, entry.name);
        if (!(await stat(join(path, 'project.sqlite'))).isFile()) continue;
        const registered = this.db.prepare('SELECT directory FROM projects WHERE id=?').get(manifest.id) as { directory: string } | undefined;
        if (!registered) this.db.prepare('INSERT INTO projects(id,directory) VALUES(?,?)').run(manifest.id, path);
        else if (registered.directory !== path && !(await stat(join(registered.directory, 'project.sqlite')).catch(() => undefined))) this.db.prepare('UPDATE projects SET directory=? WHERE id=?').run(path, manifest.id);
      } catch { /* A damaged or unrelated directory remains untouched. */ }
    }
  }
  async setDirectory(directory: string) {
    const next = requireAbsoluteDirectory(directory);
    await this.prepareDirectory(next);
    const previous: ProjectsDirectoryState = { directory: this.projectsDirectory, error: this.directoryError };
    this.projectsDirectory = next;
    this.directoryError = undefined;
    return previous;
  }
  restoreDirectory(state: ProjectsDirectoryState) {
    // A settings write may fail after switching directories. The previous
    // location can be offline, so rollback must not depend on another IO probe.
    const previous = requireAbsoluteDirectory(state.directory);
    this.projectsDirectory = previous;
    this.directoryError = state.error;
  }
  get(id: string) {
    requireId(id);
    let store = this.open.get(id);
    if (store) { this.open.delete(id); this.open.set(id, store); return store; }
    const row = this.db.prepare('SELECT directory FROM projects WHERE id=?').get(id) as { directory: string } | undefined;
    if (!row) throw new Error('项目不存在');
    this.db.prepare('DELETE FROM project_summaries WHERE id=?').run(id);
    store = new ProjectStore(row.directory);
    try {
      if (store.project().id !== id) throw new Error('项目身份不匹配');
      defaultConversation(store);
      this.open.set(id, store);
      this.flushOutbox(store);
      this.onOpen?.(store);
      this.unavailable.delete(id);
      return store;
    } catch (error) {
      this.open.delete(id);
      store.close();
      throw error;
    }
  }
  private tryOpen(id: string) {
    try { return this.get(id); }
    catch {
      if (!this.unavailable.has(id)) {
        this.unavailable.add(id);
        this.event({ type: 'backend', projectId: id, payload: { status: 'project-unavailable', message: '项目文件缺失或损坏，其他项目仍可使用；恢复原目录后可重新打开。' } });
      }
    }
  }
  recover(onOpen: (store: ProjectStore) => void) {
    this.onOpen = onOpen;
    const rows = this.db.prepare('SELECT id FROM projects EXCEPT SELECT id FROM project_summaries').all() as { id: string }[];
    const seed = this.welcomeState();
    for (const { id } of rows) {
      if (this.open.has(id) || (seed?.state === 'pending' && seed.project.id === id)) continue;
      const store = this.tryOpen(id);
      if (store) this.release(id, store);
    }
  }
  list() {
    const seed = this.welcomeState();
    const pendingId = seed?.state === 'pending' ? seed.project.id : undefined;
    const rows = this.db.prepare('SELECT p.id,s.summary FROM projects p LEFT JOIN project_summaries s ON p.id=s.id AND p.directory=s.directory').all() as { id: string; summary: string | null }[];
    return rows.flatMap(({ id, summary }) => {
      if (id === pendingId) return [];
      if (summary) return [JSON.parse(summary) as Project];
      const store = this.open.get(id) ?? this.tryOpen(id);
      return store ? [store.project()] : [];
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  private welcomeState(): WelcomeSeedState | undefined {
    const row = this.db.prepare("SELECT value FROM app_state WHERE key='welcome-seed'").get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) as WelcomeSeedState : undefined;
  }
  completedWelcome() {
    const seed = this.welcomeState();
    return seed?.state === 'complete' ? seed : undefined;
  }
  private saveWelcomeState(state: WelcomeSeedState) {
    this.db.prepare("INSERT INTO app_state(key,value) VALUES('welcome-seed',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(state));
  }
  claimWelcome(builtinDemo: string, title: string, explicit: boolean): WelcomeSeed | undefined {
    return this.db.transaction(() => {
      const existing = this.welcomeState();
      if (existing && existing.state !== 'skipped') {
        if (!explicit && existing.state === 'pending' && ((this.db.prepare('SELECT COUNT(*) AS count FROM projects WHERE id<>?').get(existing.project.id) as { count: number }).count > 0 || [...this.discoveredDirectories].some(directory => directory !== existing.project.directory))) return undefined;
        return existing;
      }
      if (!explicit && existing?.state === 'skipped') return undefined;
      if (this.directoryError) return undefined;
      // Count indexed projects directly: list() deliberately omits offline
      // projects and unfinished seed records, neither is an empty user library.
      if (!explicit && ((this.db.prepare('SELECT COUNT(*) AS count FROM projects').get() as { count: number }).count > 0 || this.discoveredDirectories.size > 0)) {
        this.saveWelcomeState({ state: 'skipped' }); return undefined;
      }
      const id = randomUUID();
      const slug = title.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 50) || 'welcome';
      const project: Project = { id, title, template: 'band', constraints: '', directory: join(this.projectsDirectory, `${slug}-${id}.openmusic`), builtinDemo, createdAt: now(), updatedAt: now() };
      const seed: WelcomeSeed = { state: 'pending', project, revisionId: randomUUID() };
      this.saveWelcomeState(seed); return seed;
    })();
  }
  async materializeWelcome(seed: WelcomeSeed) {
    let store = this.open.get(seed.project.id);
    const directory = seed.project.directory;
    await mkdir(directory, { recursive: true });
    try {
      const manifest = JSON.parse(await readFile(join(directory, 'project.json'), 'utf8')) as { id?: string };
      if (manifest.id !== seed.project.id) throw new Error('示范曲目录已有其他作品，初始化已停止，未覆盖任何内容。');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    for (const folder of ['revisions', 'artifacts', 'runs']) await mkdir(join(directory, folder), { recursive: true });
    if (!store) {
      store = new ProjectStore(directory, true);
      const existing = store.get<Project>('project', 'current');
      if (existing && existing.id !== seed.project.id) { store.close(); throw new Error('示范曲目录已有其他作品，初始化已停止，未覆盖任何内容。'); }
      if (!existing) {
        if ((store.db.prepare('SELECT COUNT(*) AS count FROM records').get() as { count: number }).count > 0) { store.close(); throw new Error('示范曲目录包含无法识别的数据，初始化已停止。'); }
        store.put('project', 'current', seed.project);
      }
      this.open.set(seed.project.id, store);
    }
    defaultConversation(store);
    await atomicFile(join(directory, 'project.json'), JSON.stringify(store.project(), null, 2));
    const registered = this.db.prepare('SELECT directory FROM projects WHERE id=?').get(seed.project.id) as { directory: string } | undefined;
    if (registered && registered.directory !== directory) throw new Error('示范曲项目位置已变化，请恢复原项目目录后重试。');
    this.db.prepare('INSERT OR IGNORE INTO projects(id,directory) VALUES(?,?)').run(seed.project.id, directory);
    return store;
  }
  completeWelcome(seed: WelcomeSeed) { this.saveWelcomeState({ ...seed, state: 'complete' }); }
  async create(input: Pick<Project, 'title' | 'template' | 'constraints' | 'origin'>) {
    if (this.directoryError) throw new Error(this.directoryError);
    const id = randomUUID();
    const slug = input.title.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 50) || 'project';
    const directory = join(this.projectsDirectory, `${slug}-${id}.openmusic`);
    try { await mkdir(directory); }
    catch { this.directoryError = '新项目存储目录不可用。请在设置中重新选择目录；已有作品仍可打开。'; throw new Error(this.directoryError); }
    await mkdir(join(directory, 'revisions'));
    await mkdir(join(directory, 'artifacts'));
    await mkdir(join(directory, 'runs'));
    const project: Project = { ...input, id, directory, createdAt: now(), updatedAt: now() };
    const store = new ProjectStore(directory, true);
    store.put('project', 'current', project);
    defaultConversation(store);
    await atomicFile(join(directory, 'project.json'), JSON.stringify(project, null, 2));
    this.db.prepare('INSERT INTO projects(id,directory) VALUES(?,?)').run(id, directory);
    this.open.set(id, store);
    return store;
  }
  /** The caller owns the operation gate: no task may use a project DB while
   * its handle is closed and the OS moves the complete package to the trash. */
  async trashProject(id: string, trash: (directory: string) => Promise<void>) {
    requireId(id);
    const row = this.db.prepare('SELECT directory FROM projects WHERE id=?').get(id) as { directory: string } | undefined;
    if (!row) return false;
    const directory = requireAbsoluteDirectory(row.directory);
    if (!basename(directory).endsWith('.openmusic')) throw new Error('只能删除已登记的 .openmusic 作品目录');
    const original = await lstat(directory);
    if (!original.isDirectory() || original.isSymbolicLink()) throw new Error('作品目录无效或为符号链接，未执行删除');
    for (const name of ['project.json', 'project.sqlite']) {
      const file = await lstat(join(directory, name));
      if (!file.isFile() || file.isSymbolicLink()) throw new Error('作品清单或数据库无效，未执行删除');
    }
    const manifest = JSON.parse(await readFile(join(directory, 'project.json'), 'utf8')) as { id?: string };
    if (manifest.id !== id) throw new Error('作品身份不匹配，未执行删除');
    const opened = this.open.get(id);
    if (opened) { opened.close(); this.open.delete(id); }
    this.db.prepare('DELETE FROM project_summaries WHERE id=?').run(id);
    // Reopen read-only to verify the actual file, even if an earlier cached
    // connection referred to a file that was subsequently replaced externally.
    const check = new Database(join(directory, 'project.sqlite'), { readonly: true, fileMustExist: true });
    try {
      const record = check.prepare("SELECT value FROM records WHERE kind='project' AND id='current'").get() as { value: string } | undefined;
      if (!record || (JSON.parse(record.value) as { id?: string }).id !== id)
        throw new Error('作品数据库身份不匹配，未执行删除');
    } finally { check.close(); }
    const current = await lstat(directory);
    if (current.isSymbolicLink() || !current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino)
      throw new Error('作品目录已变化，请刷新后重试');
    await trash(directory);
    try {
      await lstat(directory);
      throw new Error('作品尚未移入系统废纸篓，请重试');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    try {
      this.db.transaction(() => {
        this.db.prepare('DELETE FROM projects WHERE id=?').run(id);
        const seed = this.welcomeState();
        if (!seed || seed.state === 'skipped' || seed.project.id === id)
          this.saveWelcomeState({ state: 'skipped' });
      })();
    } catch (error) {
      throw new Error('作品已移入系统废纸篓，但索引清理失败；可从废纸篓恢复作品后重试。', { cause: error });
    }
    this.unavailable.delete(id);
    this.discoveredDirectories.delete(directory);
    return true;
  }
  event(input: Omit<AppEvent, 'seq'>) {
    const id = randomUUID();
    const store = input.projectId ? this.open.get(input.projectId) : undefined;
    this.flushOutbox(store);
    // The project database is independent of catalog.sqlite. Keep failed
    // notifications next to authoritative data so they survive a restart.
    try { store?.put('event-outbox', id, input); } catch { this.warnEvents(); }
    let seq = 0;
    try {
      seq = this.persistEvent(id, input);
      try { store?.delete('event-outbox', id); } catch { /* Receipt makes replay idempotent. */ }
    } catch { this.warnEvents(true); }
    const event = { ...input, seq };
    this.publish(event);
    return event;
  }
  private publish(event: AppEvent) { try { this.emit(event); } catch { /* Reconnect reads authoritative project state and durable events. */ } }
  private warnEvents(repeat = false) {
    if (this.eventWarning && !repeat) return;
    this.eventWarning = true;
    this.publish({ seq: 0, type: 'backend', payload: { status: 'event-journal-warning', message: '作品已保存，但通知记录暂时无法写入。可以继续操作；恢复后会自动补记，重新打开作品可读取最新内容。' } });
  }
  private persistEvent(id: string, input: Omit<AppEvent, 'seq'>) {
    this.db.prepare('INSERT OR IGNORE INTO events(value,event_id) VALUES(?,?)').run(JSON.stringify(input), id);
    return (this.db.prepare('SELECT seq FROM events WHERE event_id=?').get(id) as { seq: number }).seq;
  }
  private flushOutbox(store?: ProjectStore) {
    if (!store) return;
    let recovered = false;
    let pending: Array<{ id: string; value: string }>;
    try { pending = store.db.prepare("SELECT id,value FROM records WHERE kind='event-outbox' ORDER BY rowid").all() as Array<{ id: string; value: string }>; }
    catch { this.warnEvents(); return; }
    for (const { id, value } of pending) {
      try { const input = JSON.parse(value) as Omit<AppEvent, 'seq'>; const seq = this.persistEvent(id, input); store.delete('event-outbox', id); this.publish({ ...input, seq }); recovered = true; }
      catch { this.warnEvents(); return; }
    }
    if (recovered && this.eventWarning) { this.eventWarning = false; this.publish({ seq: 0, type: 'backend', payload: { status: 'event-journal-recovered', message: '通知记录已恢复，作品内容已同步。' } }); }
  }
  eventCursor() {
    return (this.db.prepare('SELECT coalesce(MAX(seq),0) AS seq FROM events').get() as { seq: number }).seq;
  }
  events(after: number): AppEvent[] {
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('事件游标无效');
    for (const store of this.open.values()) this.flushOutbox(store);
    return (this.db.prepare('SELECT seq,value FROM events WHERE seq>? ORDER BY seq LIMIT ?').all(after, EVENT_PAGE_SIZE) as Array<{ seq: number; value: string }>).map(row => ({ ...JSON.parse(row.value), seq: row.seq }));
  }
  close() { for (const [id, store] of this.open) this.release(id, store); this.db.close(); }
}

export function artifactFilename(value: string) {
  if (basename(value) !== value || !/^[\w.-]+$/.test(value)) throw new Error('产物文件名无效');
  return value;
}

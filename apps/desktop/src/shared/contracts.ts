import type { SongDocument } from '@local-score/engine/model';
import type { DocumentIdentity, ScoreSelection } from '@local-score/engine';
import type { ModelSettings, ModelRole } from '@local-score/music-generation/model';

export interface ProviderProfile {
  id: string; name: string; provider: ModelSettings['provider']; model: string;
  baseURL?: string; outputMode: ModelSettings['mode'];
  roleProfiles?: Partial<Record<ModelRole, string>>;
  hasKey: boolean; keyStorage: 'encrypted' | 'session' | 'none';
}
export type ProviderInput = Omit<ProviderProfile, 'hasKey' | 'keyStorage'> & { apiKey?: string; rememberKey?: boolean };
export interface ResolvedProvider { profile: ProviderProfile; models: Record<ModelRole, ModelSettings> }
export type ProviderTestKind = 'connection' | 'score';
export interface ProviderTestResult { ok: boolean; message: string }
export interface ProviderTestTarget { kind: ProviderTestKind; model: ModelSettings }
export interface ModelListInput { id: string; provider: ProviderProfile['provider']; baseURL: string; apiKey?: string }
export type ModelListResult = { models: string[] } | { error: 'auth' | 'timeout' | 'rateLimit' | 'unsupported' | 'unavailable' | 'tooLarge' };
export interface MusicServiceProfile {
  baseURL: string;
  hasKey: boolean;
  keyStorage: 'encrypted' | 'session' | 'none';
}
export interface MusicServiceInput { baseURL: string; apiKey?: string; rememberKey?: boolean }
export interface ResolvedMusicService { baseURL: string; apiKey: string }
export interface MusicRunInput { projectId: string; requestId: string; baseURL: string; style: string; lyrics: string }
export type MusicRunStatus = 'submitting' | 'submission-unknown' | 'queued' | 'running' | 'cancel-requested'
  | 'downloading' | 'ready' | 'failed' | 'cancelled' | 'expired' | 'disconnected';
export interface AudioAsset {
  id: string;
  projectId: string;
  runId: string;
  format: 'flac' | 'abc';
  name: string;
  path: string;
  bytes: number;
  sha256: string;
  durationSeconds?: number;
  createdAt: string;
}
export interface MusicLyricLine { text: string; startMs?: number; endMs?: number }
export interface MusicLyrics { lyrics: string; lines?: MusicLyricLine[] }
export interface MusicRun {
  id: string;
  projectId: string;
  style: string;
  lyrics: string;
  baseURL: string;
  seed: number;
  status: MusicRunStatus;
  stage?: string;
  remoteId?: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
  truncated?: boolean;
  audio?: AudioAsset;
  score?: AudioAsset;
  scoreError?: string;
  scoreRevisionId?: string;
}
export interface MusicPage { runs: MusicRun[]; preferredAudioId?: string; preferredRun?: MusicRun; nextCursor?: string }
export type TemplateId = 'piano' | 'guitar' | 'band';
export interface Project { id: string; title: string; directory: string; createdAt: string; updatedAt: string; currentRevisionId?: string; constraints: string; template: TemplateId; builtinDemo?: string; origin?: 'json' | 'gp' | 'abc' | 'copy' }
export interface ScoreSnapshot { song: SongDocument; identity?: DocumentIdentity; editorRevision: number; selection?: ScoreSelection }
export const MAX_PASSAGE_MEASURES = 1024;
export const MAX_CONTEXT_PASSAGES = 8;
export const MAX_CONTEXT_LABEL = 200;
export const DYNAMICS_SHIFTS = [-2, -1, 1, 2] as const;
export type DynamicsShift = typeof DYNAMICS_SHIFTS[number];
export interface ScorePassage { partId: string; measureIds: string[] }
export interface ScoreRevision extends ScoreSnapshot {
  id: string; projectId: string; parentId?: string; createdAt: string;
  hash: string; source: 'import' | 'manual' | 'generation' | 'ai-edit' | 'restore' | 'song';
  /** Song version holding the original ABC, lyrics and reference recording. */
  musicRunId?: string;
  status: 'candidate' | 'accepted' | 'discarded'; summary: string;
  changedMeasures?: number[]; changedPassages?: ScorePassage[]; runId?: string;
  /** Non-structural local edit. Part, measure and note IDs survive intact. */
  dynamicsShift?: DynamicsShift;
}
export interface Conversation { id: string; projectId: string; title: string; createdAt: string }
/** A durable reference to complete measures in one saved score revision. */
export interface ScoreContextAttachment extends ScorePassage {
  id: string; revisionId: string; documentHash: string;
  label: string; startMeasure: number; endMeasure: number;
}
export interface ComposerExecution {
  profileId?: string; durationSeconds: number; difficulty: 'beginner' | 'intermediate' | 'advanced'; maxCalls: number;
  instruments?: string[]; styleId?: string;
  editScope?: 'passages' | 'whole';
  scopeEnabled?: boolean; scope?: { partId: string; measureIds: string[] };
}
export interface ComposerDraft { id: string; prompt: string; kind: 'compose' | 'edit' | 'ask'; version?: 2; execution?: ComposerExecution; context?: ScoreContextAttachment[] }
export interface Message { id: string; projectId: string; conversationId?: string; role: 'user' | 'assistant'; text: string; createdAt: string; runId?: string; revisionId?: string; context?: ScoreContextAttachment[] }
export interface Run {
  id: string; projectId: string; kind: 'compose' | 'edit' | 'ask'; profileId: string;
  conversationId?: string;
  modelSnapshot?: Record<ModelRole, Omit<ModelSettings, 'apiKey'>>;
  baseRevisionId?: string; prompt: string; status: 'created' | 'running' | 'completed' | 'cancelled' | 'interrupted' | 'failed';
  stage: string; createdAt: string; updatedAt: string; error?: string; candidateRevisionId?: string;
  usage: { calls: number; inputTokens: number; outputTokens: number }; maxCalls: number;
  composition?: { instruments: string[]; styleId?: string; durationSeconds: number; difficulty: 'easy' | 'intermediate' | 'advanced' };
}
export interface MixSettings {
  tracks: Array<{ partId: number; volume: number; muted: boolean; solo: boolean }>;
  soundfont?: { name: string; sf2Url: string; gain?: number; sha256?: string };
  trackSoundfonts?: Record<number, { name: string; sf2Url: string; gain?: number; sha256?: string; bank?: number; program?: number }>;
}
export interface ArtifactCredits { filename: string; sha256: string; bytes: number }
export interface Artifact { id: string; projectId: string; revisionId: string; format: ExportFormat; name: string; createdAt: string; sha256: string; path: string; mix?: MixSettings; warnings?: string[]; credits?: ArtifactCredits }
export interface ArtifactFileInfo {
  path: string;
  name: string;
  format: ExportFormat;
  wav?: { credits: string; bytes: number; sha256: string };
}
export type ExportFormat = 'json' | 'gp' | 'mid' | 'wav';
export type ScoreRevisionSummary = Omit<ScoreRevision, keyof ScoreSnapshot> & { overview?: { tracks: number; measures: number } };
export type WorkspaceCollection = 'revisions' | 'candidates' | 'messages' | 'runs' | 'artifacts';
export interface WorkspacePage { revisions?: ScoreRevisionSummary[]; candidates?: ScoreRevisionSummary[]; messages?: Message[]; runs?: Run[]; artifacts?: Artifact[]; nextCursor?: string }
export interface ProjectDetail {
  /** Journal watermark for compact workspace loads, independent of the persisted score. */
  eventCursor?: number;
  project: Project; revisions: ScoreRevision[]; revisionSummaries?: ScoreRevisionSummary[]; messages: Message[]; runs: Run[]; artifacts: Artifact[]; pages?: Partial<Record<WorkspaceCollection, { nextCursor?: string }>>; conversations?: Conversation[]; composerDraft?: ComposerDraft; recording?: Pick<AudioAsset, 'id' | 'runId' | 'durationSeconds'> }
export interface RunInput {
  projectId: string; profileId: string; kind: 'compose' | 'edit' | 'ask'; prompt: string; draftId?: string;
  baseRevisionId?: string; snapshot?: ScoreSnapshot;
  context?: ScoreContextAttachment[];
  scope?: { partIds: string[]; measureIds: string[] };
  durationSeconds?: number; instruments?: string[]; styleId?: string; difficulty?: 'beginner' | 'intermediate' | 'advanced'; maxCalls?: number;
}
export interface AppSettings { projectsDirectory: string; projectsDirectoryError?: string; theme: 'system' | 'light' | 'dark'; language: 'zh-CN' | 'en' }
export interface AppWindowState { platform: 'darwin' | 'win32' | 'linux' | 'other'; focused: boolean; fullScreen: boolean; maximized: boolean }
export interface AppUpdateState {
  backgroundDownload?: boolean;
  phase: 'disabled' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'installing' | 'error';
  currentVersion: string;
  availableVersion?: string;
  releaseNotes?: string;
  mode: 'automatic' | 'manual' | 'disabled';
  reason?: 'development' | 'unconfigured' | 'unsigned-mac' | 'unsupported-package';
  releasesUrl?: string;
  progress?: { percent: number; transferred: number; total: number; bytesPerSecond: number };
  error?: string;
  revision: number;
}
export const EVENT_PAGE_SIZE = 1000;
export interface AppEvent { seq: number; projectId?: string; runId?: string; type: 'run' | 'music' | 'project' | 'backend' | 'export' | 'window' | 'command' | 'update'; payload: unknown }
export interface ApiMap {
  'window.getState': { input: void; output: AppWindowState };
  'updates.getState': { input: void; output: AppUpdateState };
  'updates.check': { input: void; output: AppUpdateState };
  'updates.download': { input: string | void; output: AppUpdateState };
  'updates.install': { input: void; output: AppUpdateState };
  'updates.openRelease': { input: string | void; output: void };
  'projects.list': { input: void; output: Project[] };
  'projects.welcome': { input: { explicit?: boolean } | void; output: ProjectDetail | null };
  'projects.create': { input: { title: string; template: TemplateId; constraints?: string; compact?: boolean }; output: ProjectDetail };
  'projects.duplicate': { input: { projectId: string; title: string }; output: Project };
  'projects.open': { input: { projectId: string; compact?: boolean; activate?: true }; output: ProjectDetail };
  'projects.page': { input: { projectId: string; collection: WorkspaceCollection; cursor?: string; limit?: number; query?: string; source?: string; format?: string }; output: WorkspacePage };
  'projects.import': { input: { projectId?: string }; output: ProjectDetail | null };
  'projects.update': { input: { projectId: string; title?: string; constraints?: string }; output: Project };
  'projects.delete': { input: { projectId: string }; output: void };
  'drafts.save': { input: { projectId: string; draft: ComposerDraft }; output: ComposerDraft };
  'conversations.list': { input: { projectId: string }; output: Conversation[] };
  'conversations.messages': { input: { projectId: string; conversationId: string }; output: Message[] };
  'revisions.get': { input: { projectId: string; revisionId: string }; output: ScoreRevision };
  'revisions.adjustDynamics': { input: { projectId: string; passage: ScoreContextAttachment; steps: DynamicsShift }; output: ScoreRevision };
  'revisions.adopt': { input: { projectId: string; revisionId: string; expectedCurrentRevisionId?: string; allowStaleBase?: boolean }; output: ScoreRevision };
  'revisions.discard': { input: { projectId: string; revisionId: string }; output: void };
  'revisions.restore': { input: { projectId: string; revisionId: string; expectedCurrentRevisionId?: string }; output: ScoreRevision };
  'runs.create': { input: RunInput; output: Run };
  'runs.request': { input: { projectId: string; runId: string }; output: { run: Run; message: Message } | null };
  'runs.cancel': { input: { projectId: string; runId: string }; output: Run };
  'runs.resume': { input: { projectId: string; runId: string }; output: Run };
  'runs.events': { input: { after: number }; output: AppEvent[] };
  'providers.list': { input: void; output: ProviderProfile[] };
  'providers.save': { input: ProviderInput; output: ProviderProfile };
  'providers.remove': { input: { id: string }; output: void };
  'providers.test': { input: { draft: ProviderInput; kind: ProviderTestKind }; output: ProviderTestResult };
  'providers.listModels': { input: ModelListInput; output: ModelListResult };
  'musicService.get': { input: void; output: MusicServiceProfile | null };
  'musicService.save': { input: MusicServiceInput; output: MusicServiceProfile };
  'musicService.test': { input: void; output: { ok: boolean; message: string } };
  'music.list': { input: { projectId: string; cursor?: string; limit?: number }; output: MusicPage };
  'music.create': { input: MusicRunInput; output: MusicRun };
  'music.get': { input: { projectId: string; runId: string }; output: MusicRun };
  'music.createScore': { input: { projectId: string; runId: string }; output: ScoreRevision };
  'music.resume': { input: { projectId: string; runId: string }; output: MusicRun };
  'music.cancel': { input: { projectId: string; runId: string }; output: MusicRun };
  'music.prefer': { input: { projectId: string; assetId: string }; output: void };
  'music.lyrics.get': { input: { projectId: string; assetId: string }; output: MusicLyrics };
  'music.lyrics.save': { input: { projectId: string; assetId: string; lines: MusicLyricLine[] }; output: MusicLyrics };
  'music.preview': { input: { projectId: string; assetId: string }; output: string };
  'music.clearPreview': { input: { projectId: string; leave?: true }; output: void };
  'music.saveAs': { input: { projectId: string; assetId: string }; output: boolean };
  'exports.create': { input: { projectId: string; revisionId: string; format: ExportFormat; mix?: MixSettings }; output: Artifact };
  'exports.saveAs': { input: { projectId: string; artifactId: string }; output: boolean };
  'settings.get': { input: void; output: AppSettings };
  'settings.flushLocalStorage': { input: void; output: void };
  'settings.update': { input: Partial<Pick<AppSettings, 'theme' | 'language'>>; output: AppSettings };
  'settings.chooseDirectory': { input: void; output: AppSettings };
}
export type ApiMethod = keyof ApiMap;
export interface OpenMusicBridge {
  invoke<K extends ApiMethod>(method: K, input: ApiMap[K]['input']): Promise<ApiMap[K]['output']>;
  subscribe(listener: (event: AppEvent) => void): () => void;
  onBeforeClose(handler: (purpose?: 'update') => Promise<void>): () => void;
}
// Commands reaching the local service still pass through the main process.
// A new API must explicitly select its destination.
const routes = {
  'window.getState': 'main',
  'updates.getState': 'main',
  'updates.check': 'main',
  'updates.download': 'main',
  'updates.install': 'main',
  'updates.openRelease': 'main',
  'projects.list': 'backend',
  'projects.welcome': 'backend',
  'projects.create': 'backend',
  'projects.duplicate': 'backend',
  'projects.open': 'backend',
  'projects.page': 'backend',
  'projects.import': 'main',
  'projects.update': 'backend',
  'projects.delete': 'backend',
  'drafts.save': 'backend',
  'conversations.list': 'backend',
  'conversations.messages': 'backend',
  'revisions.get': 'backend',
  'revisions.adjustDynamics': 'backend',
  'revisions.adopt': 'backend',
  'revisions.discard': 'backend',
  'revisions.restore': 'backend',
  'runs.create': 'backend',
  'runs.request': 'backend',
  'runs.cancel': 'backend',
  'runs.resume': 'backend',
  'runs.events': 'backend',
  'providers.list': 'main',
  'providers.save': 'main',
  'providers.remove': 'main',
  'providers.test': 'main',
  'providers.listModels': 'main',
  'musicService.get': 'main',
  'musicService.save': 'main',
  'musicService.test': 'main',
  'music.list': 'backend',
  'music.create': 'backend',
  'music.get': 'backend',
  'music.createScore': 'backend',
  'music.resume': 'backend',
  'music.cancel': 'backend',
  'music.prefer': 'backend',
  'music.lyrics.get': 'backend',
  'music.lyrics.save': 'backend',
  'music.preview': 'main',
  'music.clearPreview': 'main',
  'music.saveAs': 'main',
  'exports.create': 'backend',
  'exports.saveAs': 'main',
  'settings.get': 'main',
  'settings.flushLocalStorage': 'main',
  'settings.update': 'main',
  'settings.chooseDirectory': 'main',
} as const satisfies Record<ApiMethod, 'main' | 'backend'>;
export type BackendMethod = { [K in ApiMethod]: typeof routes[K] extends 'backend' ? K : never }[ApiMethod];
export const API_METHODS: readonly ApiMethod[] = Object.keys(routes) as ApiMethod[];
export function isApiMethod(method: unknown): method is ApiMethod {
  return typeof method === 'string' && Object.hasOwn(routes, method);
}
export function isBackendMethod(method: unknown): method is BackendMethod {
  return isApiMethod(method) && routes[method] === 'backend';
}
declare global { interface Window { openMusic: OpenMusicBridge } }

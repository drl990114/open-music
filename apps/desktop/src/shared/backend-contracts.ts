import type { ApiMap, ArtifactFileInfo, BackendMethod, ModelListInput, ModelListResult, ProjectDetail, ProviderTestResult, ProviderTestTarget } from './contracts';
import type { ProjectsDirectoryState } from './workspace-paths';

export interface MusicFileInfo {
  path: string;
  name: string;
  format: 'flac' | 'abc';
  bytes: number;
  sha256: string;
  identity: { dev: number; ino: number; mtimeMs: number };
}

// These commands are private to the Electron utility process.
export interface InternalCommands {
  __importFile: { input: { projectId?: string; name: string; bytes: Uint8Array; compact?: boolean }; output: ProjectDetail };
  __artifactInfo: { input: ApiMap['exports.saveAs']['input']; output: ArtifactFileInfo };
  __musicAssetInfo: { input: ApiMap['music.preview']['input']; output: MusicFileInfo };
  __setProjectsDirectory: { input: string; output: ProjectsDirectoryState };
  __restoreProjectsDirectory: { input: ProjectsDirectoryState; output: void };
  __directoryStatus: { input: void; output: string | undefined };
  __testProvider: { input: ProviderTestTarget; output: ProviderTestResult };
  __listModels: { input: Omit<ModelListInput, 'id'>; output: ModelListResult };
  __testMusicService: { input: void; output: ApiMap['musicService.test']['output'] };
  __close: { input: void; output: void };
}
export type BackendCommands = InternalCommands & Pick<ApiMap, BackendMethod>;
export type BackendRequest = {
  [K in keyof BackendCommands]: { type: 'request'; id: string; method: K; input: BackendCommands[K]['input'] };
}[keyof BackendCommands];

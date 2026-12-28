export interface ReleaseIdentity { tag: string; version: string; prerelease: boolean }
export interface ReleaseMetadata extends ReleaseIdentity { repository: string; sha: string }
export interface ReleaseDirectories { tag: string; releaseDirectory: string; assetsDirectory: string; updateRepository?: string }
export interface ElectronReleaseDistribution { version: string; checksums: Record<string, string> }
export function parseReleaseTag(tag: unknown): ReleaseIdentity;
export function readReleaseNotes(changelogPath: string, version: string): Promise<string>;
export function validateReleaseMetadata(input: {
  tag: unknown; repository: unknown; packageVersion: unknown; lockfileVersion: unknown; lockPackageVersion: unknown; sha: unknown; tagSha: unknown;
}): ReleaseMetadata;
export function updateChannel(tag: string): string;
export function updateManifestName(tag: string, platform: string): string;
export function expectedReleaseAssets(tag: string, target?: { platform: string; arch: string }, updates?: boolean, sparkle?: boolean): string[];
export function prepareBuilderConfig(input: { repository: string; updateRepository?: string; tag?: string; build: Record<string, unknown>; outputPath: string; electron?: ElectronReleaseDistribution; releaseNotes?: string; signingEnabled?: boolean; notarizationEnabled?: boolean; windowsSigningEnabled?: boolean; sparklePublicKey?: string; platform?: string; arch?: string }): Promise<Record<string, unknown>>;
export function validateUpdateManifest(input: { tag: string; platform: string; manifestPaths: string[]; files: Map<string, string>; expectedInstallers: string[] }): Promise<Record<string, unknown>>;
export function stageReleaseAssets(input: ReleaseDirectories & { platform: string; arch: string }): Promise<string[]>;
export function collectReleaseAssets(input: ReleaseDirectories): Promise<string[]>;
export function main(argv?: string[], options?: {
  cwd?: string; env?: Record<string, string | undefined>; readGitCommit?: (cwd: string, ref: string) => string;
}): Promise<ReleaseMetadata | string[]>;

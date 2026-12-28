export interface ReleaseRepository { owner: string; repo: string }
export interface ReleaseRecord {
  id: number;
  tag_name: string;
  target_commitish: string;
  draft: boolean;
  html_url: string;
  body?: string | null;
}
export interface ReleaseAsset { id: number; name: string; size: number; state: string; digest?: string | null }
type ReleaseId = ReleaseRepository & { release_id: number };
type Page = { per_page: number; page: number };
export interface ReleaseClient {
  rest: { repos: {
    get(input: ReleaseRepository): Promise<{ data: { private: boolean; visibility?: string } }>;
    getCommit(input: ReleaseRepository & { ref: string }): Promise<{ data: { sha: string } }>;
    getReleaseByTag(input: ReleaseRepository & { tag: string }): Promise<{ data: ReleaseRecord }>;
    listReleases(input: ReleaseRepository & Page): Promise<{ data: ReleaseRecord[] }>;
    getRelease(input: ReleaseId): Promise<{ data: ReleaseRecord }>;
    createRelease(input: ReleaseRepository & {
      tag_name: string; name: string; draft: true;
      prerelease: boolean; generate_release_notes: boolean; body: string;
    }): Promise<{ data: ReleaseRecord }>;
    listReleaseAssets(input: ReleaseId & Page): Promise<{ data: ReleaseAsset[] }>;
    deleteReleaseAsset(input: ReleaseRepository & { asset_id: number }): Promise<unknown>;
    uploadReleaseAsset(input: ReleaseId & {
      name: string; data: Buffer; headers: { 'content-type': string; 'content-length': number };
    }): Promise<unknown>;
    updateRelease(input: ReleaseId & {
      draft: false; prerelease: boolean; make_latest: 'false' | 'legacy'; body: string;
    }): Promise<{ data: ReleaseRecord }>;
  } };
}
export interface PublishReleaseInput {
  github: ReleaseClient;
  sourceGithub?: ReleaseClient;
  repository: ReleaseRepository;
  sourceRepository?: ReleaseRepository;
  updateRepository?: string;
  sparklePublicKey?: string;
  commitNotes?: string;
  updateNotes?: string;
  tag: string;
  version: string;
  prerelease: boolean;
  sha: string;
  assetsDirectory: string;
  signing?: { mac?: boolean; windows?: boolean; macNotarized?: boolean };
}
export function publishRelease(input: PublishReleaseInput): Promise<{ releaseId: number; url: string; alreadyPublished: boolean }>;

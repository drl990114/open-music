interface SparkleFeedOptions {
  tag: string;
  arch: string;
  repository: string;
  publicKey: string;
  archivePath: string;
  outputPath: string;
  releaseNotes: string;
  downloadBaseUrl?: string;
}

export function sparkleFeedName(arch: string): string;
export function validateSparklePublicKey(publicKey: unknown): string;
export function writeSparkleFeed(options: SparkleFeedOptions & { privateKey: string }): Promise<void>;
export function verifySparkleFeed(options: SparkleFeedOptions): Promise<void>;

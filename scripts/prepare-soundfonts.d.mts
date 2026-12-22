export function matchesAsset(path: string, bytes: number, sha256: string): Promise<boolean>;
/** Returns true when verified chunks were assembled, false for a verified existing bank. */
export function prepareSoundfont(options: { manifestPath: string; outputPath: string }): Promise<boolean>;

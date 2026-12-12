import { posix, win32 } from 'node:path';

export interface ProjectsDirectoryState { directory: string; error?: string }

/** Normalize a directory without ever resolving it against the process cwd. */
export function requireAbsoluteDirectory(directory: string, platform: NodeJS.Platform = process.platform): string {
  const invalid = () => new Error('目录必须是有效的绝对路径');
  if (typeof directory !== 'string' || !directory.trim() || directory.includes('\0')) throw invalid();
  const paths = platform === 'win32' ? win32 : posix;
  if (!paths.isAbsolute(directory)) throw invalid();
  const normalized = paths.normalize(directory);
  if (platform === 'win32') {
    // A rooted path such as \Music still depends on the current drive. Accept
    // only drive-qualified paths or complete UNC shares, including long paths.
    const drive = /^[a-z]:\\/i.test(normalized);
    const extended = normalized.startsWith('\\\\?\\');
    const unc = extended
      ? /^\\\\\?\\(?:[a-z]:\\|UNC\\[^\\]+\\[^\\]+(?:\\|$))/i.test(normalized)
      : /^\\\\[^\\]+\\[^\\]+(?:\\|$)/.test(normalized) && !normalized.startsWith('\\\\.\\');
    if (!drive && !unc) throw invalid();
  }
  return normalized;
}

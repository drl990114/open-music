import { isAbsolute, relative, resolve, sep } from 'node:path';
import { realpath } from 'node:fs/promises';
export function isTrustedRenderer(url: string, developmentURL?: string): boolean {
  try {
    const target = new URL(url);
    if (developmentURL) return target.origin === new URL(developmentURL).origin;
    return target.protocol === 'openmusic:' && target.hostname === 'app';
  } catch { return false; }
}
export function isWithin(root: string, file: string): boolean {
  const path = relative(resolve(root), resolve(file));
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}
export async function resolveAsset(root: string, pathname: string): Promise<string> {
  const decoded = decodeURIComponent(pathname);
  if (decoded.includes('\0') || decoded.includes('\\')) throw new Error('Invalid resource path');
  const candidate = resolve(root, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  if (!isWithin(root, candidate)) throw new Error('Invalid resource path');
  const [realRoot, realFile] = await Promise.all([realpath(root), realpath(candidate)]);
  if (!isWithin(realRoot, realFile)) throw new Error('Resource escapes its directory');
  return realFile;
}
export function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : '操作失败';
  return message.replace(/Bearer\s+[^\s,;]+/gi, '[已隐藏凭据]').replace(/(?:api[_-]?key|authorization)[=: ]+[^\s,;]+/gi, '[已隐藏凭据]').replace(/sk-[\w-]+/g, '[已隐藏凭据]').slice(0, 1200);
}

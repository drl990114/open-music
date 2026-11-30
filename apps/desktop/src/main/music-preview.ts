import { randomBytes } from 'node:crypto';
import { constants, type ReadStream, type Stats } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { isTrustedRenderer } from './security';

export const MUSIC_PREVIEW_PATH = '/__music/';
export const MUSIC_FILE_READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export interface MusicFileInfo {
  path: string;
  name: string;
  format: 'flac' | 'abc';
  bytes: number;
  sha256: string;
  identity: { dev: number; ino: number; mtimeMs: number };
}

type PreviewGrant = Pick<MusicFileInfo, 'path' | 'bytes' | 'identity'> & { token: string };

export function matchesMusicFile(stat: Stats, expected: Pick<MusicFileInfo, 'bytes' | 'identity'>) {
  return stat.isFile() && stat.size === expected.bytes && stat.dev === expected.identity.dev && stat.ino === expected.identity.ino && stat.mtimeMs === expected.identity.mtimeMs;
}

function parseByteRange(value: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/i.exec(value);
  if (!match || !match[1] && !match[2]) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  if (!match[1]) return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : null;
  const end = match[2] ? Math.min(last, size - 1) : size - 1;
  return first <= end ? { start: first, end } : null;
}

/** A renderer can play only the current project's most recently authorized audio file. */
export class MusicPreview {
  private grant?: PreviewGrant;
  private sequence = 0;
  private streams = new Set<ReadStream>();
  private pending = new Set<Promise<Response>>();
  private projectId?: string;
  private readonly developmentOrigin?: string;

  constructor(developmentURL?: string) {
    if (developmentURL) this.developmentOrigin = new URL(developmentURL).origin;
  }

  get project() { return this.projectId; }

  activate(projectId?: string) {
    if (projectId === this.projectId) return;
    this.revoke();
    this.projectId = projectId;
  }

  clear(projectId: string, leave = false) {
    if (projectId !== this.projectId) return;
    this.revoke();
    if (leave) this.projectId = undefined;
  }

  private revoke() {
    this.sequence++;
    this.grant = undefined;
    for (const stream of this.streams) stream.destroy();
  }

  async waitForReads() {
    const closing = [...this.streams].map(stream => new Promise<void>(resolve => { stream.once('close', resolve); }));
    await Promise.allSettled([...closing, ...this.pending]);
  }

  async authorize(projectId: string, lookup: () => Promise<MusicFileInfo>) {
    if (projectId !== this.projectId) throw new Error('请先打开音频所属作品');
    this.revoke();
    const sequence = this.sequence;
    const info = await lookup();
    if (this.sequence !== sequence) throw new Error('试听已关闭或切换');
    if (info.format !== 'flac' || !Number.isSafeInteger(info.bytes) || info.bytes < 1) throw new Error('该产物不支持试听');
    const token = randomBytes(24).toString('hex');
    this.grant = { token, path: info.path, bytes: info.bytes, identity: info.identity };
    return `openmusic://app${MUSIC_PREVIEW_PATH}${token}`;
  }

  async serve(request: Request): Promise<Response> {
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const origin = request.headers.get('Origin');
    if (this.developmentOrigin) {
      headers.set('Vary', 'Origin, Referer');
      // Chromium's native media range requests can omit Origin. In that
      // case, require the development renderer's referrer and the active token.
      const referrer = request.headers.get('Referer') ?? request.referrer;
      const mediaRequest = origin === null && (request.method === 'GET' || request.method === 'HEAD')
        && isTrustedRenderer(referrer, this.developmentOrigin);
      if (origin !== this.developmentOrigin && !mediaRequest) return new Response(null, { status: 403, headers });
      headers.set('Access-Control-Allow-Origin', this.developmentOrigin);
      headers.set('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range');
    } else if (origin !== null && origin !== 'openmusic://app') {
      return new Response(null, { status: 403, headers });
    }

    const url = new URL(request.url);
    const grant = this.grant;
    if (!grant || url.protocol !== 'openmusic:' || url.host !== 'app' || url.username || url.password || url.search || url.hash || url.pathname !== `${MUSIC_PREVIEW_PATH}${grant.token}`) return new Response(null, { status: 404, headers });
    if (request.method === 'OPTIONS' && this.developmentOrigin) {
      headers.set('Access-Control-Allow-Methods', 'GET, HEAD');
      headers.set('Access-Control-Allow-Headers', 'Range');
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers });

    const range = request.method === 'GET' ? request.headers.get('Range') : null;
    const span = range === null ? { start: 0, end: grant.bytes - 1 } : parseByteRange(range, grant.bytes);
    headers.set('Accept-Ranges', 'bytes');
    if (!span) {
      headers.set('Content-Range', `bytes */${grant.bytes}`);
      return new Response(null, { status: 416, headers });
    }

    const reading = this.serveFile(request, headers, grant, span, range !== null);
    this.pending.add(reading);
    try { return await reading; }
    finally { this.pending.delete(reading); }
  }

  private async serveFile(request: Request, headers: Headers, grant: PreviewGrant, span: { start: number; end: number }, partial: boolean) {
    try {
      const file = await open(grant.path, MUSIC_FILE_READ_FLAGS);
      let handedOff = false;
      try {
        const stat = await file.stat();
        if (this.grant !== grant || request.signal.aborted || !matchesMusicFile(stat, grant)) return new Response(null, { status: 404, headers });
        headers.set('Content-Type', 'audio/flac');
        headers.set('Content-Length', String(span.end - span.start + 1));
        if (partial) headers.set('Content-Range', `bytes ${span.start}-${span.end}/${grant.bytes}`);
        if (request.method === 'HEAD') return new Response(null, { status: 200, headers });

        const stream = file.createReadStream({ ...span, signal: request.signal });
        this.streams.add(stream);
        stream.once('close', () => this.streams.delete(stream));
        const body = Readable.toWeb(stream, { strategy: { size: (chunk: Uint8Array) => chunk.byteLength, highWaterMark: 64 * 1024 } });
        handedOff = true;
        return new Response(body as ReadableStream<Uint8Array>, { status: partial ? 206 : 200, headers });
      } finally {
        if (!handedOff) await file.close();
      }
    } catch {
      return new Response(null, { status: 404, headers });
    }
  }
}

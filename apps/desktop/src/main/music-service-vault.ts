import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { MusicServiceProfile, ResolvedMusicService } from '../shared/contracts';
import { MUSIC_SERVICE_URL_MAX_LENGTH, normalizeMusicServiceURL } from '../shared/music-service';
import { atomicWrite, type SecretCipher } from './vault';

const baseURLSchema = z.string().trim().min(1).max(MUSIC_SERVICE_URL_MAX_LENGTH);
const inputSchema = z.object({
  baseURL: baseURLSchema,
  apiKey: z.string().trim().max(16384).regex(/^[\x20-\x7e]*$/).optional(),
  rememberKey: z.boolean().optional(),
}).strict();
const storedSchema = z.object({ version: z.literal(1), baseURL: baseURLSchema, encryptedKey: z.string().min(1).optional() }).strict();
type StoredMusicService = z.infer<typeof storedSchema>;

export class MusicServiceVault {
  private stored?: StoredMusicService;
  private sessionKey?: string;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly filename: string, private readonly cipher: SecretCipher) {}

  async load() {
    try {
      const stored = storedSchema.parse(JSON.parse(await readFile(this.filename, 'utf8')));
      this.stored = { ...stored, baseURL: normalizeMusicServiceURL(stored.baseURL) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  get(): MusicServiceProfile | null {
    if (!this.stored) return null;
    const keyStorage = this.sessionKey ? 'session' : this.stored.encryptedKey ? 'encrypted' : 'none';
    return { baseURL: this.stored.baseURL, hasKey: keyStorage !== 'none', keyStorage };
  }

  async save(input: unknown): Promise<MusicServiceProfile> {
    const { baseURL: inputURL, apiKey, rememberKey } = inputSchema.parse(input);
    const baseURL = normalizeMusicServiceURL(inputURL);
    const next = this.writes.then(async () => {
      const reuse = this.stored?.baseURL === baseURL;
      let sessionKey = reuse ? this.sessionKey : undefined;
      let encryptedKey = reuse ? this.stored?.encryptedKey : undefined;
      if (apiKey !== undefined) {
        sessionKey = undefined;
        encryptedKey = undefined;
        if (apiKey) {
          if (rememberKey && await this.cipher.available()) encryptedKey = Buffer.from(await this.cipher.encrypt(apiKey)).toString('base64');
          else sessionKey = apiKey;
        }
      }
      const stored: StoredMusicService = { version: 1, baseURL, encryptedKey };
      await atomicWrite(this.filename, stored);
      this.stored = stored;
      this.sessionKey = sessionKey;
      return this.get()!;
    });
    this.writes = next.catch(() => undefined);
    return next;
  }

  async resolve(): Promise<ResolvedMusicService> {
    await this.writes;
    const stored = this.stored;
    if (!stored) throw new Error('请先在设置中填写歌曲生成服务地址');
    let apiKey = this.sessionKey;
    if (!apiKey && stored.encryptedKey) {
      if (!await this.cipher.available()) throw new Error('系统密钥存储暂不可用，请解锁后重试或重新输入本次会话密钥');
      apiKey = await this.cipher.decrypt(Buffer.from(stored.encryptedKey, 'base64'));
    }
    if (!apiKey) throw new Error('请先填写歌曲生成服务的 API Key');
    return { baseURL: stored.baseURL, apiKey };
  }

  clearSessionKey() { this.sessionKey = undefined; }
}

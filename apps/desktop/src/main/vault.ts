import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ModelRole, ModelSettings } from '@local-score/music-generation/model';
import type { ProviderInput, ProviderProfile, ProviderTestTarget, ResolvedProvider } from '../shared/contracts';
import { modelRoles } from '../shared/model-readiness';
import { modelListBaseURL, requiresApiKey, sameCredentialTarget } from '../shared/provider-presets';

export interface SecretCipher {
  available(): Promise<boolean>;
  encrypt(value: string): Promise<Uint8Array>;
  decrypt(value: Uint8Array): Promise<string>;
}
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const provider = z.enum(['openai', 'anthropic', 'google', 'openai-compatible']);
const profileSchema = z.object({
  id, name: z.string().trim().min(1).max(100),
  provider,
  model: z.string().trim().min(1).max(200),
  baseURL: z.string().trim().max(2048).optional().transform(v => v || undefined).refine(value => {
    if (!value) return true;
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
  }, 'API 地址必须是无密码、查询参数和片段的 HTTP(S) 地址'),
  outputMode: z.enum(['schema', 'json']),
  roleProfiles: z.object({ planner: id.optional(), composer: id.optional(), reviewer: id.optional() }).strict().optional(),
  apiKey: z.string().max(16384).optional(), rememberKey: z.boolean().optional(),
}).strict().refine(v => v.provider !== 'openai-compatible' || !!v.baseURL, '兼容服务需要 API 地址');
const providerTestSchema = z.object({ draft: profileSchema, kind: z.enum(['connection', 'score']) }).strict();
const modelListSchema = z.object({
  id, provider, baseURL: z.string().trim().max(2048), apiKey: z.string().trim().max(16384).regex(/^\S*$/u).optional(),
}).strict();
interface StoredProfile { profile: Omit<ProviderProfile, 'hasKey' | 'keyStorage'>; encryptedKey?: string }

function modelSettings(profile: StoredProfile['profile'], apiKey?: string): ModelSettings {
  return { provider: profile.provider, model: profile.model, mode: profile.outputMode, baseURL: profile.baseURL, apiKey };
}

function requireKey(profile: StoredProfile['profile'], apiKey?: string): string | undefined {
  if (!apiKey && requiresApiKey(profile)) throw new Error('请先填写 API Key；仅会话保存的密钥在重启后需要重新输入');
  return apiKey;
}

export async function atomicWrite(filename: string, value: unknown): Promise<void> {
  await mkdir(dirname(filename), { recursive: true, mode: 0o700 });
  const temp = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
    await rename(temp, filename);
  } finally { await rm(temp, { force: true }); }
}

/** Only the main process owns this store. Public profiles never contain secrets. */
export class ProviderVault {
  private profiles = new Map<string, StoredProfile>();
  private sessions = new Map<string, string>();
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly filename: string, private readonly cipher: SecretCipher) {}
  async load() {
    try {
      const content = JSON.parse(await readFile(this.filename, 'utf8')) as { version: number; profiles: StoredProfile[] };
      if (content.version !== 1 || !Array.isArray(content.profiles)) throw new Error('模型配置文件版本不受支持');
      for (const entry of content.profiles) {
        const profile = profileSchema.parse(entry.profile);
        this.profiles.set(profile.id, { profile, encryptedKey: entry.encryptedKey });
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  private publicProfile(entry: StoredProfile): ProviderProfile {
    const session = this.sessions.has(entry.profile.id);
    return { ...entry.profile, hasKey: session || !!entry.encryptedKey, keyStorage: session ? 'session' : entry.encryptedKey ? 'encrypted' : 'none' };
  }
  list(): ProviderProfile[] { return [...this.profiles.values()].map(entry => this.publicProfile(entry)); }
  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.writes.then(operation);
    this.writes = next.catch(() => undefined);
    return next;
  }
  async save(input: ProviderInput): Promise<ProviderProfile> {
    const parsed = profileSchema.parse(input);
    return this.mutate(async () => {
    for (const reference of Object.values(parsed.roleProfiles ?? {})) {
      if (reference && reference !== parsed.id && !this.profiles.has(reference)) throw new Error('角色引用的模型配置不存在');
    }
    const { apiKey, rememberKey, ...profile } = parsed;
    const existing = this.profiles.get(profile.id);
    const reuseKey = existing && sameCredentialTarget(existing.profile, profile);
    const entry: StoredProfile = { profile, encryptedKey: reuseKey ? existing.encryptedKey : undefined };
    let sessionKey = reuseKey ? this.sessions.get(profile.id) : undefined;
    if (apiKey !== undefined) {
      sessionKey = undefined;
      delete entry.encryptedKey;
      if (apiKey) {
        if (rememberKey && await this.cipher.available()) entry.encryptedKey = Buffer.from(await this.cipher.encrypt(apiKey)).toString('base64');
        else sessionKey = apiKey;
      }
    }
    const next = new Map(this.profiles).set(profile.id, entry);
    await atomicWrite(this.filename, { version: 1, profiles: [...next.values()] });
    this.profiles = next;
    if (sessionKey) this.sessions.set(profile.id, sessionKey); else this.sessions.delete(profile.id);
    return this.publicProfile(entry);
    });
  }
  async remove(profileId: string) {
    id.parse(profileId);
    return this.mutate(async () => {
    if ([...this.profiles.values()].some(entry => entry.profile.id !== profileId && Object.values(entry.profile.roleProfiles ?? {}).includes(profileId))) throw new Error('其他模型配置仍在引用此配置');
    const next = new Map(this.profiles); next.delete(profileId);
    await atomicWrite(this.filename, { version: 1, profiles: [...next.values()] });
    this.profiles = next; this.sessions.delete(profileId);
    });
  }
  private async savedKey(entry: StoredProfile): Promise<string | undefined> {
    let apiKey = this.sessions.get(entry.profile.id);
    if (!apiKey && entry.encryptedKey) {
      if (!await this.cipher.available()) throw new Error('系统密钥存储暂不可用，请解锁后重试或重新输入本次会话密钥');
      apiKey = await this.cipher.decrypt(Buffer.from(entry.encryptedKey, 'base64'));
    }
    return apiKey;
  }
  async resolve(profileId: string, requiredRoles: readonly ModelRole[] = modelRoles): Promise<ResolvedProvider> {
    await this.writes;
    const entry = this.profiles.get(profileId);
    if (!entry) throw new Error('模型配置不存在');
    const models = {} as Record<ModelRole, ModelSettings>;
    const keys = new Map<string, Promise<string | undefined>>();
    await Promise.all(modelRoles.map(async role => {
      const target = this.profiles.get(entry.profile.roleProfiles?.[role] ?? profileId);
      if (!requiredRoles.includes(role)) {
        models[role] = modelSettings((target ?? entry).profile);
        return;
      }
      if (!target) throw new Error('模型配置不存在，请在设置中选择模型');
      const key = keys.get(target.profile.id) ?? this.savedKey(target);
      keys.set(target.profile.id, key);
      models[role] = modelSettings(target.profile, requireKey(target.profile, await key));
    }));
    return { profile: this.publicProfile(entry), models };
  }
  private async draftKey(draft: Pick<ProviderInput, 'id' | 'provider' | 'baseURL' | 'apiKey'>) {
    const key = draft.apiKey?.trim();
    if (key) return key;
    const existing = this.profiles.get(draft.id);
    return existing && sameCredentialTarget(existing.profile, draft) ? this.savedKey(existing) : undefined;
  }
  async resolveModelList(input: unknown) {
    const draft = modelListSchema.parse(input);
    const baseURL = modelListBaseURL(draft);
    if (!baseURL) throw new Error('获取模型列表需要有效的 HTTPS 地址，本机回环地址也可使用 HTTP');
    await this.writes;
    return { provider: draft.provider, baseURL, apiKey: await this.draftKey(draft) };
  }
  async resolveTest(input: unknown): Promise<ProviderTestTarget> {
    const { draft: profile, kind } = providerTestSchema.parse(input);
    await this.writes;
    const roleProfileId = kind === 'score' ? profile.roleProfiles?.composer : undefined;
    if (roleProfileId && roleProfileId !== profile.id) {
      const assigned = this.profiles.get(roleProfileId);
      if (!assigned) throw new Error('模型配置不存在，请在设置中选择模型');
      return { kind, model: modelSettings(assigned.profile, requireKey(assigned.profile, await this.savedKey(assigned))) };
    }
    return { kind, model: modelSettings(profile, requireKey(profile, await this.draftKey(profile))) };
  }
  clearSessionKeys() { this.sessions.clear(); }
}

import type { ProviderInput, ProviderProfile, ProviderTestKind } from '../shared/contracts';
import { inferProviderPreset, requiresApiKey, sameCredentialTarget } from '../shared/provider-presets';
import type { Translate } from './ui';

export type ProfileField = 'name' | 'model' | 'baseURL' | 'apiKey' | 'roleProfiles';
export type ProfileErrors = Partial<Record<ProfileField, string>>;

/** Give unnamed connections a readable label without replacing a custom name. */
export function withProfileName(form: ProviderInput, profiles: ProviderProfile[]): ProviderInput {
  const customName = form.name.trim();
  if (customName) return { ...form, name: customName };
  const base = `${inferProviderPreset(form).preset.label} · ${form.model.trim()}`;
  const existingNames = new Set(profiles.filter(profile => profile.id !== form.id).map(profile => profile.name));
  let name = base.slice(0, 100);
  let index = 2;
  while (existingNames.has(name)) {
    const suffix = ` (${index++})`;
    name = `${base.slice(0, 100 - suffix.length).trimEnd()}${suffix}`;
  }
  return { ...form, name };
}

export function profileFingerprint(form: ProviderInput): string {
  return JSON.stringify({ id: form.id, name: form.name.trim(), provider: form.provider, model: form.model.trim(),
    baseURL: form.baseURL?.trim() || '', outputMode: form.outputMode, apiKey: form.apiKey?.trim() || '', rememberKey: !!form.rememberKey,
    roles: (['planner', 'composer', 'reviewer'] as const).map(role => form.roleProfiles?.[role] === form.id ? '' : form.roleProfiles?.[role] || ''),
  });
}

/** Match the vault's input limits without importing main-process code. */
export function validateProfile(form: ProviderInput, profiles: ProviderProfile[], t: Translate, test?: ProviderTestKind): ProfileErrors {
  const errors: ProfileErrors = {};
  if (!form.name.trim() || form.name.trim().length > 100) errors.name = t('配置名称需为 1–100 个字符。', 'Use 1–100 characters for the profile name.');
  if (!form.model.trim() || form.model.trim().length > 200) errors.model = t('模型 ID 需为 1–200 个字符。', 'Use 1–200 characters for the model ID.');
  const address = form.baseURL?.trim();
  if (!address && form.provider === 'openai-compatible') errors.baseURL = t('兼容服务需要填写 API 地址。', 'Enter an API address for a compatible provider.');
  else if (address) {
    try {
      const url = new URL(address);
      if (address.length > 2048 || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    } catch { errors.baseURL = t('请输入 HTTP(S) 地址，不要包含密码、查询参数或片段。', 'Use an HTTP(S) address without credentials, query parameters or fragments.'); }
  }
  const roleIds = test === 'connection' ? [] : test === 'score' ? [form.roleProfiles?.composer] : Object.values(form.roleProfiles ?? {});
  if (roleIds.some(id => id && id !== form.id && !profiles.some(profile => profile.id === id))) errors.roleProfiles = t('部分角色引用的配置已不存在，请重新选择或使用当前配置。', 'A role refers to a missing profile. Choose another profile or use this one.');
  const saved = profiles.find(profile => profile.id === form.id);
  const storedKeyUsable = !!saved?.hasKey && sameCredentialTarget(saved, form);
  const key = form.apiKey?.trim();
  if (key && (/\s/.test(key) || key.length > 16384)) errors.apiKey = t('请只粘贴密钥本身，不要包含 Bearer 前缀、空格或换行。', 'Paste only the key, without a Bearer prefix, spaces or line breaks.');
  if (!test) {
    if (saved?.hasKey && !key && !storedKeyUsable && requiresApiKey(form)) errors.apiKey = t('服务商或 API 地址已更改，请重新输入对应服务的密钥，避免沿用原密钥。', 'The provider changed. Enter its key again before saving.');
    if (storedKeyUsable && !key && (form.rememberKey ?? false) !== (saved.keyStorage === 'encrypted')) errors.apiKey = t('更改密钥保存方式时，请重新输入密钥。', 'Enter the key again to change its storage.');
  } else {
    const composerId = test === 'score' ? form.roleProfiles?.composer : undefined;
    if (composerId && composerId !== form.id) {
      const composer = profiles.find(profile => profile.id === composerId);
      if (composer && requiresApiKey(composer) && !composer.hasKey) errors.roleProfiles = t('作曲模型缺少密钥。请在对应配置中补充，或使用当前配置。', 'The composer profile needs an API key. Add its key first or use this profile.');
    } else if (requiresApiKey(form) && !key && !storedKeyUsable && !errors.apiKey) {
      errors.apiKey = t('测试前请填写 API Key。你也可以先保存配置。', 'Enter an API key before testing. You can still save the profile without one.');
    }
  }
  return errors;
}

export function fromProfile(profile?: ProviderProfile): ProviderInput {
  return profile ? { id: profile.id, name: profile.name, provider: profile.provider, model: profile.model,
    baseURL: profile.baseURL, outputMode: profile.outputMode, roleProfiles: profile.roleProfiles,
    apiKey: '', rememberKey: profile.keyStorage === 'encrypted' } : {
    id: crypto.randomUUID(), name: '', provider: 'openai', model: '', outputMode: 'schema', apiKey: '', rememberKey: false,
  };
}

/** Copies settings only; secrets never leave the main process or enter the copy. */
export function duplicateProfile(profile: ProviderProfile, profiles: ProviderProfile[], t: Translate): ProviderInput {
  let index = 1;
  let name: string;
  do {
    const suffix = t(` 副本 ${index}`, ` copy ${index}`);
    name = `${profile.name.slice(0, 100 - suffix.length)}${suffix}`;
    index += 1;
  } while (profiles.some(item => item.name === name));
  return { ...fromProfile(profile), id: crypto.randomUUID(), name, apiKey: '', rememberKey: false,
    roleProfiles: Object.fromEntries(Object.entries(profile.roleProfiles ?? {}).filter(([, id]) => id !== profile.id)),
  };
}

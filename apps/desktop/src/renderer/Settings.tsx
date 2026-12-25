import { localizeDiagnostic, translatorFor } from '../shared/localization';
import { languageOptions } from '@local-score/player-ui/i18n';
import * as Tabs from '@radix-ui/react-tabs';
import { forwardRef, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Eye, EyeOff, FileMusic, FolderOpen, KeyRound, LoaderCircle, Music, PlugZap, Plus, RefreshCw, RotateCcw, Search, Settings2, Trash2, X } from 'lucide-react';
import type { AppSettings, ProviderInput, ProviderProfile, ProviderTestKind } from '../shared/contracts';
import { errorMessage } from './state';
import { duplicateProfile, fromProfile, profileFingerprint, validateProfile, withProfileName, type ProfileErrors, type ProfileField } from './settings-form';
import { inferProviderPreset, isLoopbackHost, modelListBaseURL, PROVIDER_PRESETS, requiresApiKey, requiresModelListKey, sameCredentialTarget } from '../shared/provider-presets';
import { Button, Checkbox, Dialog, SelectField, type Translate } from './ui';
import { Input } from './components/ui/input';
import { MusicServiceSettings, type MusicServiceSettingsHandle } from './MusicServiceSettings';
import { ProviderModelPicker, ProviderModelSelect } from './ProviderModelPicker';

const displayLanguages = languageOptions.map(([value, label]) => ({ value, label, lang: value }));
const usesCustomModel = (profile: ProviderInput, manualEntry = false) => {
  if (!profile.model) return false;
  const { preset, customEndpoint } = inferProviderPreset(profile);
  if (customEndpoint) return true;
  // A provider's live catalog may contain IDs absent from the bundled shortcuts.
  if (preset.modelList?.onOpen && !manualEntry) return false;
  return !preset.models.includes(profile.model);
};
type Operation = 'saving' | 'testing' | 'validating-score' | 'removing' | 'preferences' | 'directory' | 'clipboard';
type Feedback = { message: string; failed?: boolean };
type SettingsSection = 'models' | 'music' | 'preferences' | 'updates';

function revealField(element?: HTMLElement | null) {
  for (let parent = element?.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  if (element instanceof HTMLDetailsElement) element.open = true;
  const target = element instanceof HTMLDetailsElement ? element.querySelector<HTMLElement>('summary')
    : element?.matches('input') ? element : element?.querySelector<HTMLElement>('input') ?? element?.querySelector<HTMLElement>('[role="combobox"]');
  target?.focus();
}

export interface SettingsHandle { beforeClose(purpose?: 'update'): void }
export const Settings = forwardRef<SettingsHandle, {
  profiles: ProviderProfile[]; settings: AppSettings; onProfiles: (profiles: ProviderProfile[]) => void;
  onSettings: (settings: AppSettings) => void; onClose: () => void; t: Translate; updates?: ReactNode; initialSection?: SettingsSection;
}>(function Settings({ profiles, settings, onProfiles, onSettings, onClose, t, updates, initialSection = 'models' }, ref) {
  const [section, setSection] = useState<SettingsSection>(() => initialSection === 'updates' && !updates ? 'models' : initialSection);
  const [musicVisited, setMusicVisited] = useState(initialSection === 'music');
  const [musicBusy, setMusicBusy] = useState(false);
  const musicSettings = useRef<MusicServiceSettingsHandle>(null);
  const musicNavigation = useRef<(() => void) | undefined>(undefined);
  const [form, setForm] = useState<ProviderInput>(() => fromProfile(profiles[0]));
  const [presetId, setPresetId] = useState(() => inferProviderPreset(form).preset.id);
  const baseline = useRef(form);
  const pending = useRef(false);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const [preferenceFeedback, setPreferenceFeedback] = useState<Feedback>();
  const [updateError, setUpdateError] = useState('');
  const [errors, setErrors] = useState<ProfileErrors>({});
  const fields = useRef<Partial<Record<ProfileField, HTMLElement | null>>>({});
  const deferredFocus = useRef<ProfileField | 'models'>(undefined);
  const modelContent = useRef<HTMLDivElement>(null);
  const modelsTab = useRef<HTMLButtonElement>(null);
  const [showKey, setShowKey] = useState(false);
  const [customModel, setCustomModel] = useState(() => usesCustomModel(form));
  const [query, setQuery] = useState('');
  const profileSearch = useRef<HTMLInputElement>(null);
  const [confirmation, setConfirmation] = useState<'leave' | 'leave-music' | 'remove' | 'reset' | null>(null);
  const nextNavigation = useRef<((saved?: ProviderProfile) => void) | undefined>(undefined);
  const closeApproved = useRef(false);
  const selected = profiles.find(profile => profile.id === form.id);
  const storedKeyUsable = !!selected?.hasKey && sameCredentialTarget(selected, form);
  const busy = operation !== null;
  const dirty = profileFingerprint(form) !== profileFingerprint(baseline.current);
  useImperativeHandle(ref, () => ({ beforeClose(purpose) {
    if (pending.current || musicSettings.current?.isBusy()) throw new Error(t('请等待当前操作完成', 'Wait for the current operation to finish'));
    if (closeApproved.current || !dirty && !musicSettings.current?.isDirty()) return;
    navigateClose(() => {
      closeApproved.current = true;
      if (purpose === 'update') {
        // Let the settings save finish before the updater asks to flush again.
        setTimeout(() => { void window.openMusic.invoke('updates.install', undefined).catch(cause => {
          setUpdateError(errorMessage(cause));
          setSection('updates');
        }); }, 0);
      } else window.close();
    });
    const error = new Error('Choose whether to save the settings before closing.');
    error.name = 'OpenMusicCloseDeferred';
    throw error;
  } }));
  const visibleProfiles = profiles.filter(profile => `${profile.name} ${profile.model}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const clearProfileSearch = () => { setQuery(''); profileSearch.current?.focus(); };
  const referencedBy = profiles.filter(profile => profile.id !== form.id && Object.values(profile.roleProfiles ?? {}).includes(form.id));
  const focusField = (field: ProfileField) => {
    if (confirmation === 'leave') {
      deferredFocus.current = field;
      setSection('models');
    } else revealField(fields.current[field]);
  };
  const roleLabels = [t('规划', 'Planner'), t('作曲', 'Composer'), t('审阅', 'Reviewer')];
  const roles = (['planner', 'composer', 'reviewer'] as const).map((role, index) => {
    const id = form.roleProfiles?.[role];
    const profile = !id || id === form.id ? form : profiles.find(item => item.id === id);
    return { role, label: roleLabels[index], profile };
  });
  const preset = PROVIDER_PRESETS.find(item => item.id === presetId)!;
  const customService = preset.id === 'openai-compatible';
  const manualModel = !preset.models.length || !sameCredentialTarget(form, preset);
  const listBaseURL = modelListBaseURL(form);
  const missingListKey = !storedKeyUsable && !form.apiKey?.trim() && requiresModelListKey(form);
  const listTarget = listBaseURL && section === 'models'
    ? { id: form.id, provider: form.provider, baseURL: listBaseURL, apiKey: form.apiKey?.trim() || undefined } : undefined;
  const modelIsCustom = customModel || usesCustomModel(form);
  let endpointHost = '';
  let insecureEndpoint = false;
  try {
    const url = form.baseURL?.trim() ? new URL(form.baseURL.trim()) : undefined;
    if (url && ['https:', 'http:'].includes(url.protocol)) {
      endpointHost = url.host;
      insecureEndpoint = url.protocol === 'http:' && !isLoopbackHost(url.hostname);
    }
  } catch { /* Inline validation handles an unfinished endpoint. */ }
  const missingRoles = Object.entries(form.roleProfiles ?? {}).filter(([, id]) => id && id !== form.id && !profiles.some(profile => profile.id === id));
  const load = (profile?: ProviderProfile) => {
    const next = fromProfile(profile); baseline.current = next; setForm(next);
    setPresetId(inferProviderPreset(next).preset.id);
    setFeedback(undefined); setErrors({}); setShowKey(false); setCustomModel(usesCustomModel(next));
    if (modelContent.current) modelContent.current.scrollTop = 0;
  };
  const update = (value: Partial<ProviderInput>) => {
    closeApproved.current = false;
    setForm(current => {
      const next = { ...current, ...value };
      if (!('apiKey' in value) && !sameCredentialTarget(current, next)) next.apiKey = '';
      return next;
    });
    setFeedback(undefined);
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in value) && !(key === 'baseURL' && 'provider' in value))));
  };
  const navigate = (action: (saved?: ProviderProfile) => void) => {
    if (pending.current) return;
    if (!dirty) { action(); return; }
    nextNavigation.current = action; setConfirmation('leave');
  };
  const navigateClose = (action: () => void) => {
    if (pending.current || musicSettings.current?.isBusy()) return;
    const continueClose = () => navigate(saved => { if (dirty && !saved) load(selected); action(); });
    if (musicSettings.current?.isDirty()) {
      musicNavigation.current = continueClose;
      setConfirmation('leave-music');
    } else continueClose();
  };
  const finishMusicNavigation = () => {
    const action = musicNavigation.current;
    musicNavigation.current = undefined;
    setConfirmation(null);
    action?.();
  };
  const finishNavigation = (saved?: ProviderProfile) => {
    const action = nextNavigation.current; nextNavigation.current = undefined; setConfirmation(null); action?.(saved);
  };
  const perform = async (kind: Operation, action: () => Promise<void>, target: 'profile' | 'preferences' = 'profile') => {
    if (pending.current) return;
    pending.current = true; setOperation(kind);
    const report = target === 'profile' ? setFeedback : setPreferenceFeedback;
    report(undefined);
    try { await action(); } catch (error) { report({ failed: true, message: errorMessage(error) }); }
    finally { pending.current = false; setOperation(null); }
  };
  const validatedInput = (test?: ProviderTestKind): ProviderInput => {
    const input = withProfileName(form, profiles);
    const invalid = validateProfile(input, profiles, t, test); setErrors(invalid);
    const first = Object.keys(invalid)[0] as ProfileField | undefined;
    if (first) {
      focusField(first);
      throw new Error(t('请检查标出的配置项。', 'Check the highlighted fields.'));
    }
    return { ...input, model: input.model.trim(), baseURL: input.baseURL?.trim() || undefined, apiKey: input.apiKey?.trim() || undefined };
  };
  const save = async () => {
    const saved = await window.openMusic.invoke('providers.save', validatedInput());
    onProfiles(profiles.some(profile => profile.id === saved.id) ? profiles.map(profile => profile.id === saved.id ? saved : profile) : [...profiles, saved]);
    const next = fromProfile(saved); baseline.current = next; setForm(next); setShowKey(false);
    setPresetId(inferProviderPreset(next).preset.id); setCustomModel(usesCustomModel(next, manualModel || customModel));
    return saved;
  };
  const saveAndContinue = () => {
    if (section !== 'models') {
      deferredFocus.current = 'models';
      setSection('models');
    }
    setConfirmation(null);
    void perform('saving', async () => { const saved = await save(); finishNavigation(saved); });
  };
  const restoreAfterLeave = (event: Event) => {
    const target = deferredFocus.current;
    if (!target) return;
    deferredFocus.current = undefined;
    event.preventDefault();
    if (target === 'models') modelsTab.current?.focus();
    else revealField(fields.current[target]);
  };
  const testProfile = (kind: ProviderTestKind) => void perform(kind === 'score' ? 'validating-score' : 'testing', async () => {
    const draft = validatedInput(kind);
    const prefix = (ok: boolean) => kind === 'score'
      ? ok ? t('曲谱输出验证通过。', 'Score output passed.') : t('曲谱输出验证未通过。', 'Score output check failed.')
      : ok ? t('连接测试成功。', 'Connection test succeeded.') : t('连接测试未通过。', 'Connection test failed.');
    try {
      const result = await window.openMusic.invoke('providers.test', { draft, kind });
      setFeedback({ failed: !result.ok, message: `${prefix(result.ok)} ${localizeDiagnostic(result.message, t)}` });
    } catch (cause) {
      setFeedback({ failed: true, message: `${prefix(false)} ${localizeDiagnostic(errorMessage(cause), t)}` });
    }
  });
  const errorFor = (field: ProfileField) => errors[field] ? <span className="om-field-error" id={`settings-${field}-error`}>{errors[field]}</span> : null;
  const fieldProps = (field: ProfileField) => ({ 'aria-invalid': !!errors[field], 'aria-describedby': errors[field] ? `settings-${field}-error` : undefined });
  const updatePreference = (value: Partial<AppSettings>) => void perform('preferences', async () => {
    const updated = await window.openMusic.invoke('settings.update', value);
    onSettings(updated);
    const nextText = translatorFor(updated.language);
    setPreferenceFeedback({ message: value.language
      ? nextText('界面语言已更新。', 'Display language updated.')
      : nextText('工作台偏好已保存。', 'Workspace preferences saved.') });
  }, 'preferences');
  const addressField = <label className="om-field">{t('API 地址', 'API address')}<Input ref={element => { fields.current.baseURL = element; }} value={form.baseURL ?? ''} onChange={event => update({ baseURL: event.target.value })} placeholder="https://api.example.com/v1" type="url" autoComplete="off" spellCheck={false} maxLength={2048} required={form.provider === 'openai-compatible'} {...fieldProps('baseURL')} />{errorFor('baseURL')}<span className="om-help">{customService ? t('填写服务商提供的 API 基础地址；本地服务可不填密钥。', 'Enter your provider’s API base address. Local services may not need a key.') : preset.baseURL ? t('已按服务商填写，可调整地域、端口或代理地址。地域需与密钥一致。', 'Prefilled for this provider. Adjust the region, port or proxy if needed; match the key’s region.') : t('使用官方接口时留空，仅在使用代理或自定义服务时填写。', 'Leave blank for the official endpoint. Set an address for a proxy or custom service.')}</span></label>;

  return <><Dialog
    title={t('设置', 'Settings')}
    onClose={() => navigateClose(onClose)}
    closeDisabled={busy || musicBusy}
    closeLabel={t('关闭设置', 'Close settings')}
    className="om-settings-dialog"
    scrollBody={false}
    onEscapeKeyDown={event => {
      if (event.target !== profileSearch.current) return;
      if (event.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
      if (!query) return;
      event.preventDefault();
      clearProfileSearch();
    }}
  >
    <Tabs.Root className="om-settings-layout" value={section} aria-busy={busy || musicBusy} onValueChange={value => {
      if (pending.current || musicSettings.current?.isBusy()) return;
      if (value === 'music') setMusicVisited(true);
      setSection(value as SettingsSection);
    }}>
      <Tabs.List className="om-settings-section-nav" aria-label={t('设置分区', 'Settings sections')}>
        <Tabs.Trigger value="models" ref={modelsTab} asChild><Button tone="ghost"><KeyRound size={16} aria-hidden="true" />{t('模型与密钥', 'Models & keys')}</Button></Tabs.Trigger>
        <Tabs.Trigger value="preferences" asChild><Button tone="ghost"><Settings2 size={16} aria-hidden="true" />{t('通用', 'General')}</Button></Tabs.Trigger>
        {updates ? <Tabs.Trigger value="updates" asChild><Button tone="ghost"><RefreshCw size={16} aria-hidden="true" />{t('应用更新', 'App updates')}</Button></Tabs.Trigger> : null}
        <Tabs.Trigger value="music" asChild><Button tone="ghost"><Music size={16} aria-hidden="true" />{t('歌曲生成', 'Song generation')}</Button></Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content forceMount value="models" className="om-settings-panel om-settings-model-panel" hidden={section !== 'models'}>
        {profiles.length > 0 && <aside className="om-settings-nav" aria-label={t('模型配置', 'Model profiles')}>
          <div className="om-settings-nav-header">
            <h3>{t('模型配置', 'Model profiles')}</h3>
            <Button tone="ghost" className="om-add-profile" disabled={busy} onClick={() => navigate(() => { load(); setQuery(''); })}><Plus size={15} />{t('添加配置', 'Add profile')}</Button>
          </div>
          {profiles.length > 1 ? <div className="om-settings-search"><Search size={14} aria-hidden="true" /><Input variant="inline" ref={profileSearch} aria-label={t('搜索模型配置', 'Search model profiles')} value={query} onChange={event => setQuery(event.target.value)} placeholder={t('名称或模型', 'Name or model')} />{query ? <Button tone="ghost" aria-label={t('清除配置搜索', 'Clear profile search')} onClick={clearProfileSearch}><X size={13} /></Button> : null}</div> : null}
          <div className="om-settings-profiles">
            {visibleProfiles.map(profile => {
              const repeatsModel = profile.name === profile.model || profile.name.endsWith(` · ${profile.model}`);
              return <Button tone="ghost" key={profile.id} className="om-profile-item" title={repeatsModel ? profile.name : `${profile.name} · ${profile.model}`} aria-pressed={form.id === profile.id} disabled={busy}
                onClick={() => { if (form.id !== profile.id) navigate(() => load(profile)); }}>
                <span className="om-profile-copy">
                  <span className="om-profile-name">{profile.name}</span>
                  {repeatsModel ? null : <small>{profile.model}</small>}
                  {!profile.hasKey && requiresApiKey(profile) ? <small className="om-profile-key-missing">{t('需要密钥', 'Key needed')}</small> : null}
                </span>
                {form.id === profile.id ? <Check size={14} aria-hidden="true" /> : null}
              </Button>;
            })}
            {!visibleProfiles.length ? <div className="om-settings-no-results" role="status"><p>{t('没有匹配的配置', 'No matching profiles')}</p><Button tone="ghost" onClick={clearProfileSearch}>{t('清除搜索', 'Clear search')}</Button></div> : null}
          </div>
        </aside>}
        <form className="om-settings-profile-form" noValidate onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's' && !event.altKey && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.repeat) {
            event.preventDefault();
            if (!pending.current) event.currentTarget.requestSubmit();
          }
        }} onSubmit={event => { event.preventDefault(); void perform('saving', async () => { await save(); setFeedback({ message: t('配置已保存。', 'Profile saved.') }); }); }}>
          <div className="om-settings-content" ref={modelContent}>
          <header className="om-settings-section-heading">
            <span className="om-settings-section-icon"><KeyRound size={18} /></span>
            <div><h3 className="om-profile-name" title={selected?.name}>{selected ? selected.name : t('连接模型', 'Connect a model')}</h3>{dirty ? <span className="om-settings-dirty" role="status">{t('有未保存的更改', 'Unsaved changes')}</span> : null}</div>
          </header>
          <fieldset className="om-settings-fieldset" disabled={busy}>
          <div className="om-settings-fields">
            <div className="om-settings-model-choice">
              <label className="om-field">{t('服务商', 'Provider')}<SelectField disabled={busy} aria-label={t('服务商', 'Provider')} value={presetId} onValueChange={value => {
                const next = PROVIDER_PRESETS.find(item => item.id === value)!;
                const original = selected && inferProviderPreset(selected).preset.id === value ? selected : undefined;
                update({ provider: next.provider, model: original?.model ?? '', baseURL: original ? original.baseURL : next.baseURL, outputMode: original?.outputMode ?? next.outputMode, apiKey: '' });
                setPresetId(value);
                setCustomModel(original ? usesCustomModel(original) : false); setShowKey(false);
              }} options={PROVIDER_PRESETS.map(item => ({ value: item.id, label: item.id === 'openai-compatible' ? t('自定义 / OpenAI 兼容', 'Custom / OpenAI compatible') : t(item.labelZh ?? item.label, item.label) }))} /></label>
              <div className="om-field om-model-field" ref={element => { fields.current.model = element; }}>
                <div className="om-model-label">
                  <label htmlFor={manualModel ? 'settings-model-id' : 'settings-model'}>{t('模型', 'Model')}</label>
                  {listTarget && <ProviderModelPicker key={`${form.id}:${form.provider}:${listBaseURL}`} disabled={busy || missingListKey}
                    target={listTarget}
                    model={form.model} onSelect={model => {
                      setCustomModel(!preset.models.includes(model));
                      update({ model });
                    }} t={t} />}
                </div>
                {!manualModel && <ProviderModelSelect {...fieldProps('model')} disabled={busy} preset={preset}
                  target={preset.modelList?.onOpen && !missingListKey ? listTarget : undefined}
                  model={form.model} custom={modelIsCustom} t={t}
                  onSelect={model => { setCustomModel(false); update({ model }); }}
                  onCustom={() => { setCustomModel(true); requestAnimationFrame(() => focusField('model')); }} />}
                {manualModel || modelIsCustom ? <Input id="settings-model-id" aria-label={t('模型 ID', 'Model ID')} value={form.model} onChange={event => update({ model: event.target.value })} placeholder="model-id" required autoComplete="off" spellCheck={false} maxLength={200} {...fieldProps('model')} /> : null}
                {errorFor('model')}
                {manualModel || modelIsCustom ? <span className="om-help">{listBaseURL
                  ? t('从服务商获取列表，或手动填写模型 ID。', 'Fetch the list or enter a model ID manually.')
                  : t('填写服务商提供的模型 ID。', 'Enter the model ID supplied by your provider.')}</span> : null}
              </div>
            </div>
            {customService ? addressField : null}
            <div className="om-field"><label htmlFor="settings-api-key">API Key</label><div className="om-key-input"><Input variant="inline" id="settings-api-key" ref={element => { fields.current.apiKey = element; }} type={showKey ? 'text' : 'password'} value={form.apiKey ?? ''} onChange={event => update({ apiKey: event.target.value })} placeholder={storedKeyUsable ? t('已设置，留空保留', 'Configured; leave blank to keep') : 'API Key'} autoComplete="new-password" spellCheck={false} maxLength={16384} {...fieldProps('apiKey')} /><Button tone="ghost" disabled={busy || !form.apiKey} aria-label={showKey ? t('隐藏密钥', 'Hide API key') : t('显示密钥', 'Show API key')} aria-pressed={showKey} onClick={() => setShowKey(value => !value)}>{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</Button></div>{errorFor('apiKey')}
              {!storedKeyUsable && !form.apiKey?.trim() && requiresApiKey(form) ? <span className="om-help">{missingListKey && listBaseURL
                ? t('可稍后填写。获取模型、创作和测试需要密钥。', 'You can add a key later. Fetching models, creating music and testing require a key.')
                : t('可稍后填写。创作和测试需要密钥。', 'You can add a key later. Creating music and testing require a key.')}</span> : null}
            </div>
            <div className="om-key-preference">
              <label className="om-check"><Checkbox disabled={busy} checked={form.rememberKey ?? false} onCheckedChange={checked => update({ rememberKey: checked })} aria-label={t('在本机记住密钥', 'Remember key on this device')} />{t('在本机记住密钥', 'Remember key on this device')}</label>
              <p className="om-help">{storedKeyUsable ? `${t('当前保存方式', 'Current storage')}: ${selected.keyStorage === 'encrypted' ? t('系统加密', 'Encrypted') : selected.keyStorage === 'session' ? t('仅本次会话', 'Session only') : t('未设置', 'Not configured')}` : form.rememberKey ? t('使用系统加密保存；不可用时仅保留本次会话。', 'Uses system encryption when available; otherwise kept for this session.') : t('未勾选时，退出应用即清除。', 'Otherwise, the key is cleared on quit.')}{storedKeyUsable ? ` ${t('更改保存方式时，请重新输入密钥。', 'To change key storage, enter the key again.')}` : ''}</p>
            </div>
            <div className="om-settings-destination" role="note">
              <p>{endpointHost ? t(`AI 请求将发送到 ${endpointHost}。`, `AI requests will be sent to ${endpointHost}.`) : t('请求将发送到服务商的默认接口。', 'AI requests will use the selected provider’s default endpoint.')}</p>
              {insecureEndpoint ? <p className="om-field-error">{t('此远程地址使用 HTTP，传输未加密。获取模型列表需要 HTTPS。', 'This remote address uses unencrypted HTTP. Fetching models requires HTTPS.')}</p> : null}
            </div>
          </div>
          <details key={form.id} className="om-details om-settings-advanced">
            <summary>{t('高级设置', 'Advanced settings')}</summary>
            <div className="om-form-grid">
              <label>{t('配置名称（可选）', 'Profile name (optional)')}<Input ref={element => { fields.current.name = element; }} value={form.name} onChange={event => update({ name: event.target.value })} placeholder={t('我的作曲模型', 'My composing model')} maxLength={100} {...fieldProps('name')} />{errorFor('name')}<span className="om-help">{t('留空时按服务商和模型自动命名。', 'Leave blank to name it after the provider and model.')}</span></label>
              <label>{t('结构化输出', 'Structured output')}<SelectField disabled={busy} aria-label={t('结构化输出', 'Structured output')} value={form.outputMode} onValueChange={value => update({ outputMode: value as 'schema' | 'json' })} options={[{ value: 'schema', label: 'JSON Schema' }, { value: 'json', label: t('JSON（兼容模式）', 'JSON (compatibility)') }]} /></label>
            </div>
            {!customService ? addressField : null}
          <details ref={element => { fields.current.roleProfiles = element; }} className="om-details om-role-details">
            <summary>{t('为规划、作曲、审阅分别选择模型', 'Choose separate models for planning, composing and reviewing')}</summary>
            {missingRoles.length ? <p className="om-field-error">{t('有角色引用的配置已不存在。请重新选择。', 'A referenced profile no longer exists. Choose a replacement.')}</p> : null}
            {errorFor('roleProfiles')}
            <p className="om-help">{t('未单独指定的角色使用当前配置。提问和改谱使用作曲模型，全曲创作使用全部角色。', 'Unassigned roles use this profile. Questions and edits use the composer. Full compositions use all roles.')}</p>
            <ul className="om-role-summary" aria-label={t('各角色使用的模型', 'Model used by each role')}>{roles.map(({ role, label, profile }) => <li key={role}><span>{label}</span><span>{profile ? `${profile.name || t('当前配置', 'This profile')} · ${profile.model || t('未填写模型', 'No model ID')}` : t('配置已不存在', 'Missing profile')}</span>{profile && 'hasKey' in profile && !profile.hasKey && requiresApiKey(profile) ? <small className="om-field-error">{t('需要密钥', 'Key needed')}</small> : null}</li>)}</ul>
            <div className="om-role-grid">{(['planner', 'composer', 'reviewer'] as const).map((role, index) => {
              const missing = missingRoles.some(([name]) => name === role);
              return <label key={role}>{[t('规划', 'Planner'), t('作曲', 'Composer'), t('审阅', 'Reviewer')][index]}<SelectField disabled={busy} aria-label={[t('规划', 'Planner'), t('作曲', 'Composer'), t('审阅', 'Reviewer')][index]} value={form.roleProfiles?.[role] === form.id ? '' : form.roleProfiles?.[role] ?? ''} onValueChange={value => update({ roleProfiles: { ...form.roleProfiles, [role]: value || undefined } })} options={[{ value: '', label: t('使用当前配置', 'Use this profile') }, ...(missing ? [{ value: form.roleProfiles![role]!, label: t('配置已不存在', 'Missing profile'), disabled: true }] : []), ...profiles.filter(profile => profile.id !== form.id).map(profile => ({ value: profile.id, label: profile.name }))]} /></label>;
            })}</div>
          </details>
          <div className="om-form-actions om-settings-management">
            {dirty ? <Button tone="ghost" disabled={busy} onClick={() => setConfirmation('reset')}><RotateCcw size={14} />{t('重置更改', 'Reset changes')}</Button> : null}
            {selected ? <Button tone="ghost" disabled={busy} onClick={() => navigate(saved => {
              const next = duplicateProfile(saved?.id === selected.id ? saved : selected, profiles, t); baseline.current = { ...fromProfile(), id: next.id }; setForm(next); setPresetId(inferProviderPreset(next).preset.id); setCustomModel(usesCustomModel(next)); setErrors({}); setFeedback({ message: t('已复制配置项，请填写自己的密钥后保存。原配置保持不变。', 'Settings copied. Enter a key and save the new profile. The source profile is unchanged.') }); setShowKey(false);
              requestAnimationFrame(() => focusField('name'));
            })}><Copy size={14} />{t('复制为新配置', 'Duplicate profile')}</Button> : null}
            {selected ? <Button tone="ghost" className="om-remove-profile" aria-label={t('移除配置', 'Remove profile')} disabled={busy} onClick={() => { setFeedback(undefined); setConfirmation('remove'); }}><Trash2 size={16} /></Button> : null}
          </div>
          </details>
          </fieldset>
          </div>
          <footer className="om-settings-model-footer">
            {feedback ? <p className={`om-settings-feedback ${feedback.failed ? 'om-error' : 'om-success'}`} role={feedback.failed ? 'alert' : 'status'}>{localizeDiagnostic(feedback.message, t)}</p> : null}
            {operation === 'saving' || operation === 'testing' || operation === 'validating-score' || operation === 'removing' ? <p className="om-settings-progress" role="status"><LoaderCircle size={14} className="om-spin" />{operation === 'testing' ? t('正在测试连接…', 'Testing the connection…') : operation === 'validating-score' ? t('正在验证曲谱输出…', 'Checking score output…') : operation === 'removing' ? t('正在移除配置…', 'Removing the profile…') : t('正在保存配置…', 'Saving the profile…')}</p> : null}
            <div className="om-settings-primary-actions">
              <Button disabled={busy} onClick={() => testProfile('connection')} aria-describedby="settings-test-note"><PlugZap size={15} />{t('测试连接', 'Test connection')}</Button>
              <Button disabled={busy} onClick={() => testProfile('score')} aria-describedby="settings-test-note"><FileMusic size={15} />{t('验证曲谱输出', 'Check score output')}</Button>
              <Button tone="primary" type="submit" disabled={busy}><Check size={15} />{t('保存配置', 'Save profile')}</Button>
            </div>
            <p className="om-help om-test-note" id="settings-test-note">{t('可直接测试未保存的配置。连接测试检查文本回复，曲谱测试修改示例小节。每次请求可能计费。', 'Tests use your current draft. Each text or score test sends one request and may incur a charge.')}</p>
          </footer>
        </form>
      </Tabs.Content>
      {musicVisited ? <Tabs.Content forceMount value="music" className="om-settings-panel om-settings-content" hidden={section !== 'music'}>
        <MusicServiceSettings ref={musicSettings} t={t} onBusyChange={setMusicBusy} />
      </Tabs.Content> : null}
      <Tabs.Content value="preferences" className="om-settings-panel om-settings-content">
        <section className="om-general-settings">
          <header className="om-settings-section-heading"><span className="om-settings-section-icon"><Settings2 size={18} /></span><div><h3>{t('工作台偏好', 'Workspace preferences')}</h3></div></header>
          <div className="om-form-grid">
            <label>{t('外观', 'Appearance')}<SelectField disabled={busy} aria-label={t('外观', 'Appearance')} value={settings.theme} onValueChange={value => updatePreference({ theme: value as AppSettings['theme'] })} options={[{ value: 'system', label: t('跟随系统', 'System') }, { value: 'light', label: t('浅色', 'Light') }, { value: 'dark', label: t('深色', 'Dark') }]} /></label>
            <label>{t('界面语言', 'Display language')}<SelectField disabled={busy} aria-label={t('界面语言', 'Display language')} value={settings.language} onValueChange={value => updatePreference({ language: value as AppSettings['language'] })} options={displayLanguages} /></label>
          </div>
          <div className="om-settings-directory">
            <div><span>{t('项目目录', 'Projects directory')}</span><code className="om-directory">{settings.projectsDirectory}</code></div>
            {settings.projectsDirectoryError ? <p className="om-error" role="alert">{localizeDiagnostic(settings.projectsDirectoryError, t)}</p> : null}
            <div className="om-settings-directory-actions">
              <Button tone={settings.projectsDirectoryError ? 'primary' : 'secondary'} disabled={busy} onClick={() => void perform('directory', async () => {
                const next = await window.openMusic.invoke('settings.chooseDirectory', undefined);
                onSettings(next);
                if (next.projectsDirectory !== settings.projectsDirectory) setPreferenceFeedback({ message: t('新作品将保存在所选目录。已有作品的位置保持不变。', 'New projects will use this directory. Existing projects stay in their current locations.') });
                else if (settings.projectsDirectoryError && !next.projectsDirectoryError) setPreferenceFeedback({ message: t('项目目录已恢复可用。', 'The projects directory is available again.') });
              }, 'preferences')}><FolderOpen size={15} />{t('选择目录', 'Choose directory')}</Button>
              <Button tone="ghost" disabled={busy} onClick={() => void perform('clipboard', async () => {
                await navigator.clipboard.writeText(settings.projectsDirectory);
                setPreferenceFeedback({ message: t('项目目录已复制。', 'Projects directory copied.') });
              }, 'preferences')}><Copy size={14} />{t('复制目录路径', 'Copy directory path')}</Button>
            </div>
            <p className="om-help">{t('更改目录仅影响之后新建的作品，不会移动已有作品。', 'Changing the directory affects new projects only; existing projects are not moved.')}</p>
          </div>
          {operation === 'preferences' || operation === 'directory' ? <p className="om-settings-progress" role="status">{operation === 'directory' ? t('正在选择目录…', 'Choosing a directory…') : t('正在保存偏好…', 'Saving preferences…')}</p> : null}
          {preferenceFeedback ? <p className={`om-settings-feedback ${preferenceFeedback.failed ? 'om-error' : 'om-success'}`} role={preferenceFeedback.failed ? 'alert' : 'status'}>{localizeDiagnostic(preferenceFeedback.message, t)}</p> : null}
        </section>
      </Tabs.Content>
      {updates ? <Tabs.Content value="updates" className="om-settings-panel om-settings-content">
        {updates}
        {updateError ? <p className="om-settings-feedback om-error" role="alert">{localizeDiagnostic(updateError, t)}</p> : null}
      </Tabs.Content> : null}
    </Tabs.Root>
  </Dialog>
    {confirmation === 'reset' ? <Dialog closeLabel={t('关闭', 'Close')} title={t('重置当前更改？', 'Reset these changes?')} description={selected ? t('当前表单将恢复到上次保存的配置。', 'Restore this form to the last saved profile.') : t('清空尚未保存的新配置。', 'Clear this unsaved profile.')} onClose={() => setConfirmation(null)}>
      <div className="om-form-actions"><Button onClick={() => setConfirmation(null)}>{t('继续编辑', 'Keep editing')}</Button><Button tone="danger" onClick={() => { load(selected); setConfirmation(null); }}>{t('确认重置', 'Reset form')}</Button></div>
    </Dialog> : null}
    {confirmation === 'leave' ? <Dialog closeLabel={t('关闭', 'Close')} title={t('保留配置更改？', 'Keep your profile changes?')} description={t('当前模型配置有未保存的更改。', 'The current model profile has unsaved changes.')} onCloseAutoFocus={restoreAfterLeave} onClose={() => { setConfirmation(null); nextNavigation.current = undefined; }}>
      <div className="om-form-actions"><Button tone="ghost" onClick={() => { setConfirmation(null); nextNavigation.current = undefined; }}>{t('继续编辑', 'Keep editing')}</Button><Button onClick={() => finishNavigation()}>{t('放弃更改', 'Discard changes')}</Button><Button tone="primary" onClick={saveAndContinue}>{t('保存并继续', 'Save & continue')}</Button></div>
    </Dialog> : null}
    {confirmation === 'leave-music' ? <Dialog closeLabel={t('关闭', 'Close')} title={t('保留歌曲生成设置的更改？', 'Keep changes to song generation settings?')} description={t('歌曲生成设置有未保存的更改。', 'Song generation settings have unsaved changes.')} closeDisabled={musicBusy} onClose={() => { setConfirmation(null); musicNavigation.current = undefined; }}>
      <div className="om-form-actions">
        <Button tone="ghost" disabled={musicBusy} onClick={() => { setConfirmation(null); musicNavigation.current = undefined; }}>{t('继续编辑', 'Keep editing')}</Button>
        <Button disabled={musicBusy} onClick={() => { musicSettings.current?.reset(); finishMusicNavigation(); }}>{t('放弃更改', 'Discard changes')}</Button>
        <Button tone="primary" disabled={musicBusy} onClick={async () => {
          setSection('music');
          if (await musicSettings.current?.save()) finishMusicNavigation();
          else { setConfirmation(null); musicNavigation.current = undefined; }
        }}>{t('保存并继续', 'Save & continue')}</Button>
      </div>
    </Dialog> : null}
    {confirmation === 'remove' && selected ? <Dialog closeLabel={t('关闭', 'Close')} title={t('移除模型配置？', 'Remove this model profile?')} description={t(`将移除“${selected.name}”及其保存的密钥。作品和对话会保留。`, `“${selected.name}” and its saved key will be removed. Projects and conversations will be kept.`)} error={feedback?.failed ? feedback.message : undefined} closeDisabled={busy} onClose={() => { if (!pending.current) setConfirmation(null); }}>
      {referencedBy.length ? <p className="om-help">{t('以下配置仍在引用它，请先更改角色设置：', 'Update the role settings in these profiles first:')} {referencedBy.map(profile => profile.name).join(', ')}</p> : null}
      <div className="om-form-actions"><Button disabled={busy} onClick={() => setConfirmation(null)}>{t('取消', 'Cancel')}</Button><Button tone="danger" disabled={busy || !!referencedBy.length} onClick={() => void perform('removing', async () => { await window.openMusic.invoke('providers.remove', { id: selected.id }); const next = profiles.filter(profile => profile.id !== selected.id); onProfiles(next); load(next[0]); setConfirmation(null); setFeedback({ message: t('配置已移除。', 'Profile removed.') }); })}>{t('确认移除', 'Remove profile')}</Button></div>
    </Dialog> : null}
  </>;
});

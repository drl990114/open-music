import { localizeDiagnostic } from '../shared/localization';
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { Check, LoaderCircle, Music, RotateCcw } from 'lucide-react';
import type { MusicServiceProfile } from '../shared/contracts';
import { MUSIC_SERVICE_URL_MAX_LENGTH, normalizeMusicServiceURL } from '../shared/music-service';
import { Input } from './components/ui/input';
import { errorMessage } from './state';
import { Button, Checkbox, type Translate } from './ui';

export interface MusicServiceSettingsHandle {
  isBusy(): boolean;
  isDirty(): boolean;
  save(): Promise<boolean>;
  reset(): void;
}

interface Props { t: Translate; onBusyChange(value: boolean): void }

export const MusicServiceSettings = forwardRef<MusicServiceSettingsHandle, Props>(function MusicServiceSettings({ t, onBusyChange }, ref) {
  const [profile, setProfile] = useState<MusicServiceProfile | null>();
  const [baseURL, setBaseURL] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [rememberKey, setRememberKey] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState<'save' | 'test'>();
  const [feedback, setFeedback] = useState<{ message: string; failed?: boolean }>();
  const [addressInvalid, setAddressInvalid] = useState(false);
  const addressInput = useRef<HTMLInputElement>(null);
  const addressHintId = useId();
  const addressErrorId = useId();
  const testHintId = useId();
  const pending = useRef(false);
  const address = baseURL.trim();
  let canonicalAddress: string | undefined;
  try { canonicalAddress = normalizeMusicServiceURL(address); } catch { /* Keep invalid addresses editable until submission. */ }
  const storedKeyUsable = profile?.hasKey && canonicalAddress === profile.baseURL;
  const replacingAddress = profile?.hasKey && !!canonicalAddress && canonicalAddress !== profile.baseURL;
  const dirty = (canonicalAddress ?? address) !== (profile?.baseURL ?? '') || !!apiKey.trim() || rememberKey !== (profile?.keyStorage === 'encrypted');

  const needsSaveForTest = !profile?.hasKey || dirty;

  function fill(saved?: MusicServiceProfile | null) {
    setBaseURL(saved?.baseURL ?? '');
    setApiKey('');
    setRememberKey(saved?.keyStorage === 'encrypted');
    setAddressInvalid(false);
  }
  useEffect(() => {
    let disposed = false;
    void window.openMusic.invoke('musicService.get', undefined).then(saved => {
      if (disposed) return;
      setProfile(saved);
      fill(saved);
    }).catch(cause => {
      if (!disposed) setFeedback({ failed: true, message: errorMessage(cause) });
    }).finally(() => {
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; };
  }, [attempt]);

  async function perform(kind: 'save' | 'test', action: () => Promise<void>) {
    if (pending.current) return false;
    pending.current = true;
    onBusyChange(true);
    setOperation(kind);
    setFeedback(undefined);
    try { await action(); return true; }
    catch (cause) { setFeedback({ failed: true, message: errorMessage(cause) }); return false; }
    finally { pending.current = false; setOperation(undefined); onBusyChange(false); }
  }
  function save() {
    if (!canonicalAddress) {
      setAddressInvalid(true);
      setFeedback(undefined);
      addressInput.current?.focus();
      return Promise.resolve(false);
    }
    return perform('save', async () => {
      const key = apiKey.trim();
      if (storedKeyUsable && !key && rememberKey !== (profile.keyStorage === 'encrypted')) {
        throw new Error(t('请重新输入密钥以更改保存方式。', 'Enter the key again to change how it is stored.'));
      }
      const saved = await window.openMusic.invoke('musicService.save', { baseURL: canonicalAddress, ...(key ? { apiKey: key, rememberKey } : {}) });
      setProfile(saved);
      fill(saved);
      setFeedback({ message: key && rememberKey && saved.keyStorage === 'session'
        ? t('系统加密暂不可用，密钥将保留至本次会话结束。', 'System encryption is unavailable. Your key is kept for this session.')
        : t('歌曲生成服务已保存。', 'Song generation settings saved.') });
    });
  }
  function testConnection() {
    return perform('test', async () => {
      const result = await window.openMusic.invoke('musicService.test', undefined);
      setFeedback({ failed: !result.ok, message: result.message });
    });
  }
  function clearKey() {
    return perform('save', async () => {
      const saved = await window.openMusic.invoke('musicService.save', { baseURL: profile!.baseURL, apiKey: '' });
      setProfile(saved);
      fill(saved);
      setFeedback({ message: t('歌曲生成服务的密钥已移除。', 'The song generation service key was removed.') });
    });
  }
  useImperativeHandle(ref, () => ({
    isBusy: () => pending.current,
    isDirty: () => dirty,
    save,
    reset: () => { fill(profile); setFeedback(undefined); },
  }));

  return <section className="om-general-settings om-music-settings">
    <header className="om-settings-section-heading"><span className="om-settings-section-icon"><Music size={18} /></span><div>
      <h3>{t('YuE2-Turbo 歌曲生成服务', 'YuE2-Turbo song generation service')}</h3>
      {dirty ? <span className="om-settings-dirty" role="status">{t('有未保存的更改', 'Unsaved changes')}</span> : null}
    </div></header>
    <p className="om-help">{t('连接已部署的 YuE2-Turbo 服务。生成时，歌词和风格会发送到你填写的地址。', 'Connect a running YuE2-Turbo service. Your lyrics and style are sent to the address you enter.')}</p>
    {loading ? <p className="om-settings-progress" role="status"><LoaderCircle className="om-spin" size={14} />{t('正在读取服务配置…', 'Loading service settings…')}</p>
      : profile === undefined ? <Button onClick={() => { setLoading(true); setFeedback(undefined); setAttempt(value => value + 1); }}><RotateCcw size={14} />{t('重试读取', 'Retry loading')}</Button>
      : <form noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset className="om-settings-fieldset" disabled={!!operation}>
          <label className="om-field">{t('服务地址', 'Service address')}
            <Input ref={addressInput} type="url" required aria-invalid={addressInvalid || undefined} aria-describedby={addressInvalid ? `${addressErrorId} ${addressHintId}` : addressHintId}
              maxLength={MUSIC_SERVICE_URL_MAX_LENGTH} autoComplete="off" spellCheck={false} value={baseURL}
              onChange={event => { setBaseURL(event.target.value); setAddressInvalid(false); setFeedback(undefined); }} placeholder="http://127.0.0.1:8000" />
            {addressInvalid ? <span className="om-field-error" id={addressErrorId} role="alert">{t('请输入有效的 HTTPS 地址。本机回环地址也可使用 HTTP，地址中请勿包含凭据、查询参数或片段。', 'Enter a valid HTTPS address, or use HTTP for a loopback address. Leave out credentials, query parameters, and fragments.')}</span> : null}
            <span className="om-help" id={addressHintId}>{t('填写服务基础地址。远程连接使用 HTTPS。', 'Enter the service base address. Use HTTPS for remote connections.')}</span>
          </label>
          <label className="om-field">API Key
            <Input type="password" autoComplete="new-password" spellCheck={false} maxLength={16384} value={apiKey} onChange={event => { setApiKey(event.target.value); setFeedback(undefined); }}
              placeholder={storedKeyUsable ? t('已设置，留空保留', 'Configured; leave blank to keep') : 'API Key'} />
          </label>
          <label className="om-check">
            <Checkbox checked={rememberKey} disabled={!!operation} aria-label={t('在本机记住密钥', 'Remember key on this device')} onCheckedChange={value => { setRememberKey(value); setFeedback(undefined); }} />
            {t('在本机记住密钥', 'Remember key on this device')}
          </label>
          {replacingAddress && !apiKey.trim() ? <p className="om-help">{t('已保存的密钥绑定原地址。若要在新地址生成歌曲，请填写新地址对应的密钥。', 'The saved key is tied to the previous address. Enter a key for the new address to generate songs.')}</p> : null}
          <p className="om-help">{storedKeyUsable
            ? profile.keyStorage === 'encrypted' ? t('密钥已通过系统加密保存。', 'The key is stored with system encryption.') : t('密钥仅保留在本次应用会话。', 'The key is kept for this app session.')
            : t('勾选后使用系统加密。加密不可用时，密钥仅保留在本次会话。', 'Uses system encryption when available. Otherwise, the key is kept for this session.')}</p>
          <div className="om-form-actions">
            <Button type="submit" tone="primary" disabled={!address || !dirty || !!operation}><Check size={15} />{t('保存服务配置', 'Save service settings')}</Button>
            <Button disabled={needsSaveForTest || !!operation} aria-describedby={needsSaveForTest ? testHintId : undefined} onClick={() => void testConnection()}>{t('测试连接', 'Test connection')}</Button>
            {storedKeyUsable ? <Button tone="ghost" disabled={dirty || !!operation} onClick={() => void clearKey()}>{t('移除密钥', 'Remove key')}</Button> : null}
          </div>
          {needsSaveForTest && <p className="om-help" id={testHintId}>{t('保存服务地址和密钥后即可测试连接。', 'Save the service address and API key to test the connection.')}</p>}
        </fieldset>
      </form>}
    {operation ? <p className="om-settings-progress" role="status"><LoaderCircle className="om-spin" size={14} />{operation === 'save' ? t('正在保存…', 'Saving…') : t('正在测试…', 'Testing…')}</p> : null}
    {feedback ? <p className={`om-settings-feedback ${feedback.failed ? 'om-error' : 'om-success'}`} role={feedback.failed ? 'alert' : 'status'}>{localizeDiagnostic(feedback.message, t)}</p> : null}
  </section>;
});

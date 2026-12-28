import { lazy, Suspense, useState } from 'react';
import { localizeDiagnostic } from '../shared/localization';
import { Download, ExternalLink, FileText, LoaderCircle, RefreshCw } from 'lucide-react';
import type { AppUpdateState } from '../shared/contracts';
import { Button, Dialog, type Translate } from './ui';
import { useAppUpdates } from './use-app-updates';

const UpdateReleaseNotes = lazy(() => import('./UpdateReleaseNotes'));

export function UpdateReleaseNotesDialog({ version, notes, t, onClose }: { version: string; notes: string; t: Translate; onClose: () => void }) {
  return <Dialog title={t('更新日志', 'Release notes')} description={`OpenMusic ${version}`} closeLabel={t('关闭', 'Close')} onClose={onClose}>
    <Suspense fallback={<p className="om-help" role="status">{t('正在显示更新日志…', 'Loading release notes…')}</p>}>
      <UpdateReleaseNotes notes={notes} emptyLabel={t('此版本暂无更新日志。', 'No release notes for this version.')} />
    </Suspense>
  </Dialog>;
}

function ReleaseNotesAction({ version, notes, t }: { version: string; notes: string; t: Translate }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button tone="ghost" onClick={() => setOpen(true)}><FileText size={15} />{t('查看更新日志', 'View release notes')}</Button>
    {open ? <UpdateReleaseNotesDialog version={version} notes={notes} t={t} onClose={() => setOpen(false)} /> : null}
  </>;
}

function updateStatus(state: AppUpdateState, t: Translate): string {
  switch (state.phase) {
    case 'disabled': return state.reason === 'development'
      ? t('开发版本不检查更新。', 'Development builds do not check for updates.')
      : t('此版本尚未配置更新来源。', 'This build has no update source configured.');
    case 'idle': return t('可检查是否有新版本。', 'Check whether a new version is available.');
    case 'checking': return t('正在检查更新…', 'Checking for updates…');
    case 'available': return t(`发现新版本 ${state.availableVersion}。`, `Version ${state.availableVersion} is available.`);
    case 'not-available': return t('当前已是最新版本。', 'You are up to date.');
    case 'downloading': return t('正在下载更新…', 'Downloading the update…');
    case 'downloaded': return t('更新已下载，重启后即可使用。', 'Update downloaded. Restart to use it.');
    case 'installing': return t('正在保存并重启更新…', 'Saving and restarting to update…');
    case 'error': return t('更新未完成，可重试或前往发布页面。', 'The update could not finish. Try again or visit the releases page.');
  }
}

export function UpdateSettings({ t }: { t: Translate }) {
  const { state, pending, error, run } = useAppUpdates();
  if (!state && !error) return null;
  const phase = state?.phase;
  const busy = !!pending || phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const canCheck = state?.mode !== 'disabled' && phase !== 'downloaded' && phase !== 'installing';
  const canDownload = state?.mode === 'automatic' && !state.backgroundDownload && !!state.availableVersion && (phase === 'available' || phase === 'error');
  const percent = Math.max(0, Math.min(100, state?.progress?.percent ?? 0));
  return <section className="om-general-settings" aria-label={t('应用更新', 'App updates')}>
    <header className="om-settings-section-heading"><span className="om-settings-section-icon"><RefreshCw size={18} /></span><div><h3>{t('应用更新', 'App updates')}</h3><p>{state ? `OpenMusic ${state.currentVersion}` : 'OpenMusic'}</p></div></header>
    {state ? <p className="om-help" role="status">{updateStatus(state, t)}</p> : null}
    {state?.mode === 'manual' ? <p className="om-help">{state.reason === 'unsigned-mac'
      ? t('此 macOS 版本需从发布页面下载并手动安装更新。', 'Download and install updates manually from the releases page for this macOS build.')
      : t('此安装方式需手动更新。请前往发布页面，或使用原安装渠道。', 'Update this installation manually from the releases page or through its original installation channel.')}</p> : null}
    {phase === 'downloading' ? <div className="om-settings-progress"><progress className="h-2 w-full max-w-64 accent-[var(--accent)]" aria-label={t('更新下载进度', 'Update download progress')} max={100} value={percent} /><span>{Math.round(percent)}%</span></div> : null}
    {error || state?.error ? <p className="om-settings-feedback om-error" role="alert">{localizeDiagnostic(error ?? state?.error ?? '', t)}</p> : null}
    <div className="om-form-actions">
      {canCheck ? <Button disabled={busy} onClick={() => void run(state ? 'updates.check' : 'updates.getState')}>{phase === 'checking' ? <LoaderCircle size={15} className="om-spin" /> : <RefreshCw size={15} />}{t('检查更新', 'Check for updates')}</Button> : null}
      {canDownload ? <Button tone="primary" disabled={busy} onClick={() => void run('updates.download')}><Download size={15} />{t('下载更新', 'Download update')}</Button> : null}
      {state?.mode === 'automatic' && phase === 'downloaded' ? <Button tone="primary" disabled={busy} onClick={() => void run('updates.install')}><RefreshCw size={15} />{t('保存并重启更新', 'Save and restart to update')}</Button> : null}
      {state?.availableVersion && state.releaseNotes && !(state.backgroundDownload && phase === 'error') ? <ReleaseNotesAction key={state.availableVersion} version={state.availableVersion} notes={state.releaseNotes} t={t} /> : null}
      {state?.releasesUrl ? <Button tone="ghost" disabled={!!pending || phase === 'installing'} onClick={() => void run('updates.openRelease')}><ExternalLink size={15} />{t('打开发布页面', 'Open releases page')}</Button> : null}
    </div>
  </section>;
}

export function UpdateNotice({ t, onOpen }: { t: Translate; onOpen: () => void }) {
  const { state } = useAppUpdates();
  if (!state?.availableVersion || !['available', 'downloading', 'downloaded', 'error'].includes(state.phase)) return null;
  const label = state.phase === 'downloaded' ? t('更新已就绪', 'Update ready')
    : state.backgroundDownload && state.phase === 'downloading' ? t('正在下载更新', 'Downloading update')
    : state.backgroundDownload && state.phase === 'error' ? t('更新未完成', 'Update incomplete')
    : t('发现新版本', 'Update available');
  return <Button tone="ghost" className="om-nav-item" title={`${label} · ${state.availableVersion}`} aria-label={`${label} ${state.availableVersion}`} onClick={onOpen}><Download size={17} /><span className="om-sidebar-label">{label}</span></Button>;
}

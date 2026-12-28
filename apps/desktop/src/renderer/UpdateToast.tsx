import { useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { toast, Toaster } from 'sonner';
import { Button, type Translate } from './ui';
import { UpdateReleaseNotesDialog } from './UpdateSettings';
import { useAppUpdates } from './use-app-updates';

interface UpdateToastProps { t: Translate; onOpenUpdates: () => void }

function UpdateToastCard({ t, onOpenUpdates, version, onDismiss }: UpdateToastProps & { version: string; onDismiss: () => void }) {
  const { state, pending, run } = useAppUpdates();
  const [notesOpen, setNotesOpen] = useState(false);
  if (state?.availableVersion !== version) return null;

  const automatic = state.mode === 'automatic';
  const ready = state.backgroundDownload && automatic && state.phase === 'downloaded';
  if (state.backgroundDownload && !ready) return null;
  const busy = !!pending || (!ready && state.phase !== 'available' && state.phase !== 'error');
  const actionLabel = ready ? t('保存并重启更新', 'Save and restart to update')
    : automatic ? t('下载更新', 'Download update') : t('打开发布页面', 'Open releases page');
  const runUpdateAction = () => {
    if (ready) {
      onDismiss();
      void run('updates.install');
      return;
    }
    if (automatic) onOpenUpdates();
    onDismiss();
    void run(automatic ? 'updates.download' : 'updates.openRelease', version);
  };

  return <div className="om-update-toast">
    <div className="om-update-toast-heading">
      <span className="om-settings-section-icon" aria-hidden="true"><Download size={17} /></span>
      <div className="om-update-toast-label">
        <strong>{ready ? t('更新已就绪', 'Update ready') : t('发现新版本', 'Update available')}</strong>
        <p>OpenMusic {version}</p>
      </div>
      <Button tone="ghost" size="icon" aria-label={t('关闭更新提示', 'Dismiss update notification')} onClick={onDismiss}><X size={16} /></Button>
    </div>
    <div className="om-update-toast-actions">
      {state.releaseNotes ? <Button size="sm" onClick={() => setNotesOpen(true)}>{t('查看更新日志', 'View release notes')}</Button> : null}
      {automatic || state.releasesUrl ? <Button tone="primary" size="sm" disabled={busy} onClick={runUpdateAction}>{actionLabel}</Button> : null}
    </div>
    {notesOpen && state.releaseNotes ? <UpdateReleaseNotesDialog version={version} notes={state.releaseNotes} t={t} onClose={() => setNotesOpen(false)} /> : null}
  </div>;
}

export function UpdateToast({ t, onOpenUpdates }: UpdateToastProps) {
  const { state } = useAppUpdates();
  const phase = state?.phase;
  const version = state?.availableVersion;
  const backgroundDownload = state?.backgroundDownload;
  const announcement = useRef<{ version: string; id: string; visible: boolean } | undefined>(undefined);

  useEffect(() => {
    const previous = announcement.current;
    const hide = backgroundDownload ? phase !== 'downloaded' : phase === 'downloading' || phase === 'downloaded' || phase === 'installing';
    if (previous?.visible && (previous.version !== version || hide)) {
      previous.visible = false;
      toast.dismiss(previous.id);
    }
    if (!version || phase !== (backgroundDownload ? 'downloaded' : 'available')) return;
    if (previous?.version !== version) announcement.current = { version, id: `app-update-${version}`, visible: true };
    const offer = announcement.current;
    if (!offer?.visible) return;

    const markDismissed = () => { offer.visible = false; };
    toast.custom(id => <UpdateToastCard version={version} t={t} onOpenUpdates={onOpenUpdates} onDismiss={() => {
      markDismissed();
      toast.dismiss(id);
    }} />, { id: offer.id, duration: Infinity, onDismiss: markDismissed });
  }, [onOpenUpdates, phase, t, version, backgroundDownload]);

  return <Toaster position="bottom-right" offset={20} style={{ zIndex: 40 }} containerAriaLabel={t('通知', 'Notifications')} />;
}

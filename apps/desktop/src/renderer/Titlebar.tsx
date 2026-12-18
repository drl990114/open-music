import { useEffect, useState, type ReactNode } from 'react';
import type { AppSettings, AppWindowState } from '../shared/contracts';

export interface TitlebarProps {
  title?: string;
  subtitle?: string;
  language?: AppSettings['language'];
  onHome?(): void;
  children?: ReactNode;
}

function isWindowState(value: unknown): value is AppWindowState {
  if (!value || typeof value !== 'object') return false;
  return 'platform' in value && ['darwin', 'win32', 'linux', 'other'].includes(String(value.platform))
    && 'focused' in value && typeof value.focused === 'boolean'
    && 'fullScreen' in value && typeof value.fullScreen === 'boolean'
    && 'maximized' in value && typeof value.maximized === 'boolean';
}

export function Titlebar({ title = 'OpenMusic', subtitle, language = 'zh-CN', onHome, children }: TitlebarProps) {
  const [state, setState] = useState<AppWindowState>();
  useEffect(() => {
    if (!window.openMusic) return;
    let disposed = false;
    let receivedEvent = false;
    const unsubscribe = window.openMusic.subscribe(event => {
      if (event.type !== 'window' || !isWindowState(event.payload)) return;
      receivedEvent = true;
      if (!disposed) setState(event.payload);
    });
    void window.openMusic.invoke('window.getState', undefined).then(value => {
      // A focus/full-screen event can arrive before the initial IPC response.
      if (!disposed && !receivedEvent && isWindowState(value)) setState(value);
    }).catch(() => { /* Browser previews have no native window chrome. */ });
    return () => { disposed = true; unsubscribe(); };
  }, []);

  const trafficLights = state?.platform === 'darwin' && !state.fullScreen;
  const overlay = state?.platform !== 'darwin' && !state?.fullScreen;
  return <header
    className="om-titlebar relative flex h-10 shrink-0 select-none items-center bg-[var(--om-panel)] text-[var(--foreground)] [-webkit-app-region:drag]"
    aria-label={language === 'en' ? 'Window title bar' : '窗口标题栏'}
    data-platform={state?.platform ?? 'unknown'}
    data-focused={state?.focused ?? true}
    data-fullscreen={state?.fullScreen ?? false}
  >
    <div
      className={`om-titlebar-content flex h-full min-w-0 items-center justify-center gap-2 px-4 text-xs leading-none ${state?.focused === false ? 'text-[var(--muted)]' : ''} ${trafficLights ? 'pl-[90px] pr-[90px]' : ''} ${overlay ? 'ml-[env(titlebar-area-x,0px)] w-[env(titlebar-area-width,100%)]' : 'w-full'}`}
    >
      {children}
      {onHome && <a className="om-brand" href="#" title={language === 'en' ? 'Home' : '工作台'} onClick={event => { event.preventDefault(); onHome(); }}>
        <img src="/branding/openmusic.png" width={24} height={24} alt={language === 'en' ? 'Home' : '工作台'} draggable={false} />
      </a>}
      <span className="truncate font-semibold tracking-[-0.01em]">{title}</span>
      {subtitle ? <><span className="text-[var(--control-border)]" aria-hidden="true">/</span><span className="truncate text-[11px] text-[var(--muted)]">{subtitle}</span></> : null}
    </div>
  </header>;
}

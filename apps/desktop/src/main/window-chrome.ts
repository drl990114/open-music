import type { BrowserWindow, BrowserWindowConstructorOptions, NativeTheme } from 'electron';
import type { AppSettings, AppWindowState } from '../shared/contracts';

export const TITLEBAR_HEIGHT = 40;
const windowStateEvents = ['focus', 'blur', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize'] as const;

export function windowAppearance(dark: boolean, focused = true) {
  return {
    color: dark ? '#121212' : '#f3f3f3',
    symbolColor: dark ? (focused ? '#f5f5f5' : '#a6a6a6') : (focused ? '#282828' : '#777777'),
    height: TITLEBAR_HEIGHT,
  };
}

export function windowChromeOptions(platform: NodeJS.Platform, dark: boolean): Pick<BrowserWindowConstructorOptions, 'titleBarStyle' | 'titleBarOverlay' | 'trafficLightPosition' | 'backgroundColor' | 'autoHideMenuBar'> {
  return {
    backgroundColor: windowAppearance(dark).color,
    autoHideMenuBar: platform !== 'darwin',
    ...(platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: windowAppearance(dark) }),
  };
}

export function readWindowState(window: Pick<BrowserWindow, 'isFocused' | 'isFullScreen' | 'isMaximized'>, platform: NodeJS.Platform): AppWindowState {
  return {
    platform: platform === 'darwin' || platform === 'win32' || platform === 'linux' ? platform : 'other',
    focused: window.isFocused(),
    fullScreen: window.isFullScreen(),
    maximized: window.isMaximized(),
  };
}

/** Native controls retain close/save, system menus, and platform window gestures. */
export function attachWindowChrome(window: BrowserWindow, nativeTheme: NativeTheme, platform: NodeJS.Platform, emitState: (state: AppWindowState) => void) {
  let disposed = false;
  const windowEvents: NodeJS.EventEmitter = window;
  const applyAppearance = () => {
    if (disposed || window.isDestroyed()) return;
    const appearance = windowAppearance(nativeTheme.shouldUseDarkColors, window.isFocused());
    window.setBackgroundColor(appearance.color);
    if (platform !== 'darwin') window.setTitleBarOverlay(appearance);
  };
  const publishState = () => {
    if (disposed || window.isDestroyed()) return;
    applyAppearance();
    emitState(readWindowState(window, platform));
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    nativeTheme.removeListener('updated', applyAppearance);
    for (const event of windowStateEvents) windowEvents.removeListener(event, publishState);
    windowEvents.removeListener('closed', dispose);
  };
  nativeTheme.on('updated', applyAppearance);
  for (const event of windowStateEvents) windowEvents.on(event, publishState);
  windowEvents.once('closed', dispose);
  applyAppearance();
  return {
    updateTheme(theme: AppSettings['theme']) {
      if (disposed) return;
      nativeTheme.themeSource = theme;
      applyAppearance();
    },
    dispose,
  };
}

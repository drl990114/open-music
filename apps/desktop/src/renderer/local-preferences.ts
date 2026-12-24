/** Use for explicit user changes, not transient view updates. Storage errors
 * propagate so each control can report whether its change was saved. */
export function writeLocalPreference(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  // Chromium batches writes. Ask Electron to flush promptly without sending
  // preference values over IPC. The normal flush still applies during shutdown.
  void window.openMusic?.invoke('settings.flushLocalStorage', undefined).catch(() => {});
}

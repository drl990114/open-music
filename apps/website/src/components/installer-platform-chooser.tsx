'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import styles from './download-section.module.css';

type Device = Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'>;

export function desktopInstallerPlatform(device: Device) {
  // iPadOS can present desktop Safari's Mac platform. A phone or tablet may
  // be choosing a file for a different computer, so leave the choice open.
  if (/Android|CrOS|iPhone|iPad|iPod/i.test(device.userAgent) ||
    (device.platform.startsWith('Mac') && device.maxTouchPoints > 1)) return;
  if (device.platform.startsWith('Win')) return 'Windows';
  if (device.platform.startsWith('Mac')) return 'macOS';
  if (device.platform.startsWith('Linux')) return 'Linux';
}

export function InstallerPlatformChooser({ children }: { children: ReactNode }) {
  const group = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const fieldset = group.current;
    if (!fieldset || fieldset.contains(document.activeElement)) return;
    const selected = fieldset.querySelector<HTMLInputElement>('input:checked');
    // Preserve native form restoration or a choice made before hydration.
    if (!selected?.defaultChecked) return;
    const platform = desktopInstallerPlatform(navigator);
    if (!platform) return;
    const preferred = fieldset.querySelector<HTMLInputElement>(`#download-${platform}`);
    if (preferred) preferred.checked = true;
  }, []);
  return <fieldset className={styles.chooser} ref={group}>{children}</fieldset>;
}

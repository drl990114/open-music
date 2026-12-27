'use client';

import { useSyncExternalStore, type KeyboardEvent } from 'react';
import { Button, handleComparisonKey } from '@openmusic/ui';
import type { SiteLocale } from '../lib/locale';
import type { LoopBar } from '../lib/synchronized-loop';
import styles from './loop-bars.module.css';

const subscribe = () => () => {};

/** Keep shortcuts local to the focused excerpt, including its part controls. */
export function handleLoopKey(event: KeyboardEvent<HTMLElement>, selected: LoopBar | undefined, reset: (bar?: LoopBar) => void) {
  if (event.defaultPrevented || event.repeat ||
    event.keyCode === 229 || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  if (!(event.target instanceof Element) || !event.target.closest('button, input[type="radio"]')) return;
  if (event.key.toLowerCase() === 'l') {
    const toggle = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="L"]');
    if (!toggle || toggle.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    toggle.click();
    return;
  }
  if (selected === undefined || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  reset(undefined);
}

export function LoopBars({ first, selected, playing, locale, onChange, idPrefix }: {
  first: number;
  idPrefix?: string;
  selected?: LoopBar;
  playing?: number;
  locale: SiteLocale;
  onChange(bar?: LoopBar): void;
}) {
  const zh = locale === 'zh-CN';
  // Leave a plain range with the recording links until controls are usable.
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  const reset = zh ? '再次点选或按 Esc 恢复两小节' : 'Select again or press Esc to loop both bars';
  const bar = (index: LoopBar) => {
    const number = first + index;
    if (!interactive) return <span className={styles.placeholder}>{number}</span>;
    const label = zh ? `仅循环第 ${number} 小节` : `Loop bar ${number} only`;
    const active = selected === index;
    return <Button type="button" variant="ghost" size="sm" className={styles.bar} id={idPrefix && idPrefix + number}
      aria-current={playing === number ? 'step' : undefined}
      data-loop-bar={number} data-playing-bar={playing === number || undefined}
      aria-pressed={active} aria-label={label} aria-description={active ? reset : undefined}
      title={active ? reset : label} onClick={event => {
        // WebKit can activate a button from the score label without focusing it.
        event.currentTarget.focus({ preventScroll: true });
        onChange(active ? undefined : index);
      }}>{number}</Button>;
  };
  return <span className={styles.bars} role={interactive ? 'group' : undefined}
    aria-label={interactive ? (zh ? '选择循环小节' : 'Choose a bar to loop') : undefined}
    onKeyDown={handleComparisonKey}>
    {zh ? '第 ' : 'Bars '}{bar(0)}–{bar(1)}{zh && ' 小节'}
  </span>;
}

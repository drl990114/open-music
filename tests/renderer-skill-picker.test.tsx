// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SkillPicker } from '../apps/desktop/src/renderer/SkillPicker';

let container: HTMLDivElement;
let root: Root;
let destination: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement('div');
  destination = document.createElement('button');
  document.body.append(container, destination);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  destination.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function press(target: EventTarget, key: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await vi.runOnlyPendingTimersAsync();
  });
}

function items() {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
}

it('opens with the keyboard, lists four named skills, and routes only the chosen skill', async () => {
  const onSelect = vi.fn(() => destination.focus());
  const t = (_zh: string, en: string) => en;
  await act(async () => root.render(<SkillPicker t={t} hasScore onSelect={onSelect} />));
  const trigger = container.querySelector('button')!;
  trigger.focus();
  await press(trigger, 'ArrowDown');
  const options = items();
  expect(options.map(option => option.getAttribute('aria-label'))).toEqual([
    'Compose a multitrack score', 'Revise a passage', 'Turn lyrics into a song', 'Export the current score',
  ]);
  expect(document.activeElement).toBe(options[0]);
  await press(options[0]!, 'ArrowDown');
  expect(document.activeElement).toBe(options[1]);
  await press(options[1]!, 'Enter');
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('edit-score');
  expect(items()).toHaveLength(0);
  expect(document.activeElement).toBe(destination);
});

it('explains in Chinese which skills require a saved score and returns focus on Escape', async () => {
  const onSelect = vi.fn();
  const t = (zh: string) => zh;
  await act(async () => root.render(<SkillPicker t={t} hasScore={false} onSelect={onSelect} />));
  const trigger = container.querySelector('button')!;
  expect(trigger.textContent).toBe('技能');
  trigger.focus();
  await press(trigger, 'ArrowDown');
  const options = items();
  const disabled = options.filter(option => option.getAttribute('aria-disabled') === 'true');
  expect(disabled).toHaveLength(2);
  expect(disabled.map(option => option.getAttribute('aria-label'))).toEqual(['选段改谱', '导出当前曲谱']);
  expect(disabled.every(option => option.getAttribute('aria-description') === '需要先有一份已保存的曲谱。')).toBe(true);
  await press(options[0]!, 'ArrowDown');
  expect(document.activeElement).toBe(options[2]);
  await press(options[2]!, 'Escape');
  expect(onSelect).not.toHaveBeenCalled();
  expect(items()).toHaveLength(0);
  expect(document.activeElement).toBe(trigger);
});

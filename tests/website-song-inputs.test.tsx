// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ModelRoutes } from '../apps/website/src/components/model-routes';

it.each([
  { locale: 'zh-CN', lines: ['等街灯一盏一盏亮起', '我们沿着旧路慢慢走'], style: '中文独立流行 · 女声', actions: ['复制歌词', '复制风格'], copied: '已复制' },
  { locale: 'en', lines: ['As the streetlights flicker on', 'We take the old road home'], style: 'Indie pop · Female vocals', actions: ['Copy lyrics', 'Copy style'], copied: 'Copied' },
] as const)('copies the exact $locale song inputs, including line breaks, and can select either one manually', async sample => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    window.getSelection()?.removeAllRanges();
    container.remove();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(<ModelRoutes locale={sample.locale} />));
  const figure = container.querySelector('#model-route-song figure')!;
  const expected = [['lyrics', ['[Chorus]', ...sample.lines].join('\n')], ['style', sample.style]] as const;
  for (const [index, [field, value]] of expected.entries()) {
    const target = figure.querySelector('#song-example-' + field)!;
    const button = figure.querySelector<HTMLButtonElement>(`button[aria-label="${sample.actions[index]}"]`)!;
    expect(target.textContent).toEqual(value);
    await act(async () => button.click());
    expect(writeText).toHaveBeenLastCalledWith(value);
    const status = button.parentElement!.querySelector('[role="status"]')!;
    expect(status.textContent).toEqual(sample.copied);
    expect(button.getAttribute('aria-label')).toBe(`${sample.copied} · ${sample.actions[index]}`);
    writeText.mockRejectedValueOnce(new Error('Clipboard denied'));
    await act(async () => button.click());
    expect(window.getSelection()?.toString()).toEqual(value);
    expect(button.getAttribute('aria-label')).toBe(sample.actions[index]);
    expect(status).toHaveProperty('textContent', expect.stringMatching(/系统复制命令|Copy command/));
  }
});

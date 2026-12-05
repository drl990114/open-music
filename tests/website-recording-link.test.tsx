// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkExcerpt } from '../apps/website/src/components/work-excerpt';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['error', 'ended'] as const)('plays on the first retry after %s even when the browser still reports unpaused', async state => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(() => root.render(<WorkExcerpt src="/clip.mp3" title="Study" locale="en">Cover</WorkExcerpt>));
    const audio = element.querySelector('audio')!;
    const action = element.querySelector('a')!;
    Object.defineProperties(audio, {
      paused: { value: false },
      ended: { value: state === 'ended' },
      error: { value: state === 'error' ? { code: 4 } : null },
    });
    const play = vi.spyOn(audio, 'play').mockResolvedValue();
    const load = vi.spyOn(audio, 'load').mockImplementation(() => {});
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {});
    await act(() => { audio.dispatchEvent(new Event(state)); });
    if (state === 'error') expect(action.textContent).toContain('Try again');
    await act(async () => action.click());
    expect(pause).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(state === 'error' ? 1 : 0);
    expect(play).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
    element.remove();
  }
});

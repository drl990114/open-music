// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkExcerpt } from '../apps/website/src/components/work-excerpt';
import { WorkRecording } from '../apps/website/src/components/work-recording';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps excerpt progress when paused and clears it at the end', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(() => root.render(<WorkExcerpt src="/clip.mp3" title="Study" locale="en">Cover</WorkExcerpt>));
    const audio = element.querySelector('audio')!;
    vi.spyOn(audio, 'pause').mockImplementation(() => {});
    Object.defineProperty(audio, 'duration', { value: 12 });
    audio.currentTime = 4.35;
    await act(() => {
      for (const name of ['durationchange', 'playing', 'timeupdate']) audio.dispatchEvent(new Event(name));
    });
    expect(element.querySelector('a')?.textContent).toContain('0:04 / 0:12');
    await act(() => { audio.dispatchEvent(new Event('pause')); });
    expect(element.querySelector('a')?.textContent).toContain('Resume excerpt');
    expect(element.querySelector('a')?.textContent).toContain('0:04 / 0:12');
    await act(() => { audio.dispatchEvent(new Event('ended')); });
    expect(element.querySelector('a')?.textContent).not.toContain('0:04');
    expect(element.querySelector('a')?.textContent).toContain('Play 12 seconds');
  } finally {
    await act(() => root.unmount());
  }
});

it('keeps the cover in sync when jumping mid-playback without a second playing event', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(() => root.render(<WorkRecording source="/song.mp3" title="Study" locale="en" artwork="/cover.webp"
      duration="2:35" cueSeconds={48} cue="Bridge" cover="Cover" />));
    const audio = element.querySelector('audio')!;
    const [cover, cue] = element.querySelectorAll('a');
    expect(cover.dataset.recordingFor).toBe(audio.id);
    vi.spyOn(audio, 'pause').mockImplementation(() => {});
    vi.spyOn(audio, 'play').mockResolvedValue();
    Object.defineProperties(audio, { duration: { value: 154.75 }, paused: { value: false } });
    await act(() => {
      audio.dispatchEvent(new Event('durationchange'));
      audio.dispatchEvent(new Event('playing'));
    });
    await act(async () => cue.click());
    await act(() => { audio.dispatchEvent(new Event('timeupdate')); });
    expect(audio.currentTime).toBe(48);
    expect(cover.getAttribute('aria-label')).toBe('Pause · Study · 2:34');
    expect(cover.textContent).toContain('0:48 / 2:34');
  } finally {
    await act(() => root.unmount());
  }
});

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

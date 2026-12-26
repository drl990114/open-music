// @vitest-environment jsdom
import { act, Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkExcerpt } from '../apps/website/src/components/work-excerpt';
import { WorkRecording } from '../apps/website/src/components/work-recording';
import { playback } from '../apps/website/src/lib/media-coordinator';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['play', 'cancel', 'fail'] as const)('waits for actual metadata before jumping to a recording cue: %s', async action => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(() => root.render(<WorkRecording source="/song.mp3" title="Study" locale="en" artwork="/cover.webp"
      duration="2:35" cueSeconds={48} cue="Bridge" cover="Cover" />));
    const audio = element.querySelector('audio')!;
    const [cover, cue] = element.querySelectorAll('a');
    let clock = 0, duration = Number.NaN, paused = true;
    const seek = vi.fn((time: number) => { clock = time; });
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    Object.defineProperties(audio, {
      duration: { get: () => duration }, paused: { get: () => paused },
      currentTime: { get: () => clock, set: seek },
    });
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => { paused = true; });
    const play = vi.spyOn(audio, 'play').mockReturnValue(held);
    await act(async () => cue!.click());
    await act(async () => cue!.click());
    expect(cover!.getAttribute('aria-label')).toContain('Cancel loading');
    expect(play).toHaveBeenCalledOnce();
    expect(seek).not.toHaveBeenCalled();
    if (action === 'cancel') {
      await act(async () => cover!.click());
      expect(pause).toHaveBeenCalledOnce();
      expect(play).toHaveBeenCalledOnce();
    } else if (action === 'fail') {
      await act(async () => { audio.dispatchEvent(new Event('error')); });
    } else paused = false;
    duration = 46;
    await act(async () => {
      audio.dispatchEvent(new Event('loadedmetadata'));
      audio.dispatchEvent(new Event('durationchange'));
      finish();
    });
    if (action === 'play') {
      expect(seek).toHaveBeenCalledExactlyOnceWith(46);
      expect(cover!.textContent).toContain('0:46 / 0:46');
      expect(cover!.getAttribute('aria-label')).toContain('Pause');
    } else {
      expect(seek).not.toHaveBeenCalled();
      expect(cover!.getAttribute('aria-label')).toContain(action === 'fail' ? 'Try again' : 'Play');
    }
  } finally { await act(() => root.unmount()); }
});

it.each([true, false])('yields a pending recording cue to a newer loop before the native play event (paused: %s)', async waiting => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  const off = playback.subscribe(() => {});
  let release: (() => void) | undefined;
  try {
    await act(() => root.render(<WorkRecording source="/song.mp3" title="Study" locale="en" artwork="/cover.webp"
      duration="2:35" cueSeconds={48} cue="Bridge" cover="Cover" />));
    const audio = element.querySelector('audio')!;
    const [cover, cue] = element.querySelectorAll('a');
    let paused = true, duration = Number.NaN;
    const seek = vi.fn();
    Object.defineProperties(audio, {
      paused: { get: () => paused }, duration: { get: () => duration },
      currentTime: { get: () => 0, set: seek },
    });
    let finish!: () => void;
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => { paused = true; });
    vi.spyOn(audio, 'play').mockImplementation(() => new Promise<void>(resolve => { paused = waiting; finish = resolve; }));
    await act(async () => cue!.click());
    const stop = vi.fn();
    await act(async () => { release = playback.beginAudition(stop); });
    duration = 120;
    await act(async () => {
      audio.dispatchEvent(new Event('play'));
      audio.dispatchEvent(new Event('loadedmetadata'));
      finish();
    });
    expect(stop).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
    expect(pause).toHaveBeenCalledOnce();
    expect(cover!.getAttribute('aria-label')).toContain('Play · Study');
  } finally { release?.(); off(); await act(() => root.unmount()); element.remove(); }
});

it('stops a playing recording if direct cue seeking fails and resumes on the first retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(() => root.render(<WorkRecording source="/song.mp3" title="Study" locale="en" artwork="/cover.webp"
      duration="2:35" cueSeconds={48} cue="Bridge" cover="Cover" />));
    const audio = element.querySelector('audio')!;
    const [cover, cue] = element.querySelectorAll('a');
    let paused = false;
    Object.defineProperties(audio, {
      paused: { get: () => paused }, duration: { value: 120 },
      currentTime: { get: () => 3, set: () => { throw new DOMException('Not ready', 'InvalidStateError'); } },
    });
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => { paused = true; });
    const play = vi.spyOn(audio, 'play').mockImplementation(async () => { paused = false; });
    await act(async () => cue!.click());
    expect(cover!.getAttribute('aria-label')).toContain('Try again');
    expect(pause).toHaveBeenCalledOnce();
    await act(async () => cover!.click());
    expect(play).toHaveBeenCalledOnce();
    expect(cover!.getAttribute('aria-label')).toContain('Pause');
  } finally { await act(() => root.unmount()); }
});

it('drops the old cue and late promise when a different recording reuses the player', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  const recording = (source: string) => <WorkRecording source={source} title={source} locale="en"
    artwork="/cover.webp" duration="2:35" cueSeconds={48} cue="Bridge" cover="Cover" />;
  try {
    await act(() => root.render(recording('/first.mp3')));
    const audio = element.querySelector('audio')!;
    const [cover, cue] = element.querySelectorAll('a');
    vi.spyOn(audio, 'pause').mockImplementation(() => {});
    let reject!: (error: Error) => void;
    const play = vi.spyOn(audio, 'play').mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
    await act(async () => cue!.click());
    await act(() => root.render(recording('/other.mp3')));
    Object.defineProperty(audio, 'duration', { value: 150 });
    await act(async () => {
      audio.dispatchEvent(new Event('emptied'));
      audio.dispatchEvent(new Event('loadedmetadata'));
      reject(new Error('Old request'));
    });
    expect(audio.currentTime).toBe(0);
    expect(cover!.getAttribute('aria-label')).toBe('Play · /other.mp3 · 2:30');
    expect(element.querySelector('[role="status"]')).toBeNull();
    play.mockResolvedValueOnce();
    await act(async () => cover!.click());
    expect(play).toHaveBeenCalledTimes(2);
    expect(cover!.getAttribute('aria-label')).toContain('Play · /other.mp3');
  } finally { await act(() => root.unmount()); }
});

it('only renders a full recording clock at visible second boundaries and labels paused audio', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const element = document.createElement('div');
  const root = createRoot(element);
  const render = vi.fn();
  try {
    await act(() => root.render(<Profiler id="cover" onRender={render}>
      <WorkRecording source="/song.mp3" title="Study" locale="en" artwork="/cover.webp"
        duration="2:35" cueSeconds={48} cue="Bridge" cover="Cover" />
    </Profiler>));
    const audio = element.querySelector('audio')!;
    vi.spyOn(audio, 'pause').mockImplementation(() => {});
    const tick = (at: number) => act(async () => {
      audio.currentTime = at;
      audio.dispatchEvent(new Event('timeupdate'));
    });
    await tick(11.1);
    await tick(11.2);
    render.mockClear();
    for (const fraction of [.3, .4, .5, .6, .7, .8, .9]) await tick(11 + fraction);
    expect(render).not.toHaveBeenCalled();
    await tick(12.1);
    expect(render).toHaveBeenCalledOnce();
    await act(async () => { audio.dispatchEvent(new Event('pause')); });
    expect(element.querySelector('a')?.getAttribute('aria-label')).toBe('Resume · Study · 2:35');
    expect(element.querySelector('a')?.textContent).toContain('0:12 / 2:35');
  } finally { await act(() => root.unmount()); }
});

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

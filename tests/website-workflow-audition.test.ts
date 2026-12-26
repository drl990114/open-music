import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowAudition } from '../apps/website/src/lib/workflow-audition';
import { SynchronizedLoop } from '../apps/website/src/lib/synchronized-loop';

function fakeContext(capacity = 4) {
  const connect = vi.fn().mockReturnValue({ connect: vi.fn() });
  const sources = Array.from({ length: capacity }, () => ({ start: vi.fn(), stop: vi.fn(), connect, disconnect: vi.fn(), onended: undefined as undefined | (() => void), loop: false, loopStart: 0, loopEnd: 0 }));
  const gains = sources.map(() => ({ disconnect: vi.fn(), gain: { value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() } }));
  let voices = 0;
  let channels = 0;
  return {
    currentTime: 10, destination: {}, resume: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    suspend: vi.fn().mockResolvedValue(undefined),
    createGain: () => gains[channels++]!, createBufferSource: () => sources[voices++]!,
    decodeAudioData: vi.fn().mockResolvedValue({ duration: 5 }), sources, gains,
  };
}

describe('workflow A/B audition', () => {
  let context: ReturnType<typeof fakeContext>;
  let fetchAudio: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    context = fakeContext();
    vi.stubGlobal('AudioContext', function () { return context; });
    fetchAudio = vi.fn().mockImplementation(() => Promise.resolve(new Response(new ArrayBuffer(4))));
    vi.stubGlobal('fetch', fetchAudio);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([0, .3, 1.25, 7.8, 100, 3600])('aligns exact 7/8 boundaries to the next pulse from %s seconds', start => {
    vi.useFakeTimers();
    context.currentTime = start;
    const loop = new SynchronizedLoop(['band'], () => '/fixture', 'full', 'band');
    const buffers = [{ duration: 4, length: 192000 } as AudioBuffer];
    const step = vi.fn();
    try {
      loop.start(buffers);
      loop.watchSteps(14, step);
      for (let i = 1; i <= 14; i++) {
        context.currentTime = start + .015 + 4 * i / 14 - .0001;
        vi.advanceTimersByTime(310);
        expect(step).toHaveBeenLastCalledWith(i - 1);
        context.currentTime = start + .015 + 4 * i / 14;
        vi.advanceTimersByTime(16);
        expect(step).toHaveBeenLastCalledWith(i % 14);
      }
      loop.pause();
      loop.start(buffers);
      expect(context.sources[1]!.start).toHaveBeenCalledWith(context.currentTime + .015, 0);
    } finally { loop.dispose(); }
  });

  it('tracks the audio clock through a delayed wake-up, a wrap, switching and resuming', async () => {
    vi.useFakeTimers();
    const player = new WorkflowAudition();
    const step = vi.fn();
    player.start(await player.prepare());
    player.watchSteps(8, step);
    expect(step).toHaveBeenCalledWith(0);
    expect(vi.getTimerCount()).toBe(1);
    context.currentTime = 12.75;
    vi.advanceTimersByTime(650);
    expect(step.mock.calls).toEqual([[0], [4]]);
    player.select('original');
    expect(step).toHaveBeenCalledTimes(2);
    context.currentTime = 15.8;
    vi.advanceTimersByTime(410);
    expect(step).toHaveBeenLastCalledWith(1);
    player.pause();
    expect(vi.getTimerCount()).toBe(0);
    context.currentTime = 23;
    player.start(await player.prepare());
    const unsubscribe = player.watchSteps(8, step);
    expect(step.mock.calls).toEqual([[0], [4], [1], [1]]);
    unsubscribe?.();
    expect(vi.getTimerCount()).toBe(0);
    player.dispose();
  });

  it('focuses one bar on the shared clock, resuming and returning to both bars without another decode', async () => {
    vi.useFakeTimers();
    context = fakeContext(10);
    const player = new WorkflowAudition();
    const step = vi.fn();
    const loading = player.prepare();
    player.focusBar(1);
    const buffers = await loading;
    expect(context.sources[0]!.start).not.toHaveBeenCalled();
    player.start(buffers);
    player.watchSteps(8, step);
    expect(step).toHaveBeenLastCalledWith(4);
    for (const source of context.sources.slice(0, 2)) {
      expect(source).toMatchObject({ loopStart: 2.5, loopEnd: 5 });
      expect(source.start).toHaveBeenCalledWith(10.015, 2.5);
    }
    context.currentTime = 13.25;
    vi.advanceTimersByTime(750);
    expect(step).toHaveBeenLastCalledWith(5);
    player.select('original');
    player.focusBar(1);
    expect(context.sources[2]!.start).not.toHaveBeenCalled();
    player.pause();
    expect(vi.getTimerCount()).toBe(0);
    context.currentTime = 14;
    player.start(await player.prepare());
    expect(context.sources[2]!.start).toHaveBeenCalledWith(14.015, expect.closeTo(3.235, 5));
    player.watchSteps(8, step);
    expect(step).toHaveBeenLastCalledWith(5);
    context.currentTime = 16;
    player.focusBar(0);
    expect(step).toHaveBeenLastCalledWith(0);
    expect(vi.getTimerCount()).toBe(1);
    expect(context.sources[2]!.stop).toHaveBeenCalledOnce();
    expect(context.sources[3]!.stop).toHaveBeenCalledOnce();
    expect(context.gains[2]!.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 16.015, .004);
    expect(context.gains[4]!.gain.setTargetAtTime).toHaveBeenCalledWith(1, 16.015, .004);
    for (const source of context.sources.slice(4, 6)) {
      expect(source).toMatchObject({ loopStart: 0, loopEnd: 2.5 });
      expect(source.start).toHaveBeenCalledWith(16.015, 0);
    }
    context.currentTime = 17;
    player.focusBar(undefined);
    expect(context.sources[6]).toMatchObject({ loopStart: 0, loopEnd: 5 });
    context.currentTime = 21.995;
    vi.advanceTimersByTime(1000);
    expect(step).toHaveBeenLastCalledWith(7);
    player.pause();
    player.focusBar(1);
    expect(context.sources[8]!.start).not.toHaveBeenCalled();
    player.start(await player.prepare());
    expect(context.sources[8]!.start).toHaveBeenCalledWith(expect.any(Number), 2.5);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(2);
    expect(fetchAudio).toHaveBeenCalledTimes(2);
    player.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('releases both sets of voices and the beat clock on a failed bar switch', async () => {
    vi.useFakeTimers();
    const player = new WorkflowAudition();
    player.start(await player.prepare());
    player.watchSteps(8, vi.fn());
    context.sources[3]!.start.mockImplementationOnce(() => { throw new Error('Cannot start'); });
    expect(() => player.focusBar(1)).toThrow('Cannot start');
    expect(vi.getTimerCount()).toBe(0);
    for (const source of context.sources.slice(0, 3)) expect(source.stop).toHaveBeenCalledOnce();
    player.dispose();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('disconnects current and fading voices on disposal without waiting for the closed clock', async () => {
    vi.useFakeTimers();
    context = fakeContext(6);
    const player = new WorkflowAudition();
    player.start(await player.prepare());
    player.watchSteps(8, vi.fn());
    player.focusBar(0);
    player.focusBar(1);
    const queuedEnd = context.sources[0]!.onended!;
    expect(context.sources[0]!.disconnect).not.toHaveBeenCalled();
    player.dispose();
    expect(context.sources[0]!.disconnect).toHaveBeenCalledOnce();
    queuedEnd();
    player.dispose();
    for (const [index, source] of context.sources.entries()) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.disconnect).toHaveBeenCalledOnce();
      expect(context.gains[index]!.disconnect).toHaveBeenCalledOnce();
      expect(source.onended).toBeNull();
    }
    expect(context.suspend).not.toHaveBeenCalled();
    expect(context.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('suspends only after the last fading take and keeps decoded samples for a later resume', async () => {
    context = fakeContext(6);
    const player = new WorkflowAudition();
    player.start(await player.prepare());
    player.focusBar(1);
    player.pause();
    for (const i of [1, 2, 3]) context.sources[i]!.onended!();
    expect(context.suspend).not.toHaveBeenCalled();
    context.sources[0]!.onended!();
    expect(context.suspend).toHaveBeenCalledOnce();
    player.start(await player.prepare());
    expect(context.resume).toHaveBeenCalledTimes(2);
    expect(context.decodeAudioData).toHaveBeenCalledTimes(2);
    const queuedEnd = context.sources.slice(4).map(source => source.onended!);
    player.dispose();
    for (const end of queuedEnd) end();
    expect(context.suspend).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('does not suspend a new unlock when an old fade completes before resume resolves', async () => {
    const player = new WorkflowAudition();
    player.start(await player.prepare());
    player.pause();
    let finish!: () => void;
    context.resume.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const resuming = player.prepare();
    for (const source of context.sources.slice(0, 2)) source.onended!();
    expect(context.suspend).not.toHaveBeenCalled();
    finish();
    player.start(await resuming);
    expect(context.sources[2]!.start).toHaveBeenCalledOnce();
    player.dispose();
  });

  it('returns whole step indexes even when the requested pulse grid is odd', async () => {
    vi.useFakeTimers();
    const player = new WorkflowAudition();
    player.focusBar(1);
    player.start(await player.prepare());
    const step = vi.fn();
    player.watchSteps(7, step);
    expect(step).toHaveBeenLastCalledWith(3);
    context.currentTime = 12.45;
    vi.advanceTimersByTime(500);
    expect(step).toHaveBeenLastCalledWith(6);
    context.currentTime = 12.6;
    vi.advanceTimersByTime(100);
    expect(step).toHaveBeenLastCalledWith(3);
    player.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('schedules both takes on one clock and switches the mix without seeking or starting new voices', async () => {
    const player = new WorkflowAudition();
    player.select('original');
    const buffers = await player.prepare();
    expect(fetchAudio.mock.calls.map(([url]) => url)).toEqual([
      '/audio/night-drive-original-loop.flac', '/audio/night-drive-candidate-loop.flac',
    ]);
    player.start(buffers);
    for (const source of context.sources.slice(0, 2)) {
      expect(source.start).toHaveBeenCalledWith(10.015, 0);
      expect(source).toMatchObject({ loop: true, loopStart: 0, loopEnd: 5 });
    }
    context.currentTime = 11;
    player.select('candidate');
    player.select('candidate');
    expect(context.gains[0]!.gain.setTargetAtTime).toHaveBeenCalledTimes(2);
    expect(context.gains[0]!.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 11, .004);
    expect(context.gains[1]!.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 11, .004);
    expect(context.sources[0]!.start).toHaveBeenCalledOnce();
    expect(context.sources[2]!.start).not.toHaveBeenCalled();
    player.dispose();
    player.dispose();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('cancels a late response body before decoding and never restarts a disposed player', async () => {
    const player = new WorkflowAudition();
    let finish!: (buffer: ArrayBuffer) => void;
    const body = new Promise<ArrayBuffer>(resolve => { finish = resolve; });
    const arrayBuffer = vi.fn(() => body);
    fetchAudio.mockResolvedValue({ ok: true, arrayBuffer });
    const loading = player.prepare();
    await Promise.resolve();
    expect(arrayBuffer).toHaveBeenCalledTimes(2);
    player.dispose();
    finish(new ArrayBuffer(4));
    await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
    expect(context.decodeAudioData).not.toHaveBeenCalled();
    await expect(player.prepare()).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchAudio).toHaveBeenCalledTimes(2);
    expect(context.resume).toHaveBeenCalledOnce();
  });

  it('stops every scheduled voice if a second take fails to start', async () => {
    const player = new WorkflowAudition();
    const buffers = await player.prepare();
    context.sources[1]!.start.mockImplementation(() => { throw new Error('Start failed'); });
    expect(() => player.start(buffers)).toThrow('Start failed');
    expect(context.sources[0]!.stop).toHaveBeenCalledOnce();
    expect(context.sources[1]!.disconnect).toHaveBeenCalledOnce();
    expect(context.gains[1]!.disconnect).toHaveBeenCalledOnce();
    player.dispose();
    expect(context.sources[0]!.stop).toHaveBeenCalledOnce();
  });

  it('resumes from the same beat after the loop wraps, using the cached pair', async () => {
    const player = new WorkflowAudition();
    player.start(await player.prepare());
    context.currentTime = 16.015;
    player.pause();
    expect(context.sources[0]!.stop).toHaveBeenCalledOnce();
    context.currentTime = 30;
    player.start(await player.prepare());
    for (const source of context.sources.slice(2)) {
      expect(source.start.mock.calls[0]![0]).toBeCloseTo(30.015);
      expect(source.start.mock.calls[0]![1]).toBeCloseTo(1);
    }
    expect(fetchAudio).toHaveBeenCalledTimes(2);
    player.dispose();
  });

  it('retries an incomplete download and refuses to play a truncated take', async () => {
    const player = new WorkflowAudition();
    fetchAudio.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(player.prepare()).rejects.toThrow();
    expect(await player.prepare()).toHaveLength(2);
    expect(() => player.start([{ duration: 4 }, { duration: 10 }] as AudioBuffer[])).toThrow();
    expect(() => player.start([{ duration: 5 }] as AudioBuffer[])).toThrow();
    expect(() => player.start([{ duration: 5 }, { duration: NaN }] as AudioBuffer[])).toThrow();
    expect(context.sources[0]!.start).not.toHaveBeenCalled();
    player.dispose();
  });
});

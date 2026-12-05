import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowAudition } from '../apps/website/src/lib/workflow-audition';

function fakeContext() {
  const connect = vi.fn().mockReturnValue({ connect: vi.fn() });
  const sources = Array.from({ length: 4 }, () => ({ start: vi.fn(), stop: vi.fn(), connect, loop: false, loopStart: 0, loopEnd: 0 }));
  const gains = sources.map(() => ({ gain: { value: 0, setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() } }));
  let voices = 0;
  let channels = 0;
  return {
    currentTime: 10, destination: {}, resume: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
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
  afterEach(() => vi.unstubAllGlobals());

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
    expect(context.gains[0]!.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 11, .004);
    expect(context.gains[1]!.gain.setTargetAtTime).toHaveBeenLastCalledWith(1, 11, .004);
    expect(context.sources[0]!.start).toHaveBeenCalledOnce();
    expect(context.sources[2]!.start).not.toHaveBeenCalled();
    player.dispose();
    expect(context.close).toHaveBeenCalledOnce();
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
    expect(context.sources[0]!.start).not.toHaveBeenCalled();
    player.dispose();
  });
});

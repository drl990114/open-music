// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { playback } from '../apps/website/src/lib/media-coordinator';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

function track(tag: 'audio' | 'video') {
  const node = document.createElement(tag);
  document.body.append(node);
  let paused = true;
  const pause = vi.spyOn(node, 'pause').mockImplementation(() => { paused = true; });
  Object.defineProperty(node, 'paused', { get: () => paused });
  return { node, pause, play() { paused = false; node.dispatchEvent(new Event('play')); } };
}

it('shares a single native listener, ignores stale play events and transfers control across transports', () => {
  const listen = vi.spyOn(document, 'addEventListener');
  const first = track('audio');
  const second = track('video');
  const stop = vi.fn();
  const follow = vi.fn();
  const off = playback.subscribe(follow);
  const other = playback.subscribe(() => {});
  try {
    expect(listen.mock.calls.filter(([name]) => name === 'play')).toHaveLength(1);
    first.play();
    second.play();
    expect(first.pause).toHaveBeenCalledOnce();
    first.node.dispatchEvent(new Event('play'));
    expect(second.pause).not.toHaveBeenCalled();
    const release = playback.beginAudition(stop);
    expect(second.pause).toHaveBeenCalledOnce();
    expect(follow).toHaveBeenLastCalledWith(null);
    first.play();
    expect(stop).toHaveBeenCalledOnce();
    release();
    expect(follow).toHaveBeenLastCalledWith(first.node);
    window.dispatchEvent(new Event('pagehide'));
    expect(first.pause).toHaveBeenCalledTimes(2);
  } finally { off(); other(); }
});

it('cancels the previous decoding loop and ignores its late cleanup', () => {
  const first = vi.fn(), second = vi.fn();
  const releaseFirst = playback.beginAudition(first);
  const releaseSecond = playback.beginAudition(second);
  try {
    expect(first).toHaveBeenCalledOnce();
    releaseFirst();
    track('audio').play();
    expect(second).toHaveBeenCalledOnce();
  } finally { releaseSecond(); }
});

it('recognizes a recording started before hydration and releases a closed loop', () => {
  const audio = track('audio');
  audio.play();
  const stop = vi.fn();
  const release = playback.beginAudition(stop);
  expect(audio.pause).toHaveBeenCalledOnce();
  release();
  audio.play();
  expect(stop).not.toHaveBeenCalled();
});

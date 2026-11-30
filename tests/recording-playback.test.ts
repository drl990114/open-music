// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MusicPreviewSession, RecordingPlayback } from '../apps/desktop/src/renderer/recording-playback';

const original = { id: 'flac', runId: 'take', durationSeconds: 54.96 };
const previewURL = 'openmusic://app/__music/test';
let invoke: ReturnType<typeof vi.fn>;
let media: HTMLAudioElement;
let play: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  invoke = vi.fn(async (method: string) => method === 'music.preview' ? previewURL : undefined);
  vi.stubGlobal('openMusic', { invoke });
  media = document.createElement('audio');
  let paused = true;
  Object.defineProperty(media, 'paused', { get: () => paused });
  play = vi.spyOn(media, 'play').mockImplementation(async () => { paused = false; });
  vi.spyOn(media, 'pause').mockImplementation(() => { paused = true; });
  vi.spyOn(media, 'load').mockImplementation(() => {});
  vi.stubGlobal('Audio', vi.fn(function Audio() { return media; }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('workspace recording playback', () => {
  it('defaults to original, seeks before first play, and stops on score preview', async () => {
    const recording = new RecordingPlayback(new MusicPreviewSession('project'), vi.fn(), vi.fn());
    expect(recording.getState()).toMatchObject({ available: false, mode: 'score' });
    recording.setSource(original.runId, original);
    expect(recording.getState()).toMatchObject({ available: true, mode: 'recording', duration: 54960 });
    await recording.seek(22000);
    expect(invoke).not.toHaveBeenCalled();
    await recording.play();
    expect(invoke).toHaveBeenCalledExactlyOnceWith('music.preview', { projectId: 'project', assetId: 'flac' });
    expect(media.currentTime).toBe(22);
    expect(play).toHaveBeenCalledOnce();
    expect(recording.getState().playing).toBe(true);
    recording.select('score');
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('music.clearPreview', { projectId: 'project' }));
    expect(recording.getState()).toMatchObject({ mode: 'score', playing: false });
    expect(media.src).toBe('');
  });

  it('defaults to a recovered recording without undoing a deliberate score selection', () => {
    const recording = new RecordingPlayback(new MusicPreviewSession('project'), vi.fn(), vi.fn());
    recording.setSource(original.runId, undefined, true);
    expect(recording.getState()).toMatchObject({ mode: 'recording', loading: true });
    recording.setSource(original.runId, undefined);
    expect(recording.getState()).toMatchObject({ mode: 'score', available: false });
    recording.setSource(original.runId, original);
    expect(recording.getState()).toMatchObject({ mode: 'recording', available: true });
    recording.select('score');
    recording.setSource(original.runId, { ...original });
    expect(recording.getState().mode).toBe('score');
  });

  it('ignores a late grant from the bottom player once the song dialog owns playback', async () => {
    const session = new MusicPreviewSession('project');
    const recording = new RecordingPlayback(session, vi.fn(), vi.fn());
    let authorize: (url: string) => void = () => {};
    invoke.mockImplementationOnce(() => new Promise<string>(resolve => { authorize = resolve; }));
    recording.setSource(original.runId, original);
    const pending = recording.play();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    const dialog = Symbol();
    const dialogPreview = session.open(dialog, 'other-flac', vi.fn());
    authorize(previewURL);
    await pending;
    await expect(dialogPreview).resolves.toBe(previewURL);
    recording.select('score');
    expect(play).not.toHaveBeenCalled();
    expect(invoke.mock.calls).toEqual([
      ['music.preview', { projectId: 'project', assetId: 'flac' }],
      ['music.preview', { projectId: 'project', assetId: 'other-flac' }],
    ]);
    session.release(dialog);
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('music.clearPreview', { projectId: 'project' }));
  });
});

// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { PlayerPane, type PlayerHandle } from '../apps/desktop/src/renderer/PlayerPane';
import type { ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import type { ScorePlayer, SongDocument } from '@local-score/engine';
import type { MountPlayerOptions } from '../packages/player-ui/src/mount-player';
import { createIndependentScorePlayer } from '../packages/engine/src/independent/player';
import type { IndependentAudioPlayer } from '../packages/engine/src/independent/audio';
import type { IndependentNotationView } from '../packages/engine/src/independent/notation';
import { scoreFixture } from './score-fixture';

const mocks = vi.hoisted(() => ({ mount: vi.fn(), load: vi.fn(), replaceDocument: vi.fn(), destroy: vi.fn(), configure: vi.fn(), unsubscribe: vi.fn(), selectContext: vi.fn() }));
vi.mock('@local-score/player-ui', () => ({ mountPlayer: mocks.mount }));
vi.mock('@local-score/engine', () => ({ createScorePlayer: vi.fn() }));
vi.mock('@local-score/player-ui/independent-assets', () => ({ createIndependentPlayerAssets: vi.fn(() => ({})) }));
vi.mock('@local-score/engine/independent/worklets/playback?worker&url', () => ({ default: '/fixture-worklet' }));
let root: Root; let container: HTMLDivElement;
const realPlayers: ScorePlayer[] = [];
let hostError: (error: unknown) => void;
const initial = { song: scoreFixture(), editorRevision: 0 };
function deferred() { let resolve!: () => void; let reject!: (cause: unknown) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function render() { await act(async () => { root.render(<PlayerPane initial={initial} language="en" theme="light" />); await new Promise(resolve => setTimeout(resolve, 0)); }); }
beforeAll(async () => { await import('@local-score/player-ui/i18n'); });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.clearAllMocks(); mocks.load.mockReset(); mocks.selectContext.mockReset(); mocks.configure.mockResolvedValue(undefined);
  mocks.mount.mockImplementation((_node, options) => {
    hostError = options.host.onError;
    options.host.onReady({ pause: vi.fn(), load: mocks.load, replaceDocument: mocks.replaceDocument, setContextSelection: mocks.selectContext, getState: () => ({ song: initial.song, editor: { revision: 0, selection: undefined } }), on: () => mocks.unsubscribe, configure: mocks.configure }, { load: mocks.load });
    return { destroy: mocks.destroy };
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); await Promise.all(realPlayers.splice(0).map(player => player.destroy())); container.remove(); vi.unstubAllGlobals(); });

function bandSnapshot(partIds = [3, 8, 21]): ScoreSnapshot {
  const song = scoreFixture();
  song.parts = partIds.map(partId => ({ ...structuredClone(song.parts[0]!), partId, name: `Part ${partId}` }));
  song.defaultTrack = partIds[0]!;
  return { song, editorRevision: 0, selection: { partId: partIds.at(-1)!, measure: 0, voice: 0, beat: 0, string: 0 } };
}

// Keep the real document session and context selection through candidate restore;
// only the UI mount and device adapters are replaced.
async function renderRealPlayer(snapshot: ScoreSnapshot, preview = false) {
  vi.stubGlobal('ResizeObserver', undefined);
  class Audio extends EventTarget {
    cursor = 0; duration = 1000; playing = false; speed = 100; metronome = false; countIn = false;
    mix = []; position = { cursor: 0, loopStart: 0, loopEnd: 0 }; outputLevel = 0;
    soundfont = { name: 'Test', sf2Url: '/fixture.sf2', gain: 1 }; trackSoundfonts = {}; status = 'ready';
    setSong = vi.fn(async (_song: SongDocument) => {});
    updateSong = vi.fn(async () => {});
    synchronizeTimeline = vi.fn(async () => {});
    configure = vi.fn(async () => {});
    selectTrack = vi.fn(async () => {});
    pause = vi.fn(() => { this.playing = false; });
    seek = vi.fn(async () => {});
    measureLoop = vi.fn((): [number, number] => [100, 900]);
    playMeasureLoop = vi.fn(async () => {});
    restoreMeasureLoop = vi.fn(async (_start: number, _end: number, _progress: number, resume: boolean) => { this.playing = resume; });
    destroy = vi.fn(async () => {});
    positionAt = () => undefined;
    timeAt = () => 0;
  }
  const audio = new Audio();
  const view = {
    render: vi.fn(async () => ({ lineCount: 1, diagnostics: [] })),
    setContextSelection: vi.fn(), setTheme: vi.fn(), moveCursor: vi.fn(), destroy: vi.fn(),
  };
  let player!: ScorePlayer;
  mocks.mount.mockImplementationOnce((node: HTMLElement, options: MountPlayerOptions) => {
    player = createIndependentScorePlayer({ container: node, contextSelection: options.contextSelection, assets: {
      soundfont: audio.soundfont, playbackWorklet: '/fixture-worklet',
      samples: { counts: Array.from({ length: 8 }, (_, index) => `/fixture-count-${index}.wav`) },
    } }, {
      audio: () => audio as unknown as IndependentAudioPlayer,
      notation: () => view as unknown as IndependentNotationView,
    });
    realPlayers.push(player);
    options.host!.onReady!(player, {
      load: async (song, recovery) => {
        if (song instanceof File) throw new Error('This host fixture loads score documents');
        await player.load(song, recovery);
      },
      loadSample: vi.fn(), newScore: vi.fn(),
    });
    return { destroy: () => { void player.destroy(); } };
  });
  const ref = createRef<PlayerHandle>();
  const onSnapshot = vi.fn();
  const onContextSelection = vi.fn();
  await act(async () => {
    root.render(<PlayerPane ref={ref} preview={preview} initial={snapshot} language="en" theme="light" onSnapshot={onSnapshot} onContextSelection={onContextSelection} />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(container.querySelector('[role=alert]')).toBeNull();
  expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(false);
  return { player, ref, onSnapshot, onContextSelection, audio, replaceDocument: vi.spyOn(player, "replaceDocument") };
}

it('opens every band part in the real engine even when an old snapshot selects a later part', async () => {
  const { player, onSnapshot } = await renderRealPlayer(bandSnapshot());
  expect(player.getState()).toMatchObject({ scoreView: 'full', visibleTrackIds: [3, 8, 21],
    trackId: 21, editor: { revision: 0, selection: { partId: 21 } } });
  expect(onSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({ song: player.getState().song, editorRevision: 0 }));
});

it.each([
  { label: 'keeps the chosen subset', partIds: [3, 8, 21], expected: [8, 21] },
  { label: 'removes unavailable part IDs', partIds: [3, 21], expected: [21] },
  { label: 'selects all new parts when none survive', partIds: [34, 55], expected: [34, 55] },
])('restoring through the host $label while retaining the document revision', async ({ partIds, expected }) => {
  const { player, ref, onSnapshot, onContextSelection, audio, replaceDocument } = await renderRealPlayer(bandSnapshot());
  await act(async () => player.configure({ scoreView: 'full', visibleTrackIds: [8, 21] }));
  const next = bandSnapshot(partIds);
  next.song.title = 'Accepted arrangement';
  next.editorRevision = 8;
  await act(async () => ref.current!.selectContext({ partId: 8, startMeasure: 0, endMeasure: 0 }));
  next.selection!.partId = partIds[0]!;
  await act(async () => ref.current!.restore(next));
  expect(player.getState()).toMatchObject({ scoreView: 'full', visibleTrackIds: expected,
    editor: { revision: 8 }, song: { title: 'Accepted arrangement' } });
  expect(ref.current!.snapshot()?.song).toEqual(next.song);
  expect(ref.current!.snapshot()?.editorRevision).toBe(8);
  expect(replaceDocument).toHaveBeenCalledExactlyOnceWith(next.song, { documentIdentity: next.identity, documentRevision: 8, selection: next.selection });
  expect(audio.synchronizeTimeline).toHaveBeenCalledOnce();
  expect(audio.setSong).toHaveBeenCalledOnce();
  expect(onSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({ song: next.song, editorRevision: 8 }));
  expect(onContextSelection).toHaveBeenLastCalledWith(undefined);
  expect(player.getState().contextSelection).toBeUndefined();
  expect(mocks.mount).toHaveBeenCalledOnce();
});

it('announces loading and makes the score interactive only after load and configuration complete', async () => {
  const load = deferred(); mocks.load.mockReturnValue(load.promise);
  await render();
  expect(container.querySelector('[aria-busy=true]')).not.toBeNull();
  expect(container.querySelector('[role=status]')?.textContent).toContain('Loading the score');
  expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(true);
  await act(async () => load.resolve());
  expect(container.querySelector('[role=status]')).toBeNull();
  expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(false);
});

it('locates historical context in a passive preview without emitting interactive selection callbacks', async () => {
  const { player, ref, onContextSelection } = await renderRealPlayer(bandSnapshot(), true);
  expect(mocks.mount.mock.calls[0]![1]).toMatchObject({ contextSelection: false });
  await act(async () => ref.current!.selectContext({ partId: 3, startMeasure: 0, endMeasure: 0 }));
  expect(player.getState().contextSelection).toEqual({ partId: 3, startMeasure: 0, endMeasure: 0 });
  expect(onContextSelection).not.toHaveBeenCalled();
  expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(false);
});

it.each([true, false])('maps the preview loop cursor when switching versions with playing=%s', async playing => {
  const { player, ref, audio, replaceDocument } = await renderRealPlayer(bandSnapshot(), true);
  const selection = { partId: 8, startMeasure: 0, endMeasure: 1 };
  const original = bandSnapshot();
  original.song.title = 'Original';
  audio.position = { cursor: 300, loopStart: 100, loopEnd: 900 };
  audio.cursor = 300;
  audio.playing = playing;
  await act(async () => ref.current!.selectContext(selection));
  await act(async () => { expect(await ref.current!.switchPreview(original, selection)).toBe(true); });
  expect(player.getState()).toMatchObject({ song: { title: 'Original' }, contextSelection: selection });
  expect(audio.restoreMeasureLoop).toHaveBeenCalledExactlyOnceWith(0, 1, 0.25, playing);
  expect(replaceDocument).toHaveBeenCalledOnce();
  expect(mocks.mount).toHaveBeenCalledOnce();
});

it('notifies context changes independently of the document revision and snapshot callbacks', async () => {
  const { player, ref, onSnapshot, onContextSelection } = await renderRealPlayer(bandSnapshot());
  const original = ref.current!.snapshot();
  const snapshotCalls = onSnapshot.mock.calls.length;
  onContextSelection.mockClear();
  const selection = { partId: 8, startMeasure: 0, endMeasure: 0 };
  await act(async () => player.setContextSelection(selection));
  expect(onContextSelection).toHaveBeenLastCalledWith(selection);
  expect(onSnapshot).toHaveBeenCalledTimes(snapshotCalls);
  expect(ref.current!.snapshot()).toEqual(original);
  await act(async () => ref.current!.selectContext(undefined));
  expect(onContextSelection).toHaveBeenLastCalledWith(undefined);
  expect(onSnapshot).toHaveBeenCalledTimes(snapshotCalls);
  expect(mocks.mount).toHaveBeenCalledOnce();
});

it('starts a loop through the real engine and translates an unavailable range for the workspace', async () => {
  const { ref, audio, onSnapshot } = await renderRealPlayer(bandSnapshot());
  const snapshotCalls = onSnapshot.mock.calls.length;
  await expect(ref.current!.playContextSelectionLoop()).rejects.toThrow('Select measures to loop first.');
  await act(async () => ref.current!.selectContext({ partId: 8, startMeasure: 0, endMeasure: 1 }));

  await act(async () => ref.current!.playContextSelectionLoop());
  expect(audio.playMeasureLoop).toHaveBeenCalledExactlyOnceWith(0, 1);
  expect(onSnapshot).toHaveBeenCalledTimes(snapshotCalls);

  audio.playMeasureLoop.mockRejectedValueOnce(new Error('选中的小节在演奏顺序中无法连续播放'));
  await expect(ref.current!.playContextSelectionLoop()).rejects.toThrow('The selected measures are not consecutive in playback order.');
});

it('restores the previous selection if the bookmarked range cannot loop, then allows another attempt', async () => {
  const { player, ref, audio } = await renderRealPlayer(bandSnapshot());
  const previous = { partId: 8, startMeasure: 0, endMeasure: 0 };
  const bookmarked = { partId: 8, startMeasure: 1, endMeasure: 1 };
  await act(async () => ref.current!.selectContext(previous));
  audio.playMeasureLoop.mockRejectedValueOnce(new Error('选中的小节在演奏顺序中无法连续播放'));
  await act(async () => {
    await expect(ref.current!.playContextSelectionLoop(bookmarked)).rejects.toThrow('not consecutive');
  });
  expect(player.getState().contextSelection).toEqual(previous);
  await act(async () => ref.current!.playContextSelectionLoop(bookmarked));
  expect(audio.playMeasureLoop).toHaveBeenLastCalledWith(1, 1);
  expect(player.getState().contextSelection).toEqual(bookmarked);
});

it.each(['track', 'full'] as const)('reveals a hidden bookmark in %s view only after playback starts', async scoreView => {
  const { player, ref, audio, onContextSelection } = await renderRealPlayer(bandSnapshot());
  await act(async () => player.configure({ scoreView, visibleTrackIds: [3, 21] }));
  const before = player.getState();
  const hidden = { partId: 8, startMeasure: 1, endMeasure: 1 };
  audio.selectTrack.mockClear();
  onContextSelection.mockClear();
  audio.playMeasureLoop.mockRejectedValueOnce(new Error('Playback failed'));
  await act(async () => {
    await expect(ref.current!.playContextSelectionLoop(hidden, 75)).rejects.toThrow('Playback failed');
  });
  expect(player.getState()).toMatchObject({ trackId: before.trackId, visibleTrackIds: before.visibleTrackIds,
    scoreView, contextSelection: undefined, editor: { selection: before.editor!.selection } });
  expect(onContextSelection).not.toHaveBeenCalled();
  await act(async () => ref.current!.playContextSelectionLoop(hidden, 75));
  expect(audio.playMeasureLoop).toHaveBeenLastCalledWith(1, 1, 75);
  expect(player.getState().contextSelection).toEqual(hidden);
  expect(player.getState().visibleTrackIds).toContain(8);
  expect(audio.selectTrack).not.toHaveBeenCalled();
});

it('keeps a newer selection while waiting for a successful hidden bookmark loop', async () => {
  const { player, ref, audio } = await renderRealPlayer(bandSnapshot());
  await act(async () => player.configure({ scoreView: 'full', visibleTrackIds: [3, 21] }));
  const pending = deferred();
  audio.playMeasureLoop.mockReturnValueOnce(pending.promise);
  const attempt = ref.current!.playContextSelectionLoop({ partId: 8, startMeasure: 0, endMeasure: 1 }, 90);
  const newer = { partId: 21, startMeasure: 1, endMeasure: 1 };
  ref.current!.selectContext(newer);
  pending.resolve();
  await attempt;
  expect(player.getState()).toMatchObject({ visibleTrackIds: [3, 21], contextSelection: newer });
});

it('keeps a newer selection when a pending range loop fails after leaving the picker', async () => {
  const { player, ref, audio } = await renderRealPlayer(bandSnapshot());
  const pending = deferred();
  audio.playMeasureLoop.mockReturnValueOnce(pending.promise);
  const attempt = ref.current!.playContextSelectionLoop({ partId: 8, startMeasure: 0, endMeasure: 1 });
  const newer = { partId: 21, startMeasure: 1, endMeasure: 1 };
  ref.current!.selectContext(newer);
  pending.reject(new Error('Playback failed'));
  await expect(attempt).rejects.toThrow('Playback failed');
  expect(player.getState().contextSelection).toEqual(newer);
});

it('retries an initial load failure, cleans up the failed instance, and preserves score identity', async () => {
  mocks.load.mockRejectedValueOnce(new Error('Soundfont unavailable')).mockResolvedValueOnce(undefined);
  await render();
  expect(container.querySelector('[role=alert]')?.textContent).toContain('Soundfont unavailable');
  const retry = container.querySelector('button')!;
  expect(retry.textContent).toContain('Retry loading score');
  await act(async () => { retry.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(mocks.mount).toHaveBeenCalledTimes(2); expect(mocks.destroy).toHaveBeenCalledTimes(1); expect(mocks.unsubscribe).toHaveBeenCalledTimes(2);
  expect(mocks.load).toHaveBeenNthCalledWith(2, initial.song, { documentIdentity: undefined, documentRevision: 0, selection: undefined });
  expect(container.querySelector('[role=alert]')).toBeNull();
  expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(false);
});

it('loads a replacement document directly and restores the listening presentation', async () => {
  const { player, ref } = await renderRealPlayer(bandSnapshot());
  await act(async () => {
    player.setContextSelection({ partId: 8, startMeasure: 0, endMeasure: 0 });
    await player.configure({ scoreView: 'track' });
  });
  const next = bandSnapshot();
  next.song.title = 'New candidate';
  next.editorRevision = 5;
  await act(async () => ref.current!.restore(next));
  expect(player.getState().scoreView).toBe('track');
  expect(ref.current!.snapshot()?.song.title).toBe('New candidate');
  expect(ref.current!.snapshot()?.editorRevision).toBe(5);
  expect(player.getState().contextSelection).toBeUndefined();
  expect(mocks.mount).toHaveBeenCalledOnce();
});

it('does not offer a destructive remount for playback errors after the player has become ready', async () => {
  mocks.load.mockResolvedValue(undefined); await render();
  await act(async () => hostError(new Error('Audio device unavailable')));
  expect(container.querySelector('[role=alert]')?.textContent).toContain('Audio device unavailable');
  expect(container.textContent).not.toContain('Retry loading score');
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Dismiss player message"]')!.click());
  expect(mocks.mount).toHaveBeenCalledTimes(1); expect(mocks.destroy).not.toHaveBeenCalled();
});

it('ignores a delayed load after the owning view unmounts', async () => {
  const load = deferred(); mocks.load.mockReturnValue(load.promise); await render();
  await act(async () => root.unmount());
  await act(async () => load.resolve());
  expect(mocks.configure).not.toHaveBeenCalled(); expect(mocks.destroy).toHaveBeenCalledTimes(1);
  root = createRoot(container);
});

it('offers recovery when the host reports an asynchronous engine initialization failure before onReady', async () => {
  mocks.mount.mockImplementationOnce((_node, options) => {
    queueMicrotask(() => options.host.onError(new Error('Worker initialization failed')));
    return { destroy: mocks.destroy };
  });
  mocks.load.mockResolvedValue(undefined);
  await render();
  expect(container.querySelector('[aria-busy=true]')).toBeNull();
  expect(container.querySelector('button')?.textContent).toContain('Retry loading score');
  await act(async () => { container.querySelector('button')!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(mocks.mount).toHaveBeenCalledTimes(2);
  expect(container.querySelector('.om-player-root')?.hasAttribute('inert')).toBe(false);
});


it('refuses to restore into an engine whose initial document has not loaded', async () => {
  const load = deferred(); mocks.load.mockReturnValue(load.promise);
  const ref = createRef<PlayerHandle>();
  await act(async () => { root.render(<PlayerPane ref={ref} initial={initial} language="en" theme="light" />); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(ref.current?.snapshot()).toBeUndefined();
  const selection = { partId: initial.song.parts[0]!.partId, startMeasure: 0, endMeasure: 0 };
  expect(ref.current!.currentPractice()).toBeUndefined();
  expect(ref.current!.selectContext(selection)).toBe(false);
  expect(mocks.selectContext).not.toHaveBeenCalled();
  await expect(ref.current!.restore(initial)).rejects.toThrow('The player is not ready');
  await act(async () => load.resolve());
  expect(ref.current?.snapshot()?.song).toEqual(initial.song);
  expect(ref.current!.selectContext(selection)).toBe(true);
  expect(mocks.selectContext).toHaveBeenCalledExactlyOnceWith(selection);
});

it('exports local resource paths for engine-resolved default and track soundfonts', async () => {
  const path = '/soundfont/recorded-gm/Recorded_GM.sf3';
  const engineFont = { name: 'Piano', sf2Url: new URL(path, window.location.href).href, gain: 0.59 };
  mocks.load.mockResolvedValue(undefined);
  mocks.mount.mockImplementationOnce((_node, options) => {
    options.host.onReady({
      pause: vi.fn(), on: () => mocks.unsubscribe, configure: mocks.configure,
      setContextSelection: mocks.selectContext,
      getState: () => ({ song: initial.song, editor: { revision: 0 },
        mix: [{ volume: 75, muted: false, solo: true }], soundfont: engineFont,
        trackSoundfonts: { 3: { ...engineFont, bank: 0, program: 4 } } }),
    }, { load: mocks.load });
    return { destroy: mocks.destroy };
  });
  const ref = createRef<PlayerHandle>();
  await act(async () => {
    root.render(<PlayerPane ref={ref} initial={initial} language="en" theme="light" />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(ref.current!.mix()).toEqual({
    tracks: [{ partId: 3, volume: 75, muted: false, solo: true }],
    soundfont: { ...engineFont, sf2Url: path },
    trackSoundfonts: { 3: { ...engineFont, sf2Url: path, bank: 0, program: 4 } },
  });
  expect(engineFont.sf2Url).toBe(new URL(path, window.location.href).href);
});

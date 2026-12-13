// @vitest-environment jsdom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { ApiMethod, AppEvent, AudioAsset, MusicRun, MusicServiceProfile, ProjectDetail, ScoreSnapshot } from '../apps/desktop/src/shared/contracts';
import { scoreFixture } from './score-fixture';

const scorePlayback = vi.hoisted(() => ({ pause: vi.fn() }));
vi.mock('../apps/desktop/src/renderer/PlayerPane', async () => {
  const React = await import('react');
  return { PlayerPane: React.forwardRef(function MusicTestPlayer({ initial, onPlaybackStart }: { initial: ScoreSnapshot; onPlaybackStart?(): void }, ref) {
    React.useImperativeHandle(ref, () => ({ snapshot: () => initial, pause: scorePlayback.pause, restore: async () => {} }));
    return <button onClick={onPlaybackStart}>Play score</button>;
  }) };
});
import { Settings } from '../apps/desktop/src/renderer/Settings';
import { Workspace } from '../apps/desktop/src/renderer/Workspace';
import { App } from '../apps/desktop/src/renderer/App';

const t = (_zh: string, en: string) => en;
const createdAt = '2026-11-11T00:00:00.000Z';
const settings = { projectsDirectory: '/test', language: 'en' as const, theme: 'light' as const };
const baseURL = 'http://127.0.0.1:8000';
const projectId = 'project';
const song = scoreFixture();
const detail: ProjectDetail = {
  project: { id: projectId, title: 'Music project', directory: '/test/project', createdAt, updatedAt: createdAt, template: 'piano', constraints: '', currentRevisionId: 'r1' },
  revisions: [{ song, id: 'r1', projectId, status: 'accepted', source: 'import', hash: 'fixture', summary: 'Fixture score', createdAt, editorRevision: 0 }],
  messages: [], artifacts: [], runs: [],
};
const track: AudioAsset = { id: 'audio', projectId, runId: 'new', format: 'flac', name: 'Original.flac', path: '/test/original.flac', sha256: 'fixture', bytes: 200, durationSeconds: 12.5, createdAt };
const notation: AudioAsset = { ...track, id: 'abc', format: 'abc', name: 'Original.abc', path: '/test/original.abc' };
function run(overrides: Partial<MusicRun> = {}): MusicRun {
  return { id: 'new', projectId, baseURL, style: 'Mandarin pop', lyrics: '[Verse]\nGood morning', seed: 42, status: 'queued', createdAt, updatedAt: createdAt, ...overrides };
}

let root: Root;
let container: HTMLDivElement;
let listeners: Set<(event: AppEvent) => void>;
let invoke: Mock<(method: ApiMethod, input?: Record<string, unknown>) => Promise<unknown>>;
let profile: MusicServiceProfile | null;
let currentRuns: MusicRun[];
let preferredRun: MusicRun | undefined;
let preferredAudioId: string | undefined;
let pauseAudio: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  pauseAudio = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  HTMLElement.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  listeners = new Set();
  profile = { baseURL, hasKey: true, keyStorage: 'session' };
  currentRuns = [];
  preferredRun = undefined;
  preferredAudioId = undefined;
  scorePlayback.pause.mockClear();
  invoke = vi.fn(async (method: ApiMethod, input?: Record<string, unknown>) => {
    if (method === 'musicService.get') return profile;
    if (method === 'musicService.save') {
      profile = { baseURL: String(input?.baseURL), hasKey: !!input?.apiKey, keyStorage: !input?.apiKey ? 'none' : input?.rememberKey ? 'encrypted' : 'session' };
      return profile;
    }
    if (method === 'musicService.test') return { ok: true, message: 'YuE2 service is ready' };
    if (method === 'music.list') return { runs: currentRuns, preferredRun, preferredAudioId };
    if (method === 'music.create') {
      const added = run({ style: String(input?.style), lyrics: String(input?.lyrics) });
      currentRuns = [added];
      return added;
    }
    if (method === 'music.resume') {
      const updated = run({ status: 'ready', audio: track, score: notation, updatedAt: '2026-11-11T00:00:01.000Z' });
      currentRuns = [updated];
      return updated;
    }
    if (method === 'music.prefer') { preferredAudioId = String(input?.assetId); return; }
    if (method === 'music.preview') return 'openmusic://app/preview/fixture.flac';
    if (method === 'music.saveAs') return true;
    if (method === 'projects.list') return [detail.project];
    if (method === 'projects.open') return detail;
    if (method === 'providers.list') return [];
    if (method === 'settings.get') return settings;
    if (method === 'window.getState') return { platform: 'darwin', focused: true, fullScreen: false, maximized: false };
    if (method === 'runs.events') return [];
  });
  Object.defineProperty(window, 'openMusic', { configurable: true, value: { invoke, onBeforeClose: () => () => {}, subscribe: (listener: (event: AppEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function dialog() { return [...document.querySelectorAll('[role="dialog"]')].at(-1)!; }
function songServicePanel() { return dialog().querySelector('[role="tabpanel"]:not([hidden])')!; }
function button(label: string, scope: ParentNode = dialog()) {
  const found = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === label || item.textContent?.trim() === label);
  expect(found, label).toBeDefined();
  return found!;
}
async function click(label: string, scope?: ParentNode) { await act(async () => button(label, scope).click()); }
async function fill(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function mountWorkspace(onMusicSettings = vi.fn()) {
  await act(async () => root.render(<Workspace initial={detail} profiles={[]} settings={settings} theme="light" t={t} onImport={vi.fn()} onSettings={vi.fn()} onMusicSettings={onMusicSettings} onProjectsChanged={vi.fn()} />));
}

describe('song generation workspace', () => {
  it('creates and adopts an offline score, then opens the recording for that exact take', async () => {
    profile = null;
    const older = run({ id: 'old', style: 'Earlier take', status: 'ready', score: { ...notation, runId: 'old' }, audio: { ...track, id: 'old-audio', runId: 'old' } });
    currentRuns = [older, run({ id: 'audio-only', status: 'ready', style: 'FLAC only', audio: track })];
    const candidate = { ...detail.revisions[0], id: 'melodies', source: 'song' as const, musicRunId: older.id, status: 'candidate' as const, parentId: detail.project.currentRevisionId, summary: 'YuE2 歌曲旋律与和弦' };
    const accepted = { ...candidate, status: 'accepted' as const };
    let saved = false;
    const fallback = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'music.createScore') return candidate;
      if (method === 'music.get') return older;
      if (method === 'revisions.adopt') { saved = true; return accepted; }
      if (method === 'projects.open' && saved) return { ...detail, project: { ...detail.project, currentRevisionId: accepted.id }, revisions: [accepted, ...detail.revisions] };
      return fallback(method, input);
    });
    await mountWorkspace();
    await click('Generate song', container);
    const cards = [...dialog().querySelectorAll('li.om-music-run')];
    expect(cards.find(c => c.textContent?.includes('FLAC only'))?.textContent).not.toContain('Create editable score');
    await click('Create editable score', cards.find(c => c.textContent?.includes('Earlier take'))!);
    expect(invoke).toHaveBeenCalledWith('music.createScore', { projectId, runId: 'old' });
    expect(dialog()).toBeUndefined();
    expect(container.querySelector('.om-candidate-banner')?.textContent).toContain('Melodies and chords');
    expect(button('Previous score', container).disabled).toBe(false);
    expect(invoke.mock.calls.some(([method]) => method === 'revisions.adopt')).toBe(false);
    await click('Apply', container);
    expect(invoke).toHaveBeenCalledWith('revisions.adopt', { projectId, revisionId: 'melodies', expectedCurrentRevisionId: 'r1' });
    invoke.mockClear();
    await click('Source song', container);
    expect(invoke.mock.calls).toEqual([
      ['music.get', { projectId, runId: 'old' }],
      ['music.preview', { projectId, assetId: 'old-audio' }],
    ]);
    expect(dialog().textContent).toContain('Earlier take');
    expect(dialog().querySelector('audio')?.autoplay).toBe(true);
    await click('Close preview');
    expect(document.activeElement).toBe(button('Preview'));
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(dialog().querySelector('audio')).toBeNull();
    expect(invoke.mock.calls.filter(([method]) => method === 'music.preview')).toHaveLength(1);
    await click('Save ABC');
    expect(invoke).toHaveBeenCalledWith('music.saveAs', { projectId, assetId: notation.id });
    await click('Back to score');
    expect(dialog()).toBeUndefined();
    expect(container.querySelector('.om-candidate-banner')).toBeNull();
  });

  it('keeps the song and its original files accessible when conversion fails', async () => {
    currentRuns = [run({ status: 'ready', score: notation, audio: track })];
    const fallback = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (method, input) => {
      if (method === 'music.createScore') throw new Error('YuE2 ABC · 10 · 无效的音高');
      return fallback(method, input);
    });
    await mountWorkspace();
    await click('Generate song', container);
    await click('Create editable score');
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('line 10 · Invalid pitch');
    expect(button('Save ABC').disabled).toBe(false);
    expect(button('Preview').disabled).toBe(false);
  });

  it('loads lazily, submits to the visible service, and updates only the current project', async () => {
    await mountWorkspace();
    expect(invoke).not.toHaveBeenCalled();
    await click('Generate song', container);
    expect(dialog().textContent).toContain(baseURL);
    expect(button('Generate song').disabled).toBe(true);
    await fill(dialog().querySelector('input')!, '  Mandarin pop ');
    await fill(dialog().querySelector('textarea')!, '[Verse]\nGood morning');
    await click('Generate song');
    expect(invoke).toHaveBeenCalledWith('music.create', { projectId, requestId: expect.any(String), baseURL, style: 'Mandarin pop', lyrics: '[Verse]\nGood morning' });
    expect(dialog().textContent).toContain('Queued');
    invoke.mockClear();
    await act(async () => { for (const listener of listeners) listener({ type: 'music', projectId: 'other', runId: 'new', seq: 1, payload: { status: 'running' } }); });
    expect(invoke).not.toHaveBeenCalled();
    currentRuns = [run({ status: 'running', stage: 'planning', updatedAt: '2026-11-11T00:00:01.000Z' })];
    await act(async () => { for (const listener of listeners) listener({ type: 'music', projectId, runId: 'new', seq: 2, payload: { status: 'running' } }); });
    expect(dialog().textContent).toContain('Generating · Planning melody and chords');
    expect(button('Cancel generation').disabled).toBe(false);
  });

  it('plays local FLAC, repairs an absent ABC and saves the primary audio', async () => {
    currentRuns = [run({ status: 'ready', truncated: true, audio: track, scoreError: 'Connection lost' })];
    const earlier = { ...track, id: 'earlier-audio', runId: 'earlier' };
    preferredAudioId = earlier.id;
    preferredRun = run({ id: 'earlier', style: 'Jazz', status: 'ready', audio: earlier, createdAt: '2026-11-10T00:00:00.000Z' });
    await mountWorkspace();
    await click('Generate song', container);
    expect(dialog().querySelector('ol > li:first-child')?.textContent).toContain('Primary audio');
    const result = dialog().querySelector('ol > li:last-child')!;
    expect(result.textContent).toContain('Truncated');
    await click('Preview', result);
    const audio = dialog().querySelector('audio')!;
    expect(audio.getAttribute('src')).toBe('openmusic://app/preview/fixture.flac');
    expect(result.contains(audio)).toBe(true);
    expect(scorePlayback.pause).not.toHaveBeenCalled();
    await act(async () => audio.dispatchEvent(new Event('play')));
    expect(scorePlayback.pause).toHaveBeenCalled();
    await click('Play score', container);
    expect(pauseAudio).toHaveBeenCalled();
    await click('Close preview', result);
    expect(dialog().querySelector('audio')).toBeNull();
    expect(document.activeElement).toBe(button('Preview', result));
    expect(invoke).toHaveBeenCalledWith('music.clearPreview', { projectId });
    await click('Retry score download');
    expect(invoke).toHaveBeenCalledWith('music.resume', { projectId, runId: 'new' });
    await click('Save ABC');
    expect(invoke).toHaveBeenCalledWith('music.saveAs', { projectId, assetId: notation.id });
    await click('Set as primary audio');
    expect(invoke).toHaveBeenCalledWith('music.prefer', { projectId, assetId: track.id });
    expect(dialog().querySelector('ol > li:first-child')?.textContent).toContain('Mandarin pop');
    expect(dialog().querySelector('ol > li:first-child')?.textContent).toContain('Primary audio');
    await click('Close song generation');
    expect(dialog()).toBeUndefined();
  });

  it('preserves a typed draft through service settings and confirms before replacing it with an earlier request', async () => {
    currentRuns = [run({ status: 'ready', audio: track })];
    await act(async () => root.render(<App />));
    await click(detail.project.title, container.querySelector('.om-sidebar') ?? container);
    await click('Generate song', container);
    await fill(dialog().querySelector('input')!, 'A new song');
    await fill(dialog().querySelector('textarea')!, 'My unsaved lyrics');
    await click('Song generation settings');
    expect(dialog().textContent).toContain('YuE2-Turbo song generation service');
    await click('Close settings');
    expect(dialog().querySelector('input')?.value).toBe('A new song');
    expect(dialog().querySelector('textarea')?.value).toBe('My unsaved lyrics');
    expect(dialog().contains(document.activeElement)).toBe(true);
    await click('Use these lyrics and style');
    await click('Keep draft');
    expect(dialog().querySelector('textarea')?.value).toBe('My unsaved lyrics');
    await click('Use these lyrics and style');
    await click('Replace draft');
    expect(dialog().querySelector('input')?.value).toBe(currentRuns[0].style);
    expect(dialog().querySelector('textarea')?.value).toBe(currentRuns[0].lyrics);
  });

  it('keeps the same request identity after a failed submission and dialog reopen', async () => {
    const implementation = invoke.getMockImplementation()!;
    let first = true;
    invoke.mockImplementation((method, input) => {
      if (method === 'music.create' && first) { first = false; throw new Error('Registration acknowledgement was lost'); }
      return implementation(method, input);
    });
    await mountWorkspace();
    await click('Generate song', container);
    await fill(dialog().querySelector('input')!, 'Mandarin folk');
    await fill(dialog().querySelector('textarea')!, 'My draft');
    await click('Generate song');
    expect(dialog().querySelector('form [role="alert"]')?.textContent).toContain('Registration acknowledgement was lost');
    await click('Close song generation');
    await click('Generate song', container);
    await click('Generate song');
    const submissions = invoke.mock.calls.filter(([method]) => method === 'music.create');
    expect(submissions).toHaveLength(2);
    expect(submissions[1]).toEqual(submissions[0]);
  });

  it('refreshes a loaded older version when that request finishes', async () => {
    const implementation = invoke.getMockImplementation()!;
    let earlier = run({ id: 'earlier', style: 'Earlier song' });
    invoke.mockImplementation(async (method, input) => {
      if (method === 'music.list') return input?.cursor === '20' ? { runs: [earlier] } : { runs: [run()], nextCursor: '20' };
      return implementation(method, input);
    });
    await mountWorkspace();
    await click('Generate song', container);
    await click('Load earlier song versions');
    const earlierCard = [...dialog().querySelectorAll('.om-music-run')].find(card => card.textContent?.includes(earlier.style))!;
    expect(earlierCard.getAttribute('data-status')).toBe('queued');
    invoke.mockClear();
    earlier = { ...earlier, status: 'ready', audio: { ...track, runId: earlier.id }, updatedAt: '2026-11-11T00:00:01.000Z' };
    await act(async () => { for (const listener of listeners) listener({ type: 'music', projectId, runId: earlier.id, seq: 1, payload: { status: 'ready' } }); });
    expect(invoke.mock.calls).toEqual([['music.list', { projectId, cursor: '20', limit: 20 }]]);
    expect(earlierCard.getAttribute('data-status')).toBe('ready');
    expect(button('Preview', earlierCard).disabled).toBe(false);
  });

  it('opens song setup when the service is missing', async () => {
    profile = null;
    const onMusicSettings = vi.fn();
    await mountWorkspace(onMusicSettings);
    await click('Generate song', container);
    await click('Set up the song generation service');
    expect(onMusicSettings).toHaveBeenCalledOnce();
    expect(dialog()).toBeUndefined();
  });
});

describe('song service settings', () => {
  it('treats an equivalent service address as unchanged and validates an invalid one beside the field', async () => {
    await act(async () => root.render(<Settings ref={createRef()} profiles={[]} settings={settings} onProfiles={vi.fn()} onSettings={vi.fn()} t={t} onClose={vi.fn()} initialSection="music" />));
    const address = dialog().querySelector<HTMLInputElement>('[role="tabpanel"]:not([hidden]) input[type="url"]')!;
    await fill(address, `${baseURL}/`);
    expect(button('Save service settings').disabled).toBe(true);
    expect(button('Test connection', songServicePanel()).disabled).toBe(false);
    await fill(address, 'http://remote.example.test');
    await click('Save service settings');
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(address);
    expect(dialog().querySelector('.om-field-error')?.textContent).toContain('Enter a valid HTTPS address');
    expect(invoke).not.toHaveBeenCalledWith('musicService.save', expect.anything());
    await fill(address, 'https://remote.example.test/');
    expect(dialog().querySelector('.om-field-error')).toBeNull();
    expect(dialog().textContent).toContain('The saved key is tied to the previous address.');
  });
  it('saves the endpoint and key independently of score models, tests it, and supports removing the stored key', async () => {
    profile = null;
    const onClose = vi.fn();
    await act(async () => root.render(<Settings ref={createRef()} profiles={[]} settings={settings} onProfiles={vi.fn()} onSettings={vi.fn()} t={t} onClose={onClose} initialSection="music" />));
    const address = dialog().querySelector<HTMLInputElement>('[role="tabpanel"]:not([hidden]) input[type="url"]')!;
    const key = dialog().querySelector<HTMLInputElement>('[role="tabpanel"]:not([hidden]) input[type="password"]')!;
    await fill(address, baseURL);
    await fill(key, 'secret-test-key-123');
    const testButton = button('Test connection', songServicePanel());
    expect(testButton.disabled).toBe(true);
    expect(document.getElementById(testButton.getAttribute('aria-describedby')!)?.textContent).toContain('Save the service address and API key');
    await click('Close settings');
    expect(dialog().textContent).toContain('Song generation settings have unsaved changes.');
    await click('Save & continue');
    expect(invoke).toHaveBeenCalledWith('musicService.save', { baseURL, apiKey: 'secret-test-key-123', rememberKey: false });
    expect(onClose).toHaveBeenCalledOnce();
    expect(key.value).toBe('');
    expect(testButton.disabled).toBe(false);
    expect(testButton.hasAttribute('aria-describedby')).toBe(false);
    await act(async () => { testButton.click(); });
    expect(dialog().textContent).toContain('YuE2 service is ready');
    await click('Remove key');
    expect(invoke).toHaveBeenCalledWith('musicService.save', { baseURL, apiKey: '' });
    expect(button('Test connection', songServicePanel()).disabled).toBe(true);
  });
});

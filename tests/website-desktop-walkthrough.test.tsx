// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DesktopWalkthrough } from '../apps/website/src/components/desktop-walkthrough';

const publicDir = resolve('apps/website/public');

describe.each(['zh-CN', 'en'] as const)('%s desktop walkthrough', locale => {
  const document = new JSDOM(renderToStaticMarkup(<DesktopWalkthrough locale={locale} />)).window.document;
  const video = document.querySelector('video')!;

  it('offers manual inline playback and includes the poster and MP4', () => {
    expect(video.controls).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.preload).toBe('none');
    expect(video.getAttribute('loading')).toBe('lazy');
    const movie = video.querySelector('source')!;
    expect(movie.type).toBe('video/mp4');
    expect(readFileSync(resolve(publicDir, '.' + movie.getAttribute('src'))).subarray(4, 8).toString()).toBe('ftyp');
    expect(readFileSync(resolve(publicDir, '.' + video.getAttribute('poster'))).subarray(8, 12).toString()).toBe('WEBP');
  });

  it('selects captions in the page language and explains the complete sequence in text', () => {
    const tracks = Array.from(video.querySelectorAll<HTMLTrackElement>('track[kind="captions"]'));
    expect(tracks.map(track => track.srclang)).toEqual(['zh-CN', 'en']);
    expect(tracks.filter(track => track.default).map(track => track.srclang)).toEqual([locale]);
    for (const track of tracks) {
      const captions = readFileSync(resolve(publicDir, '.' + track.getAttribute('src')), 'utf8');
      expect(captions).toMatch(/^WEBVTT/);
      expect(captions).toContain('136 BPM');
      // Chrome can keep the preceding cue visible when a chapter seek lands on its exact end.
      const cues = Array.from(captions.matchAll(/^([\d:.]+) --> ([\d:.]+)$/gm));
      expect(cues.length).toBeGreaterThan(1);
      for (let index = 1; index < cues.length; index++) {
        expect(cues[index - 1][2] < cues[index][1]).toBe(true);
      }
    }
    const steps = document.querySelectorAll('#desktop-walkthrough ol > li');
    expect(steps).toHaveLength(3);
    expect(steps[0].textContent).toContain('100');
    expect(steps[0].textContent).toContain('1–2');
    expect(steps[2].textContent).toContain('136');
    expect(Array.from(steps, step => step.querySelector('a')?.getAttribute('href'))).toEqual([
      '/video/desktop-walkthrough.mp4#t=2.45', '/video/desktop-walkthrough.mp4#t=5.1', '/video/desktop-walkthrough.mp4#t=12',
    ]);
    for (const step of steps) {
      expect(document.getElementById(step.querySelector('a')!.getAttribute('aria-describedby')!)).toBe(step.querySelector('p'));
    }
    expect(document.querySelector('a[download]')?.getAttribute('href')).toBe('/video/desktop-walkthrough.mp4');
  });
});

it('keeps the latest chapter while loading and preserves access to the original file on failure', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<DesktopWalkthrough locale="en" />));
    const disclosure = host.querySelector('details')!;
    const video = host.querySelector('video')!;
    const play = vi.spyOn(video, 'play').mockResolvedValue();
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
    disclosure.open = true;
    const steps = host.querySelectorAll<HTMLAnchorElement>('ol a');
    await act(async () => { steps[0].click(); steps[2].click(); });
    expect(play).toHaveBeenCalledTimes(2);
    await act(async () => video.dispatchEvent(new Event('loadedmetadata')));
    expect(video.currentTime).toBe(12);
    await act(async () => video.dispatchEvent(new Event('timeupdate')));
    expect(steps[2].getAttribute('aria-current')).toBe('time');

    // Closing while a jump is loading must not resume it when metadata arrives.
    await act(async () => steps[0].click());
    await act(async () => {
      disclosure.open = false;
      disclosure.dispatchEvent(new Event('toggle'));
    });
    expect(pause).toHaveBeenCalled();
    await act(async () => video.dispatchEvent(new Event('loadedmetadata')));
    expect(video.currentTime).toBe(12);
    disclosure.open = true;

    // A later jump can seek immediately once the metadata is available.
    Object.defineProperty(video, 'readyState', { value: HTMLMediaElement.HAVE_METADATA });
    await act(async () => steps[1].click());
    expect(video.currentTime).toBe(5.1);

    play.mockRejectedValueOnce(new DOMException('Unable to decode', 'NotSupportedError'));
    await act(async () => steps[0].click());
    expect(host.querySelector('[role="status"]')?.textContent).toContain('download the MP4');
    expect(steps[0].getAttribute('href')).toBe('/video/desktop-walkthrough.mp4#t=2.45');
    expect(host.querySelector('a[download]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

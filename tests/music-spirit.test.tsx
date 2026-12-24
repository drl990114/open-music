// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicSpirit } from '@openmusic/ui';
import { renderSpirit } from '../packages/ui/src/music-spirit/render';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('MusicSpirit', () => {
  it('draws the eyes, muzzle, paw pads and star only on the front of the plush', () => {
    const size = 240;
    const pixels = new Uint8ClampedArray(size * size * 4);
    // Count features in regions so small shifts and reflections don't move a
    // single sample off the dark part of an eye.
    const features = () => {
      const count = { leftEye: 0, rightEye: 0, muzzle: 0, leftPaw: 0, rightPaw: 0, star: 0 };
      for (let i = 0; i < size * size; i++) {
        const x = (i % size) / size, y = Math.floor(i / size) / size;
        const red = pixels[4 * i], green = pixels[4 * i + 1], blue = pixels[4 * i + 2];
        if (pixels[4 * i + 3] !== 255 || x < 0.28 || x > 0.72) continue;
        if (y > 0.3 && y < 0.54) {
          if (Math.abs(x - 0.5) < 0.04) {
            if (red < 130) count.muzzle++;
          } else if (red < 60) count[x < 0.5 ? 'leftEye' : 'rightEye']++;
        }
        if (y > 0.61 && Math.abs(x - 0.5) < 0.11 && red > 180 && green - blue > 63) count.star++;
        // The amber cushion at the centre should not count as a paw.
        if (y > 0.7 && Math.abs(x - 0.5) > 0.114 && red > 180 && red - green > 32 && green - blue < 46) {
          count[x < 0.5 ? 'leftPaw' : 'rightPaw']++;
        }
      }
      return count;
    };
    renderSpirit(pixels, size, 0);
    expect(pixels[3]).toBe(0);
    const visible = features();
    expect(visible.leftEye).toBeGreaterThan(200);
    expect(visible.rightEye).toBeGreaterThan(200);
    expect(visible.muzzle).toBeGreaterThan(20);
    expect(visible.leftPaw).toBeGreaterThan(80);
    expect(visible.rightPaw).toBeGreaterThan(80);
    expect(visible.star).toBeGreaterThan(1400);
    const front = pixels.slice();
    renderSpirit(pixels, size, 0, { headphones: false });
    expect(features().star).toBeGreaterThan(1400);
    renderSpirit(pixels, size, 180);
    expect(features()).toEqual({ leftEye: 0, rightEye: 0, muzzle: 0, leftPaw: 0, rightPaw: 0, star: 0 });
    const center = (size / 2) * size + size / 2;
    expect(pixels[4 * center + 3]).toBe(255);
    renderSpirit(pixels, size, 0);
    expect(pixels.every((value, i) => value === front[i])).toBe(true);
  });

  it('antialiases the mint headband without darkening the transparent edge', () => {
    const size = 257;
    const pixels = new Uint8ClampedArray(size * size * 4);
    renderSpirit(pixels, size, -10);
    const coverage = new Set<number>();
    // Sample the smooth arc on the left, clear of the translucent forelock.
    for (let y = 0; y < size * 0.23; y++) {
      for (let x = Math.floor(0.25 * size); x < 0.36 * size; x++) {
        const k = (y * size + x) * 4;
        const alpha = pixels[k + 3];
        if (alpha > 0 && alpha < 255 && pixels[k + 1] - pixels[k] > 21) {
          expect(pixels[k]).toBeGreaterThan(110);
          coverage.add(alpha);
        }
      }
    }
    expect(coverage).toEqual(new Set([64, 128, 191]));
  });

  it('cancels stale refinements, restores full resolution at rest and releases pending work', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const disconnect = vi.fn();
    let resize!: () => void;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe = vi.fn();
      disconnect = disconnect;
    });
    const putImageData = vi.fn();
    const context = {
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => root.render(<MusicSpirit label="旋转音乐精灵" />));
    const canvas = host.querySelector('canvas')!;
    canvas.setPointerCapture = vi.fn();
    vi.advanceTimersToNextFrame();
    expect(canvas.width).toBe(768);
    expect(putImageData).toHaveBeenCalledTimes(1);
    const pointer = (type: string, clientX: number) => {
      canvas.dispatchEvent(Object.assign(new MouseEvent(type, { clientX }), { pointerId: 1 }));
    };
    pointer('pointerdown', 20);
    pointer('pointermove', 468);
    vi.runAllTimers();
    expect(canvas.width).toBe(768);
    expect(putImageData).toHaveBeenCalledTimes(2);
    expect(canvas.getAttribute('aria-valuenow')).toBe('-160');
    pointer('pointercancel', 468);
    vi.advanceTimersToNextFrame();
    expect(canvas.width).toBe(768);
    vi.runAllTimers();
    expect(canvas.width).toBe(1280);
    expect(putImageData).toHaveBeenCalledTimes(3);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(canvas.getAttribute('aria-valuenow')).toBe('-155');
    width.mockReturnValue(120);
    resize();
    vi.advanceTimersToNextFrame();
    expect(canvas.width).toBe(240);
    expect(putImageData).toHaveBeenCalledTimes(4);
    const mintPixels = (pixels: Uint8ClampedArray) =>
      pixels.reduce((n, red, i) => n + Number(i % 4 === 0 && pixels[i + 1] - red > 21), 0);
    expect(mintPixels(putImageData.mock.lastCall![0].data)).toBeGreaterThan(200);
    await act(async () => root.render(<MusicSpirit label="旋转音乐精灵" headphones={false} />));
    vi.runAllTimers();
    expect(canvas.getAttribute('aria-valuenow')).toBe('-155');
    expect(putImageData).toHaveBeenCalledTimes(6);
    expect(mintPixels(putImageData.mock.lastCall![0].data)).toBe(0);
    await act(async () => root.render(<MusicSpirit label="旋转音乐精灵" />));
    vi.advanceTimersToNextFrame();
    expect(putImageData).toHaveBeenCalledTimes(7);
    expect(mintPixels(putImageData.mock.lastCall![0].data)).toBeGreaterThan(200);
    await act(async () => root.unmount());
    vi.runAllTimers();
    expect(putImageData).toHaveBeenCalledTimes(7);
    expect(disconnect).toHaveBeenCalledOnce();
  });
});

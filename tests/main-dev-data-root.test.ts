import { mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { configureDevelopmentDataRoot } from '../apps/desktop/src/main/dev-data-root';

describe('isolated development profile', () => {
  it('creates an explicit absolute profile without touching normal or packaged paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-dev-profile-'));
    try {
      const directory = join(root, 'isolated', 'profile');
      const setPath = vi.fn();
      configureDevelopmentDataRoot({ isPackaged: false, setPath }, directory);
      expect((await stat(directory)).isDirectory()).toBe(true);
      expect(setPath).toHaveBeenCalledWith('userData', directory);
      setPath.mockClear();
      configureDevelopmentDataRoot({ isPackaged: true, setPath }, '../ignored-in-release');
      configureDevelopmentDataRoot({ isPackaged: false, setPath }, undefined);
      expect(setPath).not.toHaveBeenCalled();
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('rejects relative or empty overrides before assigning a profile', () => {
    const setPath = vi.fn();
    for (const directory of ['', '../relative']) expect(() => configureDevelopmentDataRoot({ isPackaged: false, setPath }, directory)).toThrow();
    expect(setPath).not.toHaveBeenCalled();
  });
});

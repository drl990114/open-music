import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { isTrustedRenderer, resolveAsset, safeError } from '../apps/desktop/src/main/security';
describe('desktop boundaries', () => {
  it('trusts only the app host or the exact development origin', () => {
    expect(isTrustedRenderer('openmusic://app/')).toBe(true);
    expect(isTrustedRenderer('openmusic://evil/')).toBe(false);
    expect(isTrustedRenderer('https://example.com')).toBe(false);
    expect(isTrustedRenderer('http://localhost:5173/', 'http://localhost:5173')).toBe(true);
    expect(isTrustedRenderer('http://localhost:5174/', 'http://localhost:5173')).toBe(false);
  });
  it('rejects traversal, encoded traversal and symlinks outside the resource root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openmusic-assets-'));
    try {
      await mkdir(join(root, 'public')); await writeFile(join(root, 'secret'), 'private'); await writeFile(join(root, 'public/font'), 'font');
      expect(await resolveAsset(join(root, 'public'), '/font')).toBe(await realpath(join(root, 'public/font')));
      await expect(resolveAsset(join(root, 'public'), '/../secret')).rejects.toThrow();
      await expect(resolveAsset(join(root, 'public'), '/%2e%2e/secret')).rejects.toThrow();
      await expect(resolveAsset(join(root, 'public'), '/..\\secret')).rejects.toThrow();
      if (process.platform !== 'win32') {
        await symlink(join(root, 'secret'), join(root, 'public/link'));
        await expect(resolveAsset(join(root, 'public'), '/link')).rejects.toThrow();
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('redacts common authorization errors before IPC transport', () => {
    const value = safeError(new Error('Authorization: Bearer secret-value api_key=another-secret sk-foobar'));
    expect(value).not.toContain('secret-value'); expect(value).not.toContain('another-secret'); expect(value).not.toContain('sk-foobar');
  });
});

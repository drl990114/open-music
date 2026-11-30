import { describe, expect, it, vi } from 'vitest';
import { requireAbsoluteDirectory } from '../apps/desktop/src/shared/workspace-paths';

describe('absolute workspace directory boundaries', () => {
  it.each([
    ['/home/user/作品 library', '/home/user/作品 library'],
    ['/home/user/../music//projects', '/home/music/projects'],
    ['/home/user/Projects ', '/home/user/Projects '],
    ['/home/user/ music /project', '/home/user/ music /project'],
    ['/', '/'],
  ])('normalizes POSIX directories without trimming actual names: %s', (input, expected) => {
    expect(requireAbsoluteDirectory(input, 'linux')).toBe(expected);
    expect(requireAbsoluteDirectory(input, 'darwin')).toBe(expected);
  });

  it.each([
    ['C:\\Users\\音乐作品', 'C:\\Users\\音乐作品'],
    ['d:/Music projects/../作品', 'd:\\作品'],
    ['C:\\Music projects ', 'C:\\Music projects '],
    ['C:\\', 'C:\\'],
    ['\\\\server\\share\\作品 library', '\\\\server\\share\\作品 library'],
    ['//server/share/Music/../作品', '\\\\server\\share\\作品'],
    ['\\\\server\\share', '\\\\server\\share\\'],
    ['\\\\?\\C:\\音乐作品', '\\\\?\\C:\\音乐作品'],
    ['\\\\?\\UNC\\server\\share\\作品', '\\\\?\\UNC\\server\\share\\作品'],
  ])('accepts Windows drive and UNC directories independently of the host: %s', (input, expected) => {
    expect(requireAbsoluteDirectory(input, 'win32')).toBe(expected);
  });

  it.each(['', ' ', '\t\n', '.', '..', 'projects', './projects', '../projects', 'C:projects', 'C:', 'foo/../C:/music', '~/Music', 'file:///tmp/music', '/tmp/\0music'])('rejects unqualified or malformed directories on both platforms: %j', input => {
    expect(() => requireAbsoluteDirectory(input, 'linux')).toThrow('绝对路径');
    expect(() => requireAbsoluteDirectory(input, 'win32')).toThrow('绝对路径');
  });

  it.each(['\\Music', '/Music', '\\\\server', '//server', '\\\\?\\C:Music', '\\\\?\\UNC\\server', '\\\\.\\pipe\\Music', 'C:\\Music\0'])('rejects drive-relative roots and incomplete/device UNC paths on Windows: %j', input => {
    expect(() => requireAbsoluteDirectory(input, 'win32')).toThrow('绝对路径');
  });

  it('does not consult the working directory and preserves absolute path whitespace', () => {
    const cwd = vi.spyOn(process, 'cwd').mockImplementation(() => { throw new Error('cwd must not be consulted'); });
    let windows: string, linux: string;
    try {
      windows = requireAbsoluteDirectory('C:/音乐/作品 ', 'win32');
      linux = requireAbsoluteDirectory('/home/user/作品 ', 'linux');
    } finally { cwd.mockRestore(); }
    expect(windows).toBe('C:\\音乐\\作品 ');
    expect(linux).toBe('/home/user/作品 ');
  });
});

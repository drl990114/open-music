import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { GET as home } from '../apps/website/src/app/route';
import { GET as credits } from '../apps/website/src/app/credits/route';

const origin = 'https://www.open-music.art';

function request(path: string, language?: string, cookie?: string) {
  const headers = new Headers();
  if (language) headers.set('Accept-Language', language);
  if (cookie) headers.set('Cookie', cookie);
  return new NextRequest(new URL(path, origin), { headers });
}

describe('website language entry points', () => {
  it.each([
    ['en-US,zh-CN;q=0.9,en;q=0.7', '/en'],
    ['fr, EN-gb;q=0.9, zh;q=0.3', '/en'],
    ['en;q=0.4,zh-Hant-TW;q=0.9', '/zh'],
    ['zh;q=0, *', '/en'],
    ['en;q=0, zh-HK', '/zh'],
    ['en-INVALID_TAG, zh-Hans', '/zh'],
    ['fr, ja', '/zh'],
    [undefined, '/zh'],
  ])('negotiates %s on the first visit', (language, path) => {
    const response = home(request('/', language));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(origin + path);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('vary')).toMatch(/Accept-Language, Cookie/i);
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('remembers an explicit selection and follows it on a later visit with another browser language', () => {
    const selected = credits(request('/credits?tag=one&lang=en&tag=two', 'zh-CN', 'openmusic-locale=zh-CN'));
    expect(selected.headers.get('location')).toBe(origin + '/en/credits?tag=one&tag=two');
    const cookie = selected.cookies.get('openmusic-locale');
    expect(cookie).toMatchObject({ value: 'en', path: '/', secure: true, httpOnly: true, sameSite: 'lax', maxAge: 31536000 });
    const returning = home(request('/', 'zh-CN', `${cookie!.name}=${cookie!.value}`));
    expect(returning.headers.get('location')).toBe(origin + '/en');
    expect(returning.headers.has('set-cookie')).toBe(false);
  });

  it('keeps old credits links usable and ignores invalid preferences', () => {
    const response = credits(request('/credits?lang=bogus&ref=music', 'en-GB', 'openmusic-locale=invalid'));
    expect(response.headers.get('location')).toBe(origin + '/en/credits?ref=music');
    expect(response.headers.has('set-cookie')).toBe(false);
    const chinese = home(request('/?lang=zh-CN', 'en-US', 'openmusic-locale=en'));
    expect(chinese.headers.get('location')).toBe(origin + '/zh');
    expect(chinese.cookies.get('openmusic-locale')?.value).toBe('zh-CN');
  });
});

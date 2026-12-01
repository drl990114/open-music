import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { metadata as englishCredits } from '../apps/website/src/app/en/credits/page';
import { metadata as englishHome } from '../apps/website/src/app/en/page';
import { metadata as chineseCredits } from '../apps/website/src/app/zh/credits/page';
import { metadata as chineseHome } from '../apps/website/src/app/zh/page';
import { HomePage } from '../apps/website/src/components/home-page';
import { getWebsiteLinks, githubRepositoryUrl } from '../apps/website/src/lib/site';

describe('localized website metadata', () => {
  it.each([
    { canonical: '/zh', metadata: chineseHome, entry: '/' },
    { canonical: '/en', metadata: englishHome, entry: '/' },
    { canonical: '/zh/credits', metadata: chineseCredits, entry: '/credits' },
    { canonical: '/en/credits', metadata: englishCredits, entry: '/credits' },
  ])('points $canonical to its translated page and language negotiation entry', ({ canonical, metadata, entry }) => {
    const suffix = entry === '/' ? '' : entry;
    expect(metadata.metadataBase?.toString()).toBe('https://www.open-music.art/');
    expect(metadata.alternates).toEqual({
      canonical,
      languages: { 'zh-CN': `/zh${suffix}`, en: `/en${suffix}`, 'x-default': entry },
    });
  });
});

describe('website public destinations', () => {
  const officialRelease = `${githubRepositoryUrl}/releases/latest`;
  it.each(['zh-CN', 'en'] as const)('uses GitHub as the header action on the %s homepage', (locale) => {
    const html = renderToStaticMarkup(createElement(HomePage, { locale }));
    const header = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0] ?? '';
    expect(header).toContain('href="https://github.com/drl990114/open-music"');
    expect(header).toContain('>GitHub ');
    expect(header).not.toContain('href="#download"');
  });

  it('links to the official release when the download mirror is unconfigured', () => {
    expect(getWebsiteLinks({})).toEqual({
      download: officialRelease, source: null, guide: null, feedback: null,
    });
  });

  it.each([
    '', '   ', 'not-a-url', '/downloads', '//example.com/downloads',
    'http://example.com/downloads', 'javascript:alert(1)', 'https:example.com',
    'https://user:password@example.com', 'https://user@example.com',
    'https://localhost', 'https://music.local', 'https://music.internal',
    'https://127.0.0.1/downloads', 'https://[::1]/downloads',
  ])('falls back to the official release for invalid download destination %j', (value) => {
    expect(getWebsiteLinks({ WEBSITE_DOWNLOAD_URL: value }).download).toBe(officialRelease);
  });

  it('accepts configured public HTTPS destinations', () => {
    expect(getWebsiteLinks({
      WEBSITE_DOWNLOAD_URL: '  https://downloads.example.com/releases  ',
      WEBSITE_SOURCE_URL: 'https://github.com/example/public-music',
      WEBSITE_GUIDE_URL: 'https://docs.example.com/guide#start',
      WEBSITE_FEEDBACK_URL: 'https://feedback.example.com',
    })).toEqual({
      download: 'https://downloads.example.com/releases',
      source: 'https://github.com/example/public-music',
      guide: 'https://docs.example.com/guide#start',
      feedback: 'https://feedback.example.com/',
    });
  });

  it('keeps each link independent when one configured value is invalid', () => {
    expect(getWebsiteLinks({
      WEBSITE_DOWNLOAD_URL: 'javascript:alert(1)',
      WEBSITE_GUIDE_URL: 'https://docs.example.com',
    })).toEqual({
      download: officialRelease, source: null, guide: 'https://docs.example.com/', feedback: null,
    });
  });
});

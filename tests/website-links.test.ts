import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { JSDOM } from 'jsdom';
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
  it.each(['zh-CN', 'en'] as const)('names the %s album link with its visible action and cue time', locale => {
    const html = renderToStaticMarkup(createElement(HomePage, { locale }));
    const document = new JSDOM(html).window.document;
    const cover = document.querySelector('.record-audition')!;
    const name = cover.getAttribute('aria-label') ?? cover.textContent;
    expect(name).toContain(locale === 'en' ? 'Play bass from' : '听贝斯');
    expect(name).toContain('0:49');
    expect(name).toContain(locale === 'en' ? 'Daybreak' : '破晓');
    expect(cover.getAttribute('href')).toMatch(/^\/audio\/daybreak-drive\.mp3\?v=[0-9a-f]{16}#t=49\.412$/);
  });

  it.each(['zh-CN', 'en'] as const)('links to GitHub, desktop downloads and the listening comparison on the %s homepage', (locale) => {
    const html = renderToStaticMarkup(createElement(HomePage, { locale }));
    const document = new JSDOM(html).window.document;
    expect(document.querySelector('.site-header-actions a')?.getAttribute('href')).toBe(githubRepositoryUrl);
    expect(document.querySelector('.main-nav a[href="#download"]')).not.toBeNull();
    expect(document.querySelector('#download')).not.toBeNull();
    for (const target of ['listen', 'workflow-compare', 'practice', 'models']) {
      expect(document.getElementById(target)).not.toBeNull();
      for (const entry of ['.header-links', '.mobile-nav']) {
        expect(document.querySelector(`${entry} a[href="#${target}"]`)).not.toBeNull();
      }
    }
    expect(document.querySelector('.listen-foot a[href="#workflow-compare"]')).not.toBeNull();
    expect(document.querySelector('#download a[href="#desktop-walkthrough"]')).not.toBeNull();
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

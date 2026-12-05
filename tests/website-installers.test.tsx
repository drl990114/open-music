import { JSDOM } from 'jsdom';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChineseHome from '../apps/website/src/app/zh/page';
import EnglishHome from '../apps/website/src/app/en/page';
import { DownloadSection } from '../apps/website/src/components/download-section';
import { desktopInstallerPlatform } from '../apps/website/src/components/installer-platform-chooser';
import { latestInstallers, readInstallerManifest } from '../apps/website/src/lib/installers';
import { getWebsiteLinks, githubRepositoryUrl, officialReleaseUrl } from '../apps/website/src/lib/site';
import { expectedReleaseAssets } from '../scripts/release.mjs';

const tag = 'v0.0.2';
const hash = '2a'.repeat(32);
const verifiedFailures: Record<string, string> = {
  'OpenMusic-0.0.2-mac-arm64.dmg': 'f66d2904b7139457c668a1a487cbd209a0fd897f2c46eff2d117b4d1ab61ac4b',
  'OpenMusic-0.0.2-mac-arm64.zip': 'cb6e29fe10209abdbd49199688fe4deecdb065b35932bbf5dacc8eaa047dfe18',
};
function checksumList(names: string[]) {
  return names.map(name => `${verifiedFailures[name] ?? hash}  ${name}`).join('\n');
}
const installerNames = expectedReleaseAssets(tag);
const fullManifest = checksumList(expectedReleaseAssets(tag, undefined, true));
afterEach(() => vi.unstubAllGlobals());

describe('published installer selection', () => {
  it.each([
    ['Win32', 'Windows NT', 0, 'Windows'],
    ['MacIntel', 'Macintosh', 0, 'macOS'],
    ['Linux x86_64', 'X11; Linux x86_64', 0, 'Linux'],
    ['MacIntel', 'Macintosh', 5, undefined],
    ['Linux armv8l', 'Linux; Android 15', 5, undefined],
    ['Linux x86_64', 'X11; CrOS x86_64', 0, undefined],
  ] as const)('offers the desktop platform for %s / %s with %s touch points', (platform, userAgent, maxTouchPoints, expected) => {
    expect(desktopInstallerPlatform({ platform, userAgent, maxTouchPoints })).toBe(expected);
  });

  it.each([ChineseHome, EnglishHome])('shows all published platforms and withdraws only the verified failing packages', async page => {
    const request = vi.fn().mockResolvedValue(new Response(fullManifest));
    vi.stubGlobal('fetch', request);
    const stream = await renderToReadableStream(page());
    await stream.allReady;
    const document = new JSDOM(await new Response(stream).text()).window.document;
    const chooser = document.querySelector('fieldset:has(#download-macOS)')!;
    expect(request).toHaveBeenCalledWith(`${officialReleaseUrl}/download/SHA256SUMS`, expect.objectContaining({ next: { revalidate: 300 } }));
    expect(chooser.textContent).toContain(tag);
    const urls = Array.from(chooser.querySelectorAll<HTMLAnchorElement>('a[aria-label]')).map(a => a.href);
    expect(urls.sort()).toEqual(installerNames.filter(name => !verifiedFailures[name]).map(name => `${githubRepositoryUrl}/releases/download/${tag}/${name}`).sort());
    const note = [...chooser.querySelectorAll('p')].find(p => p.textContent?.includes('@langchain/core'))!;
    expect(note.textContent).toContain('@langchain/core');
    expect(note.textContent).toContain(page === ChineseHome ? '首次打开' : 'first launch');
    expect(note.textContent).toContain('DMG');
    expect(note.textContent).toContain('ZIP');
    expect(note.closest('[data-platform]')?.getAttribute('data-platform')).toBe('macOS');
    expect(note.parentElement?.querySelector('a')?.getAttribute('href')).toBe(page === ChineseHome ? '/zh/works' : '/en/works');
    expect(note.parentElement?.querySelector('a:last-child')?.getAttribute('href')).toBe(githubRepositoryUrl +
      (page === ChineseHome ? '/blob/main/README_CN.md#快速上手' : '#get-started'));
    const systems = Array.from(chooser.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(systems.map(input => input.labels?.[0].textContent)).toEqual(['macOS', 'Windows', 'Linux']);
    for (const input of systems) {
      const group = document.getElementById(input.getAttribute('aria-controls')!)!;
      expect(group.querySelector('a[aria-label]')?.getAttribute('aria-label')).toContain(input.labels?.[0].textContent);
    }
    expect(document.querySelector(`#download a[href="${officialReleaseUrl}"]`)).not.toBeNull();
    expect(document.querySelector('#download a[href="#desktop-walkthrough"]')).not.toBeNull();
  });

  it.each([
    ['a newer Apple Silicon ZIP', ['OpenMusic-0.0.3-mac-arm64.zip']],
    ['Intel archives in the same release', ['OpenMusic-0.0.2-mac-x64.dmg', 'OpenMusic-0.0.2-mac-x64.zip']],
  ] as const)('omits the launch issue for %s', async (_description, assets) => {
    const release = readInstallerManifest(checksumList([...assets]));
    const stream = await renderToReadableStream(<DownloadSection locale="en" release={Promise.resolve(release)} links={getWebsiteLinks({})} />);
    await stream.allReady;
    const document = new JSDOM(await new Response(stream).text()).window.document;
    expect(document.querySelectorAll('fieldset a')).toHaveLength(assets.length);
    expect(document.body.textContent).not.toContain('@langchain/core');
    expect(document.querySelector('a[aria-describedby]')).toBeNull();
  });

  it('does not withdraw a replacement file with the same version and filename but new bytes', async () => {
    const dmg = 'OpenMusic-0.0.2-mac-arm64.dmg';
    const zip = 'OpenMusic-0.0.2-mac-arm64.zip';
    const release = readInstallerManifest(`${hash}  ${dmg}\n${checksumList([zip])}`);
    const stream = await renderToReadableStream(<DownloadSection locale="en" release={Promise.resolve(release)} links={getWebsiteLinks({})} />);
    await stream.allReady;
    const doc = new JSDOM(await new Response(stream).text()).window.document;
    expect(doc.querySelector('fieldset a')?.getAttribute('href')).toContain(dmg);
    expect(doc.querySelector('fieldset a[href$=".zip"]')).toBeNull();
    const note = [...doc.querySelectorAll('p')].find(p => p.textContent?.includes('@langchain/core'))!;
    expect(note.textContent).toContain('ZIP');
    expect(note.textContent).not.toContain('DMG');
    expect(doc.querySelector('fieldset a[href="/en/works"]')).toBeNull();
  });

  it('streams the homepage and a usable release link while GitHub is still responding', async () => {
    let respond!: (response: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>(resolve => { respond = resolve; }));
    const stream = await renderToReadableStream(EnglishHome());
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let shell = '';
    try {
      while (!shell.includes('id="faq"')) {
        const { done, value } = await reader.read();
        if (done) break;
        shell += decoder.decode(value, { stream: true });
      }
      const document = new JSDOM(shell).window.document;
      expect(document.getElementById('hero-title')).not.toBeNull();
      expect(document.querySelector('#download a')?.getAttribute('href')).toBe(officialReleaseUrl);
      expect(document.querySelector('#download input')).toBeNull();
    } finally {
      respond(new Response(fullManifest));
      await stream.allReady;
      reader.releaseLock();
    }
  });

  it('takes the displayed version and available formats from the currently published manifest', async () => {
    const name = 'OpenMusic-0.12.31-mac-arm64.dmg';
    const updated = readInstallerManifest(checksumList([name, name + '.blockmap', 'latest-mac.yml', 'OpenMusic-0.12.31-linux-arm64.deb']));
    expect(updated).toEqual({ version: '0.12.31', downloads: { 'mac-arm64.dmg': `${githubRepositoryUrl}/releases/download/v0.12.31/${name}` } });
    const stream = await renderToReadableStream(<DownloadSection locale="en" release={Promise.resolve(updated)} links={getWebsiteLinks({})} />);
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain('Apple Silicon');
    expect(html).not.toContain('download-Linux');
    expect(html).not.toContain('Intel (x64)');
    expect(html).not.toContain('0.0.2');
    expect(readInstallerManifest(checksumList([name, ...installerNames]))).toBeNull();
    expect(readInstallerManifest(checksumList([name, name]))).toBeNull();
    expect(readInstallerManifest(checksumList(['OpenMusic-0.0.1-beta.1-mac-arm64.dmg', '../bad.exe']))).toBeNull();
  });

  it('uses a configured mirror as-is and leaves GitHub available for other downloads', async () => {
    const links = getWebsiteLinks({ WEBSITE_DOWNLOAD_URL: 'https://downloads.example.org/desktop' });
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    expect(await latestInstallers(links.download)).toBeNull();
    expect(request).not.toHaveBeenCalled();
    const document = new JSDOM(renderToStaticMarkup(
      <DownloadSection locale="zh-CN" release={Promise.resolve(readInstallerManifest(fullManifest))} links={links} />,
    )).window.document;
    expect(Array.from(document.querySelectorAll<HTMLAnchorElement>('a')).map(link => link.getAttribute('href'))).toEqual([links.download, officialReleaseUrl, '#desktop-walkthrough']);
    expect(document.body.textContent).not.toContain('@langchain/core');
  });

  it('keeps the latest release reachable on timeouts, HTTP errors, and unrecognized assets', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(new Response(checksumList(['new-installer-format']))));
    for (let i = 0; i < 3; i++) {
      const release = await latestInstallers(officialReleaseUrl);
      expect(release).toBeNull();
      const document = new JSDOM(renderToStaticMarkup(<DownloadSection locale="en" links={getWebsiteLinks({})} />)).window.document;
      expect(document.querySelector('input')).toBeNull();
      expect(document.querySelector('a')?.href).toBe(officialReleaseUrl);
    }
  });
});

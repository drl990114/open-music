import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { homeCopy } from '../apps/website/src/lib/home-copy';
import { pageMetadata } from '../apps/website/src/lib/metadata';
import { scoreWorks, workPage } from '../apps/website/src/lib/works';

it.each(['zh-CN', 'en'] as const)('ships a distinct wide link preview for every %s music page', async locale => {
  const copy = homeCopy[locale];
  const pages = [
    { page: 'home' as const, title: copy.title.join(locale === 'en' ? ' ' : '') },
    { page: 'works' as const, title: copy.collection },
    ...scoreWorks.map(work => ({ page: workPage(work.slug), title: work.notes[locale].title })),
  ];
  const images = new Set<string>();
  for (const { page, title } of pages) {
    const metadata = pageMetadata(locale, page, { title, description: title });
    const image = Array.isArray(metadata.openGraph?.images) ? metadata.openGraph.images[0] : undefined;
    if (!image || typeof image !== 'object' || !('alt' in image)) throw new Error('Missing social image');
    const url = image.url.toString();
    expect(url).toMatch(locale === 'en' ? /-en\.jpg$/ : /-zh\.jpg$/);
    expect(image).toMatchObject({ width: 1200, height: 630, type: 'image/jpeg', alt: expect.stringContaining(title) });
    expect(metadata.openGraph?.title).toEqual(expect.stringContaining(title));
    expect(metadata.twitter).toMatchObject({ title: metadata.openGraph?.title, card: 'summary_large_image', images: [{ url, alt: image.alt }] });
    const file = await readFile(resolve('apps/website/public', '.' + url));
    expect(await sharp(file).metadata()).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    images.add(url);
  }
  expect(images.size).toBe(pages.length);
});

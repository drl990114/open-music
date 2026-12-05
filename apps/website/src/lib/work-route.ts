import { findWork, missingWorkTitle, works, workPage } from './works';
import { pageMetadata } from './metadata';
import type { SiteLocale } from './locale';

export type WorkRouteProps = { params: Promise<{ slug: string }> };

export function workRouteParams() {
  return works.map(({ slug }) => ({ slug }));
}

export async function workMetadata(locale: SiteLocale, route: WorkRouteProps) {
  const work = findWork((await route.params).slug);
  if (!work) return { title: `${missingWorkTitle[locale]} — OpenMusic`, robots: { index: false, follow: true } };
  const notes = work.notes[locale];
  return pageMetadata(locale, workPage(work.slug), {
    title: `${notes.title} — OpenMusic`,
    description: notes.note,
  });
}

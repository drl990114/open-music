import type { Project, TemplateId } from '../shared/contracts';

export type LibrarySort = 'recent' | 'oldest' | 'name';
export type LibraryFilter = 'all' | TemplateId;
export const HOME_BRIEF_LIMIT = 16_000;
export const LIBRARY_PAGE_SIZE = 12;

export function selectHomeProjects(projects: Project[], query: string, filter: LibraryFilter, sort: LibrarySort, language: string): Project[] {
  const normalized = (value: string) => value.normalize('NFKC').toLocaleLowerCase(language);
  const terms = normalized(query).trim().split(/\s+/).filter(Boolean);
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
  return projects.filter(project => {
    if (filter !== 'all' && project.template !== filter) return false;
    const searchable = normalized(`${project.title} ${project.constraints} ${project.directory}`);
    return terms.every(term => searchable.includes(term));
  }).sort((a, b) => {
    if (sort === 'name') return collator.compare(a.title, b.title) || a.id.localeCompare(b.id);
    if (sort === 'oldest') return a.createdAt.localeCompare(b.createdAt) || collator.compare(a.title, b.title) || a.id.localeCompare(b.id);
    return b.updatedAt.localeCompare(a.updatedAt) || collator.compare(a.title, b.title) || a.id.localeCompare(b.id);
  });
}

export const HOME_SESSION_KEY = 'openmusic.home.v1';
export interface HomeSession {
  version: 1; brief: string; instrument: TemplateId; query: string;
  filter: LibraryFilter; sort: LibrarySort; visibleCount: number;
}
export function readHomeSession(): HomeSession {
  const defaults: HomeSession = { version: 1, brief: '', instrument: 'band', query: '', filter: 'all', sort: 'recent', visibleCount: LIBRARY_PAGE_SIZE };
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(HOME_SESSION_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object' || !('version' in saved) || saved.version !== 1) return defaults;
    const value = saved as Partial<HomeSession>;
    return {
      version: 1,
      brief: typeof value.brief === 'string' ? value.brief : '',
      instrument: ['piano', 'guitar', 'band'].includes(value.instrument ?? '') ? value.instrument! : 'band',
      query: typeof value.query === 'string' ? value.query : '',
      filter: ['all', 'piano', 'guitar', 'band'].includes(value.filter ?? '') ? value.filter! : 'all',
      sort: ['recent', 'oldest', 'name'].includes(value.sort ?? '') ? value.sort! : 'recent',
      visibleCount: Number.isSafeInteger(value.visibleCount) && value.visibleCount! >= LIBRARY_PAGE_SIZE ? value.visibleCount! : LIBRARY_PAGE_SIZE,
    };
  } catch { return defaults; }
}

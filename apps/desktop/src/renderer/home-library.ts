import type { KeyboardEvent } from 'react';
import type { Project, TemplateId } from '../shared/contracts';

export type LibrarySort = 'recent' | 'oldest' | 'name';
export type LibraryFilter = 'all' | TemplateId;
export const HOME_BRIEF_LIMIT = 16_000;
export const LIBRARY_PAGE_SIZE = 12;

export const PROJECT_PINS_KEY = 'openmusic.project-pins.v1';

export function readProjectPins(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PROJECT_PINS_KEY) ?? 'null');
    if (Array.isArray(saved)) return new Set(saved.filter(id => typeof id === 'string' && id));
  } catch { /* An unreadable preference must not block the library. */ }
  return new Set();
}

// Keep each view's own order within both groups. Never reorder the source
// library, which also feeds the latest project and duplicate-name hints.
export function pinnedFirst(projects: Project[], pins?: ReadonlySet<string>) {
  if (!pins?.size) return projects;
  const pinned: Project[] = [];
  const rest: Project[] = [];
  for (const project of projects) (pins.has(project.id) ? pinned : rest).push(project);
  return pinned.concat(rest);
}

function normalizeSearch(value: string, language: string) {
  return value.normalize('NFKC').toLocaleLowerCase(language);
}

export function matchProjects(projects: Project[], query: string, language: string) {
  const terms = normalizeSearch(query, language).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return projects;
  return projects.filter(project => {
    const searchable = normalizeSearch(`${project.title} ${project.constraints} ${project.directory}`, language);
    return terms.every(term => searchable.includes(term));
  });
}

// Enter opens the highlighted result. Prefer an exact title over partial
// titles and incidental matches in a brief or directory, even for pinned items.
export function switcherResults(projects: Project[], query: string, language: string, pins: ReadonlySet<string>) {
  const matches = pinnedFirst(matchProjects(projects, query, language), pins);
  const text = normalizeSearch(query, language).trim();
  if (!text) return matches;
  const terms = text.split(/\s+/);
  const exact: Project[] = [];
  const titles: Project[] = [];
  const other: Project[] = [];
  for (const project of matches) {
    const title = normalizeSearch(project.title, language).trim();
    if (title === text) exact.push(project);
    else if (terms.every(term => title.includes(term))) titles.push(project);
    else other.push(project);
  }
  return exact.concat(titles, other);
}

export function selectHomeProjects(projects: Project[], query: string, filter: LibraryFilter, sort: LibrarySort, language: string): Project[] {
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
  return matchProjects(projects, query, language).filter(project => filter === 'all' || project.template === filter).sort((a, b) => {
    if (sort === 'name') return collator.compare(a.title, b.title) || a.id.localeCompare(b.id);
    if (sort === 'oldest') return a.createdAt.localeCompare(b.createdAt) || collator.compare(a.title, b.title) || a.id.localeCompare(b.id);
    return b.updatedAt.localeCompare(a.updatedAt) || collator.compare(a.title, b.title) || a.id.localeCompare(b.id);
  });
}

// The two lists have independent queries and sort orders. Move through the
// rendered results so paging, filters and disabled projects are respected.
export function navigateProjectResults(event: KeyboardEvent<HTMLElement>, search: HTMLInputElement | null) {
  if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey
    || event.nativeEvent.isComposing || event.keyCode === 229) return;
  const fromSearch = event.target === search;
  const result = (event.target as HTMLElement).closest('[data-project-result]');
  if (result && search && event.key === 'Escape') {
    event.preventDefault();
    search.focus();
    return;
  }
  const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
  if (!fromSearch && !result) return;
  if (!arrow && (fromSearch || (event.key !== 'Home' && event.key !== 'End'))) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-project-result]:enabled'));
  if (!buttons.length) return;
  event.preventDefault();
  const current = buttons.findIndex(button => button === result);
  const next = fromSearch ? (event.key === 'ArrowUp' ? buttons.length - 1 : 0)
    : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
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

function normalizedTitle(value: string, language: string) {
  return normalizeSearch(value.trim(), language);
}

export function suggestedCopyTitle(project: Project, projects: Project[], language: string) {
  const titles = new Set(projects.map(item => normalizedTitle(item.title, language)));
  for (let index = 1; ; index++) {
    const suffix = (language === 'en' ? ' copy' : ' 副本') + (index > 1 ? ' ' + index : '');
    const base = project.title.slice(0, 160 - suffix.length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
    const title = base + suffix;
    if (!titles.has(normalizedTitle(title, language))) return title;
  }
}

/** Resolve collisions against the whole library, independently of filtering and sort order. */
export function projectNameHints(projects: Project[], language: string) {
  const groups = new Map<string, Project[]>();
  for (const project of projects) {
    const key = normalizedTitle(project.title, language);
    const group = groups.get(key);
    if (group) group.push(project);
    else groups.set(key, [project]);
  }
  const hints = new Map<string, { short: string; full: string }>();
  const origins = { json: 'JSON', gp: 'Guitar Pro', abc: 'YuE2 ABC', copy: language === 'en' ? 'Copy' : '副本' };
  const format = new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const seen = new Map<string, number>();
    for (const project of group.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
      const source = project.builtinDemo ? (language === 'en' ? 'Demo' : '示范曲') : project.origin && origins[project.origin];
      const date = new Date(project.createdAt);
      const when = Number.isFinite(date.getTime()) ? format.format(date) : project.createdAt;
      const label = source || when;
      const index = (seen.get(label) ?? 0) + 1;
      seen.set(label, index);
      const name = index > 1 ? label + ' #' + index : label;
      hints.set(project.id, { short: name, full: source ? name + ' · ' + when : name });
    }
  }
  return hints;
}

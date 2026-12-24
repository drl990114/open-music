import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { mountTooltips } from '@local-score/player-ui/tooltip';
import { ArrowRightLeft, FolderOpen, HardDrive, House, Keyboard, Library, MoreHorizontal, Plus, Search, Settings, X } from 'lucide-react';
import type { AppSettings, Project } from '../shared/contracts';
import { ProjectArt, ProjectMenu, type ProjectNameAction } from './Home';
import { matchProjects, navigateProjectResults, pinnedFirst, type projectNameHints } from './home-library';
import { Button, type Translate } from './ui';
import { Input } from './components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './components/ui/dropdown-menu';
import { UpdateNotice } from './UpdateSettings';

interface SidebarProps {
  projects: Project[];
  pins: ReadonlySet<string>;
  onPinProject(id: string, pinned: boolean): void;
  activeId?: string;
  hints: ReturnType<typeof projectNameHints>;
  busy: boolean;
  collapsed: boolean;
  settings?: AppSettings;
  search: RefObject<HTMLInputElement | null>;
  t: Translate;
  onHome(): void;
  onSwitchProject(): void;
  onShortcuts(): void;
  onNew(): void;
  onImport(): void;
  onOpen(project: Project): void;
  onNameProject(project: Project, action: ProjectNameAction): void;
  onDelete(project: Project): void;
  onSettings(): void;
  onUpdates(): void;
}

export function Sidebar({ projects, pins, onPinProject, activeId, hints, busy, collapsed, settings, search, t,
  onHome, onSwitchProject, onShortcuts, onNew, onImport, onOpen, onNameProject, onDelete, onSettings, onUpdates }: SidebarProps) {
  const [query, setQuery] = useState('');
  const library = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (collapsed && library.current) return mountTooltips(library.current, undefined, { placement: 'right' }).destroy;
  }, [collapsed]);
  const term = collapsed ? '' : query.trim();
  const visible = useMemo(() => pinnedFirst(matchProjects(projects, term, settings?.language ?? 'zh-CN'), pins), [projects, term, settings?.language, pins]);
  const clearSearch = () => { setQuery(''); search.current?.focus(); };
  const menuLabel = t('作品菜单', 'Library menu');
  const modifier = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+';
  const libraryLabel = t('作品库', 'Your library');
  const newLabel = t('新建作品', 'New project');
  const importLabel = t('导入曲谱', 'Import score');
  const settingsLabel = t('设置', 'Settings');
  const homeLabel = t('工作台', 'Home');
  return <aside className="om-sidebar" aria-label={t('主导航', 'Main navigation')}>
    <nav className="om-sidebar-top">
      <Button className="om-nav-item om-new-project" tone="primary" disabled={busy || !settings} onClick={onNew}
        aria-label={newLabel} title={t('新建作品（⌘ / Ctrl + N）', 'New project (⌘ / Ctrl + N)')} aria-keyshortcuts="Meta+N Control+N">
        <Plus size={18} /><span className="om-sidebar-label">{newLabel}</span><kbd aria-hidden="true" data-key="N" />
      </Button>
      <Button tone="ghost" className="om-nav-item" aria-label={homeLabel} title={homeLabel}
        aria-current={!activeId ? 'page' : undefined} disabled={busy} onClick={onHome}>
        <House size={17} /><span className="om-sidebar-label">{homeLabel}</span>
      </Button>
      <Button tone="ghost" className="om-nav-item" disabled={busy || !settings} onClick={onImport}
        aria-label={importLabel} title={t('导入曲谱（⌘ / Ctrl + O）', 'Import score (⌘ / Ctrl + O)')} aria-keyshortcuts="Meta+O Control+O">
        <FolderOpen size={17} /><span className="om-sidebar-label">{importLabel}</span><kbd aria-hidden="true" data-key="O" />
      </Button>
    </nav>
    <nav id="project-navigation" className="om-project-nav" aria-label={libraryLabel} onKeyDown={event => navigateProjectResults(event, collapsed ? null : search.current)}>
      <div className="om-nav-caption">
        <h2 className="om-sidebar-label">{libraryLabel}<span className="om-library-count" role="status">{term ? `${visible.length} / ${projects.length}` : projects.length}</span></h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button tone="ghost" size="icon" className="om-library-menu" aria-label={menuLabel} title={menuLabel}>
              {collapsed ? <Library size={17} /> : <MoreHorizontal size={17} />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start">
            <DropdownMenuItem disabled={busy || !projects.length} onSelect={onSwitchProject} aria-keyshortcuts="Meta+K Control+K">
              <ArrowRightLeft />{t('快速切换作品…', 'Switch project…')}
              <kbd className="ml-auto pl-3 font-sans text-xs text-[var(--muted)]" aria-hidden="true">{modifier}K</kbd>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={busy || !settings} onSelect={onNew}><Plus />{newLabel}</DropdownMenuItem>
            <DropdownMenuItem disabled={busy || !settings} onSelect={onImport}><FolderOpen />{importLabel}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={busy || !settings} onSelect={onShortcuts} aria-keyshortcuts="Meta+/ Control+/">
              <Keyboard />{t('键盘快捷键', 'Keyboard shortcuts')}
              <kbd className="ml-auto pl-3 font-sans text-xs text-[var(--muted)]" aria-hidden="true">{modifier}/</kbd>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!settings} onSelect={onSettings}><Settings />{settingsLabel}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {projects.length > 0 && <div className="om-nav-search om-sidebar-label">
        <Search size={15} />
        <Input variant="inline" ref={search} aria-label={t('搜索导航作品', 'Search library navigation')} aria-controls="sidebar-results" placeholder={t('查找作品', 'Find a project')}
          title={t('查找作品（⌘ / Ctrl + Shift + F）', 'Find a project (⌘ / Ctrl + Shift + F)')} aria-keyshortcuts="Meta+Shift+F Control+Shift+F"
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); clearSearch(); } }} />
        {query && <Button tone="ghost" size="icon" aria-label={t('清除导航搜索', 'Clear library search')} onClick={clearSearch}><X size={13} /></Button>}
      </div>}
      <div ref={library} id="sidebar-results" className="om-nav-list">
        {visible.map(project => {
          const hint = hints.get(project.id);
          const pinned = pins.has(project.id);
          const label = [project.title, hint?.full, pinned && t('已置顶', 'Pinned')].filter(Boolean).join(' · ');
          const description = hint ? `${label}\n${project.directory}` : label;
          return <div key={project.id} className="om-nav-project-row">
            <Button tone="ghost" className="om-nav-project" data-project-result="" disabled={busy} onClick={() => onOpen(project)}
              aria-current={activeId === project.id ? 'page' : undefined} aria-label={label}
              title={collapsed ? undefined : description} data-tooltip={collapsed ? description : undefined}>
              <ProjectArt template={project.template} pinned={pinned} />
              <span className="om-sidebar-label"><span>{project.title}</span>{hint && <small>{hint.short}</small>}</span>
            </Button>
            <ProjectMenu side="right" project={project} busy={busy} t={t} hint={hint?.full} pinned={pinned} onPinProject={onPinProject} onNameProject={onNameProject} onDelete={onDelete} />
          </div>;
        })}
        {!projects.length ? <p className="om-nav-empty om-sidebar-label">{t('新建或导入的作品会显示在这里。', 'New and imported projects appear here.')}</p>
          : !visible.length && <div className="om-nav-empty" role="status">{t('没有匹配作品', 'No matching projects')}
            <Button tone="ghost" onClick={clearSearch}>{t('清除搜索', 'Clear search')}</Button>
          </div>}
      </div>
    </nav>
    <footer className="om-sidebar-bottom">
      <UpdateNotice t={t} onOpen={onUpdates} />
      <div className="om-sidebar-preferences">
        <span className="om-local-status om-sidebar-label" title={settings?.projectsDirectoryError || settings?.projectsDirectory}>
          <HardDrive size={17} />{settings?.projectsDirectoryError ? t('目录不可用', 'Folder unavailable') : t('本地工作空间', 'Local workspace')}
        </span>
        <Button tone="ghost" size="icon" disabled={!settings} aria-label={settingsLabel} title={t('设置（⌘ / Ctrl + ,）', 'Settings (⌘ / Ctrl + ,)')} aria-keyshortcuts="Meta+, Control+," onClick={onSettings}>
          <Settings size={17} />
        </Button>
      </div>
    </footer>
  </aside>;
}

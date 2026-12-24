import { CornerDownLeft, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Project } from '../shared/contracts';
import { ProjectArt, templates } from './Home';
import { Input } from './components/ui/input';
import { switcherResults, type projectNameHints } from './home-library';
import { Button, Dialog, type Translate } from './ui';

interface Props {
  projects: Project[];
  pins: ReadonlySet<string>;
  hints: ReturnType<typeof projectNameHints>;
  activeId?: string;
  language: string;
  t: Translate;
  onClose(): void;
  onOpen(project: Project): void;
}

export function ProjectSwitcher({ projects, pins, hints, activeId, language, t, onClose, onOpen }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState<string>();
  const results = useMemo(() => switcherResults(projects, query, language, pins), [projects, query, language, pins]);
  const date = useMemo(() => new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' }), [language]);
  // Keep keyboard selection tied to the project across background list refreshes.
  const selected = results.find(project => project.id === highlight) ?? results[0];
  const listLabel = t('匹配的作品', 'Matching projects');
  useEffect(() => {
    if (selected) document.getElementById(`${id}-${selected.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [id, results, selected]);

  return <Dialog title={t('快速切换作品', 'Switch project')} className="om-switcher" scrollBody={false}
    closeLabel={t('关闭', 'Close')} onClose={onClose}
    onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
    onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); }}>
    <div className="om-project-search">
      <Search size={16} aria-hidden="true" />
      <Input ref={input} variant="inline" role="combobox" autoComplete="off" spellCheck={false}
        aria-label={t('搜索作品', 'Search projects')} placeholder={t('搜索名称、说明或目录', 'Search title, brief or folder')}
        aria-controls={id} aria-expanded="true" aria-autocomplete="list" aria-activedescendant={selected && `${id}-${selected.id}`}
        value={query} onChange={event => { setQuery(event.target.value); setHighlight(undefined); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || !selected) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = results.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1);
            setHighlight(results[(next + results.length) % results.length].id);
          } else if (event.key === 'Enter' && !event.repeat) {
            event.preventDefault();
            onOpen(selected);
          }
        }} />
      <span role="status">{t(`${results.length} 份`, `${results.length} ${results.length === 1 ? 'project' : 'projects'}`)}</span>
    </div>
    <div id={id} className="om-switcher-list" role="listbox" aria-label={listLabel}>
      {results.map(project => {
        const pinned = pins.has(project.id);
        const hint = hints.get(project.id);
        const ensemble = templates.find(template => template.id === project.template)!;
        const brief = project.constraints.trim().replace(/\s+/g, ' ').replace(/^(.{88}).+/u, '$1…');
        const updated = new Date(project.updatedAt);
        const detail = [t(ensemble.name[0]!, ensemble.name[1]!), hint?.full, brief || (!hint && Number.isFinite(updated.getTime()) && date.format(updated))].filter(Boolean).join(' · ');
        return <Button key={project.id} id={`${id}-${project.id}`} role="option" aria-selected={project === selected} tabIndex={-1}
          tone="ghost" title={project.directory} onMouseDown={event => event.preventDefault()} onClick={() => onOpen(project)}>
          <ProjectArt template={project.template} pinned={pinned} />
          <span className="om-switcher-copy">
            <strong>{project.title}{pinned && <span className="om-sr-only">{t(' 已置顶', ' Pinned')}</span>}</strong>
            <small>{detail}</small>
          </span>
          {project.id === activeId && <span>{t('当前', 'Current')}</span>}
          {project === selected && <CornerDownLeft size={15} aria-hidden="true" />}
        </Button>;
      })}
      {!results.length && <p role="presentation">{t('没有匹配作品，试试其他关键词。', 'No matching projects. Try another search.')}</p>}
    </div>
    <footer aria-hidden="true">
      <span><kbd>↑ ↓</kbd>{t('选择', 'Select')}</span>
      <span><kbd>Enter</kbd>{t('打开', 'Open')}</span>
      <span><kbd>Esc</kbd>{t('取消', 'Cancel')}</span>
    </footer>
  </Dialog>;
}

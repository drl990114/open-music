import { localizeDiagnostic } from '../shared/localization';
import { WELCOME_SCORE_TIMING, WELCOME_SCORE_TITLES } from '@local-score/engine/welcome-score-info';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight, AudioLines, Check, ChevronDown, Clock3, Copy, FolderOpen, Guitar, Library, MoreHorizontal, Pencil, Piano, Pin, PinOff, Plus, Search, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import type { AppSettings, Project, ProviderProfile, TemplateId } from '../shared/contracts';
import { requiresApiKey } from '../shared/provider-presets';
import { Button, SelectField, type Translate } from './ui';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { HOME_BRIEF_LIMIT, HOME_SESSION_KEY, LIBRARY_PAGE_SIZE, navigateProjectResults, pinnedFirst, projectNameHints, readHomeSession, selectHomeProjects, type LibraryFilter, type LibrarySort } from './home-library';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './components/ui/dropdown-menu';

export const templates = [
  { id: 'piano' as const, name: ['钢琴', 'Piano'], icon: Piano },
  { id: 'guitar' as const, name: ['吉他', 'Guitar'], icon: Guitar },
  { id: 'band' as const, name: ['乐队', 'Band'], icon: AudioLines },
];
const demoTempo = WELCOME_SCORE_TIMING.tempo;
const demoSeconds = Math.round(WELCOME_SCORE_TIMING.durationSeconds);
const ideas = [
  { template: 'piano' as const, title: ['深夜的一段旋律', 'A late-night melody'], subtitle: ['温暖 · 乐队 · 30 秒', 'Warm · Band · 30 sec'], prompt: ['写一段 30 秒的温暖乐队小品，旋律简洁，伴奏轻柔，适合安静的夜晚。', 'Write a warm 30-second band piece with a simple melody and gentle accompaniment for a quiet evening.'], icon: Piano },
  { template: 'guitar' as const, title: ['让和弦慢慢展开', 'Let the chords unfold'], subtitle: ['轻盈 · 民谣 · 入门', 'Gentle · Folk · Beginner'], prompt: ['写一段轻盈的民谣乐队编配，用简单的和弦与流动的分解和弦，鼓和贝斯轻柔衬托，适合初学者。', 'Write a gentle folk band arrangement with simple chords, flowing arpeggios and soft bass and drums for a beginner.'], icon: Guitar },
  { template: 'band' as const, title: ['从一个律动出发', 'Start with a groove'], subtitle: ['松弛 · 乐队 · 多声部', 'Laid-back · Band · Multitrack'], prompt: ['写一段松弛的乐队编配，用鼓和贝斯建立律动，加入干净的吉他与简短旋律。', 'Write a laid-back band arrangement with a drum and bass groove, clean guitar and a short melody.'], icon: AudioLines },
];
export type ProjectNameAction = 'rename' | 'duplicate';
interface Props {
  projectHints?: ReturnType<typeof projectNameHints>;
  pins?: ReadonlySet<string>;
  onPinProject?(id: string, pinned: boolean): void;
  onNameProject?(project: Project, action: ProjectNameAction): void;
  projects: Project[]; profiles: ProviderProfile[]; settings?: AppSettings; busy: boolean; t: Translate;
  onStart(template: TemplateId, brief?: string): void; onImport(): void; onOpen(project: Project): void; onSettings(): void; onDirectorySettings?(): void; onWelcome?(): void; onDelete?(project: Project): void;
}
export function Home({ projects, projectHints, pins, onPinProject, profiles, settings, busy, t, onStart, onImport, onOpen, onSettings, onDirectorySettings = onSettings, onWelcome, onDelete, onNameProject }: Props) {
  const [restored] = useState(readHomeSession);
  const [brief, setBrief] = useState(restored.brief);
  const instrument: TemplateId = 'band';
  const [query, setQuery] = useState(restored.query);
  const [filter, setFilter] = useState<LibraryFilter>(restored.filter);
  const [sort, setSort] = useState<LibrarySort>(restored.sort);
  const [visibleCount, setVisibleCount] = useState(restored.visibleCount);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [previousIdea, setPreviousIdea] = useState<{ brief: string }>();
  const [showIdeas, setShowIdeas] = useState(false);
  const [ideaNotice, setIdeaNotice] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const allFilter = useRef<HTMLButtonElement>(null);
  const library = useRef<HTMLDivElement>(null);
  const focusProject = useRef<{ id: string; unpinnedIndex?: number } | undefined>(undefined);
  useEffect(() => {
    const pending = focusProject.current;
    if (!pending) return;
    focusProject.current = undefined;
    const cards = Array.from(library.current?.querySelectorAll<HTMLButtonElement>('[data-project-id]') ?? []);
    const target = cards.find(element => element.dataset.projectId === pending.id);
    // Radix restores the menu trigger unless unpinning moved it off this page.
    if (pending.unpinnedIndex === undefined) target?.focus();
    else if (!target) cards[pending.unpinnedIndex]?.focus();
  }, [visibleCount, pins]);
  useEffect(() => {
    try { sessionStorage.setItem(HOME_SESSION_KEY, JSON.stringify({ version: 1, brief, instrument, query, filter, sort, visibleCount })); setSessionUnavailable(false); }
    catch { setSessionUnavailable(true); }
  }, [brief, instrument, query, filter, sort, visibleCount]);
  const disabled = busy || !settings || !!settings.projectsDirectoryError;
  const language = settings?.language ?? 'zh-CN';
  const filtered = useMemo(() => pinnedFirst(selectHomeProjects(projects, query, filter, sort, language), pins), [projects, query, filter, sort, language, pins]);
  const visibleProjects = filtered.slice(0, visibleCount);
  const changePin = onPinProject && ((id: string, pinned: boolean) => {
    if (!pinned && filtered.length > visibleCount) {
      focusProject.current = { id, unpinnedIndex: visibleProjects.findIndex(project => project.id === id) };
    }
    onPinProject(id, pinned);
  });
  const latest = useMemo(() => selectHomeProjects(projects, '', 'all', 'recent', language)[0], [projects, language]);
  const latestTemplate = templates.find(item => item.id === latest?.template);
  const nameHints = useMemo(() => projectHints ?? projectNameHints(projects, language), [projectHints, projects, language]);
  const templateCounts = useMemo(() => {
    const counts: Record<LibraryFilter, number> = { all: projects.length, piano: 0, guitar: 0, band: 0 };
    for (const project of projects) counts[project.template]++;
    return counts;
  }, [projects]);
  const overLimit = brief.length > HOME_BRIEF_LIMIT;
  const missingKeys = profiles.filter(profile => !profile.hasKey && requiresApiKey(profile)).length;
  const configuredProfiles = profiles.length - missingKeys;
  const start = () => { if (!disabled && brief.trim() && !overLimit) onStart(instrument, brief.trim()); };
  const changeQuery = (value: string) => { setQuery(value); setVisibleCount(LIBRARY_PAGE_SIZE); };
  const clearSearch = () => { changeQuery(''); search.current?.focus(); };
  const changeFilter = (value: LibraryFilter) => { setFilter(value); setVisibleCount(LIBRARY_PAGE_SIZE); };
  const resetFilters = () => { changeQuery(''); setFilter('all'); search.current?.focus(); };
  const appendBrief = (ideaText: string) => {
    const next = brief.trim() ? `${brief}\n\n${ideaText}` : ideaText;
    if (next.length > HOME_BRIEF_LIMIT) {
      setIdeaNotice(t('加入这条灵感会超过 16,000 个字符，请先精简想法。原文已保留。', 'This idea would exceed 16,000 characters. Shorten your brief first; your text has been kept.'));
      return;
    }
    setShowIdeas(false);
    setPreviousIdea({ brief });
    setBrief(next);
    setIdeaNotice(brief.trim() ? t('灵感已添加在原文后。', 'Idea added after your text.') : t('灵感已填入，可以继续修改。', 'Idea added. Make it your own.'));
    input.current?.focus();
  };
  const insertIdea = (idea: typeof ideas[number]) => appendBrief(t(idea.prompt[0]!, idea.prompt[1]!));

  return <div className="om-home" aria-busy={!settings || busy}>{settings?.projectsDirectoryError ? <div className="om-banner om-error" role="alert"><span>{localizeDiagnostic(settings.projectsDirectoryError, t)}</span><Button onClick={onDirectorySettings}>{t('选择项目目录', 'Choose projects folder')}</Button></div> : null}
    <div className="om-home-content">
      <header className="om-home-heading">
        <h1>{t('工作台', 'Workspace')}</h1>
        <div className="om-composer-tray">
          {onWelcome && latest ? <span className="om-welcome-project">
            <Button tone="ghost" disabled={disabled} onClick={onWelcome}><AudioLines size={15} />{t('打开示范曲', 'Open the example')}</Button>
          </span> : null}
          <Button tone="ghost" disabled={disabled} onClick={() => onStart(instrument)}><Plus size={15} />{t('从空白曲谱开始', 'Start with a blank score')}</Button>
          <Button disabled={disabled} aria-describedby="home-import-help" title={t('导入 JSON、Guitar Pro 或 YuE2 ABC 曲谱', 'Import JSON, Guitar Pro, or YuE2 ABC scores')} onClick={onImport}><FolderOpen size={15} />{t('导入曲谱', 'Import score')}</Button>
        </div>
      </header>
      <p id="home-import-help" className={`om-home-import-help${latest ? ' om-sr-only' : ''}`}>{t('导入 JSON、Guitar Pro 或 YuE2 ABC 曲谱，即可在本地浏览、试听和导出。', 'Import JSON, Guitar Pro, or YuE2 ABC scores to browse, play and export locally.')}</p>

      {settings && latest ? <section className="om-resume-project" aria-label={t('继续最近作品', 'Resume your latest project')}>
        <div className="om-resume-details">
          <span><Clock3 size={14} aria-hidden="true" />{t('继续最近作品', 'Resume your latest project')}</span>
          <strong title={latest.title}>{latest.title}</strong>
          <small title={latest.constraints}>
            {latestTemplate && t(latestTemplate.name[0]!, latestTemplate.name[1]!)} · <time dateTime={latest.updatedAt}>{new Date(latest.updatedAt).toLocaleDateString(language, { year: 'numeric', month: 'short', day: 'numeric' })}</time>
            {latest.constraints && ` · ${latest.constraints}`}
          </small>
          {nameHints.has(latest.id) ? <small title={latest.directory}>{nameHints.get(latest.id)?.full}</small> : null}
          <Button tone="primary" disabled={busy} onClick={() => onOpen(latest)} aria-label={t(`继续创作 · ${latest.title}`, `Continue creating · ${latest.title}`)}>{t('继续创作', 'Continue creating')}<ArrowRight size={14} /></Button>
        </div>
        <ScoreMotif />
      </section> : null}
      {onWelcome && !latest ? <section className="om-welcome-project om-resume-project" aria-label={t('原创示范曲', 'Original example')}>
        <div className="om-resume-details">
          <span>{t('先从一首完整乐曲开始', 'Start with a complete piece')}</span>
          <strong>{t(WELCOME_SCORE_TITLES['zh-CN'], WELCOME_SCORE_TITLES.en)}</strong>
          <small>{t(`贝斯驱动的 5 轨乐队 · ${demoTempo} BPM · 约 ${demoSeconds} 秒。无需配置模型，直接试听、选取片段与导出。`, `A bass-driven five-piece band · ${demoTempo} BPM · about ${demoSeconds} seconds. Listen, select passages and export without a model.`)}</small>
          <Button tone="primary" disabled={disabled} onClick={onWelcome}><AudioLines size={15} />{t('打开示范曲', 'Open the example')}<ArrowRight size={14} /></Button>
        </div>
        <ScoreMotif />
      </section> : null}

      <section className="om-home-hero" aria-labelledby="home-title">
        <div className="om-section-heading">
          <h2 id="home-title">{t('记录灵感', 'Capture an idea')}</h2>
          <button className="om-api-status" disabled={busy || !settings} onClick={onSettings}>{configuredProfiles ? <Check size={13} /> : <span className="om-api-dot-empty" />}<span>{!settings ? t('正在载入模型配置…', 'Loading model profiles…') : missingKeys ? t(`${missingKeys} 个模型配置缺少密钥`, `${missingKeys} model profile${missingKeys === 1 ? '' : 's'} need${missingKeys === 1 ? 's' : ''} a key`) : profiles.length ? t(`已保存 ${profiles.length} 个模型配置`, `${profiles.length} model profile${profiles.length === 1 ? '' : 's'} saved`) : t('尚未连接模型', 'No model connected')}</span><span>{profiles.length ? t('管理配置', 'Manage profiles') : t('配置模型', 'Set up a model')}<ArrowUpRight size={12} /></span></button>
        </div>
        <form className="om-home-composer" onSubmit={event => { event.preventDefault(); start(); }}>
          <div className="om-home-input-surface">
            <label className="om-sr-only" htmlFor="music-idea">{t('描述音乐想法', 'Describe your music')}</label>
            <Textarea variant="inline" ref={input} id="music-idea" value={brief} disabled={disabled} aria-invalid={overLimit || undefined} aria-describedby="home-brief-help" onChange={event => { setBrief(event.target.value); setPreviousIdea(undefined); setIdeaNotice(''); }} placeholder={t('写下风格、乐器，或你脑海里的那段旋律…', 'Describe a style, an instrument or the melody in your head…')} rows={2} onKeyDown={event => {
              if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== 'Enter'
                || event.metaKey === event.ctrlKey || event.altKey || event.shiftKey) return;
              event.preventDefault();
              if (!event.repeat) start();
            }} />
            <div className="om-home-composer-footer">
              <Button disabled={disabled} aria-expanded={showIdeas} aria-controls="home-ideas" onClick={() => setShowIdeas(value => !value)}>
                <Sparkles size={14} />{t('示例与提纲', 'Ideas and outline')}<ChevronDown size={13} />
              </Button>
              <span className="om-home-ensemble"><AudioLines size={15} />{t('默认乐队编制，可在创作助手中调整乐器与风格', 'Starts with a band. Choose instruments and style in the music assistant.')}</span>
              <Button className="om-start-button" tone="primary" type="submit" disabled={disabled || !brief.trim() || overLimit}>{t('开始创作', 'Start creating')}<ArrowUp size={17} /></Button>
            </div>
            <div id="home-brief-help" className={`om-home-brief-help ${overLimit ? 'om-error' : ''}`}>
              <span>{overLimit ? t('请精简至 16,000 个字符以内，原文会保留。', 'Shorten to 16,000 characters. Your text is kept.') : t('⌘ / Ctrl + Enter 开始创作', '⌘ / Ctrl + Enter to start')}</span>
              <span>{brief.length.toLocaleString(language)} / 16,000</span>
            </div>
            {brief ? <div className="om-home-draft-actions"><span>{sessionUnavailable ? t('会话暂存不可用，离开前请复制想法。', 'Session storage is unavailable. Copy your idea before leaving.') : t('想法在本次窗口会话中保留', 'Your idea is kept for this window session')}</span><Button tone="ghost" disabled={disabled} onClick={() => { setPreviousIdea({ brief }); setBrief(''); setIdeaNotice(t('想法已清空，可以撤销。', 'Idea cleared. You can undo this.')); input.current?.focus(); }}>{t('清空想法', 'Clear idea')}</Button></div> : null}
            {ideaNotice ? <div className="om-home-idea-notice" role="status"><span>{ideaNotice}</span>{previousIdea ? <Button tone="ghost" disabled={disabled} onClick={() => { setBrief(previousIdea.brief); setPreviousIdea(undefined); setIdeaNotice(t('已恢复上一步想法。', 'Previous idea restored.')); input.current?.focus(); }}><Undo2 size={13} />{t('撤销', 'Undo')}</Button> : null}</div> : null}
          </div>
          <div className="om-inspiration" id="home-ideas" hidden={!showIdeas}>
            <div className="om-brief-tools"><Button tone="ghost" disabled={disabled} onClick={() => appendBrief(t('情绪：\n速度与时长：\n参考风格：\n演奏难度：', 'Mood:\nTempo and duration:\nStyle reference:\nPlaying difficulty:'))}>{t('加入创作提纲', 'Add a brief outline')}</Button><span>{t('提纲会添加到当前草稿末尾。', 'The outline is added to the end of your draft.')}</span></div>
            <div className="om-idea-grid">{ideas.map(idea => <button type="button" key={idea.template} className={`om-idea-card om-idea-${idea.template}`} disabled={disabled} onClick={() => insertIdea(idea)}><span className="om-idea-icon"><idea.icon size={21} strokeWidth={1.5} /></span><span><strong>{t(idea.title[0]!, idea.title[1]!)}</strong><small>{t(idea.subtitle[0]!, idea.subtitle[1]!)}</small></span><ArrowUpRight size={15} /></button>)}</div>
          </div>
        </form>
        {!configuredProfiles && settings ? <p className="om-home-offline-note">{t('无需模型也能新建、导入、浏览和试听曲谱。', 'Create, import, browse and play scores without a model.')}</p> : null}
      </section>

      <section className="om-recent" aria-labelledby="recent-title" onKeyDown={event => navigateProjectResults(event, search.current)}>
        <header className="om-section-heading om-library-heading">
          <h2 id="recent-title">{t('你的作品', 'Your projects')}</h2>
          {projects.length ? <div className="om-library-controls">
            {settings && <div className="om-library-filters" role="group" aria-label={t('按编制筛选', 'Filter by ensemble')}>
              {[{ id: 'all' as const, name: ['全部', 'All'] }, ...templates].map(item => {
                const label = t(item.name[0]!, item.name[1]!);
                const count = templateCounts[item.id];
                return <Button key={item.id} ref={item.id === 'all' ? allFilter : undefined} tone="ghost"
                  aria-pressed={filter === item.id} data-count={count} aria-label={`${label} (${count})`}
                  onClick={() => changeFilter(item.id)}>{label}</Button>;
              })}
            </div>}
            <div className="om-project-search">
              <Search size={15} />
              <Input variant="inline" ref={search} type="search" aria-controls="home-results" aria-label={t('搜索作品', 'Search projects')}
                placeholder={t('搜索名称、说明或目录', 'Search title, brief or folder')} value={query}
                onChange={event => changeQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Escape' && query && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); clearSearch(); } }} />
              {query && <Button tone="ghost" size="icon" aria-label={t('清除搜索', 'Clear search')} onClick={clearSearch}><X size={13} /></Button>}
            </div>
            {settings && <SelectField aria-label={t('作品排序', 'Sort projects')} value={sort}
              onValueChange={value => { setSort(value as LibrarySort); setVisibleCount(LIBRARY_PAGE_SIZE); }}
              options={[{ value: 'recent', label: t('最近更新', 'Recently updated') }, { value: 'oldest', label: t('最早创建', 'Oldest created') }, { value: 'name', label: t('名称顺序', 'Name') }]} />}
          </div> : null}
        </header>
        {settings && projects.length && (query.trim() || filter !== 'all') ? <div className="om-active-filters" aria-label={t('当前筛选', 'Active filters')}>{query.trim() ? <Button tone="ghost" onClick={clearSearch} aria-label={t(`移除搜索条件：${query}`, `Remove search: ${query}`)}>{t('搜索', 'Search')}: {query}<X size={12} /></Button> : null}{filter !== 'all' ? <Button tone="ghost" onClick={() => { changeFilter('all'); allFilter.current?.focus(); }} aria-label={t('移除编制筛选', 'Remove ensemble filter')}>{t(templates.find(item => item.id === filter)!.name[0]!, templates.find(item => item.id === filter)!.name[1]!)}<X size={12} /></Button> : null}<Button tone="ghost" onClick={resetFilters}>{t('重置全部', 'Reset all')}</Button>
          <span className="om-library-results" role="status">{t(`${filtered.length} / ${projects.length} 份作品`, `${filtered.length} of ${projects.length} projects`)}</span>
        </div> : null}
        {!settings ? <div className="om-library-loading" role="status">{t('正在载入作品库…', 'Loading your library…')}</div> : projects.length ? <>
          <div className="om-recent-list" id="home-results" ref={library}>
            {visibleProjects.map(project => {
              const template = templates.find(item => item.id === project.template)!;
              const hint = nameHints.get(project.id)?.full;
              const pinned = pins?.has(project.id);
              const updated = new Date(project.updatedAt);
              const date = updated.toLocaleDateString(language, { year: 'numeric', month: 'short', day: 'numeric' });
              const brief = project.constraints.trim() || t(template.name[0]!, template.name[1]!);
              // Keep the row and its spoken name short even for a full creative brief.
              const summary = brief.replace(/\s+/g, ' ').replace(/^(.{64}).+/u, '$1…');
              const label = [project.title, pinned && t('已置顶', 'Pinned'), hint, summary, date, hint && project.directory].filter(Boolean).join(' ');
              return <div className="om-project-card-wrap" key={project.id}>
                <button className="om-project-card" data-project-id={project.id} data-project-result="" disabled={busy} onClick={() => onOpen(project)}
                  aria-label={t(`打开作品：${label}`, `Open project: ${label}`)}>
                  <ProjectArt template={project.template} pinned={pinned} />
                  <span className="om-project-card-copy">
                    <strong title={project.title}>{project.title}</strong>{' '}
                    {hint ? <small className="om-project-location" title={project.directory}>{hint}</small> : null}
                  </span>{' '}
                  <small title={project.constraints}>{summary}</small>{' '}
                  <time dateTime={project.updatedAt} title={updated.toLocaleString(language)}>{date}</time>
                </button>
                {onDelete ? <ProjectMenu project={project} busy={busy} t={t} hint={hint} pinned={pinned} onPinProject={changePin} onNameProject={onNameProject} onDelete={onDelete} className="om-project-card-actions" /> : null}
              </div>;
            })}
            {!filtered.length ? <div className="om-search-empty"><Search size={21} /><p>{t('没有找到相关作品', 'No matching projects')}</p><span>{t('试试其他关键词，或清除筛选。', 'Try another search, or clear the filters.')}</span><Button tone="ghost" onClick={resetFilters}>{query && filter === 'all' ? t('清除搜索', 'Clear search') : t('清除筛选', 'Clear filters')}</Button></div> : null}
          </div>
          {filtered.length > visibleProjects.length ? <div className="om-library-more"><Button onClick={() => { focusProject.current = { id: filtered[visibleProjects.length].id }; setVisibleCount(count => count + LIBRARY_PAGE_SIZE); }}>{t(`再显示 ${Math.min(LIBRARY_PAGE_SIZE, filtered.length - visibleProjects.length)} 份作品`, `Show ${Math.min(LIBRARY_PAGE_SIZE, filtered.length - visibleProjects.length)} more projects`)}</Button><span>{t(`已显示 ${visibleProjects.length} / ${filtered.length} 份`, `Showing ${visibleProjects.length} of ${filtered.length}`)}</span></div> : null}
        </> : <div className="om-library-empty"><span className="om-empty-library-icon"><Library size={23} strokeWidth={1.5} /></span><div><h3>{t('还没有作品', 'No projects yet')}</h3><p>{t('新建作品或导入曲谱后，就能在这里找到它。', 'Create a project or import a score to add it to your library.')}</p></div><Button disabled={disabled} onClick={() => onStart(instrument)}><Plus size={15} />{t('新建作品', 'New project')}<ArrowRight size={14} /></Button></div>}
      </section>
      <footer className="om-home-footnote"><FolderOpen size={12} />{t('作品、对话与版本，保存在这台设备。', 'Your projects, conversations and revisions stay on this device.')}</footer>
    </div>
  </div>;
}

// Decorative staff only. The library doesn't load a score to render a project summary.
function ScoreMotif() {
  return <svg className="om-score-motif" aria-hidden="true" viewBox="0 0 620 210" preserveAspectRatio="xMaxYMax meet" fill="none">
    <circle className="om-score-sun" cx="460" cy="68" r="54" />
    <g stroke="currentColor" strokeWidth=".9" opacity=".28">
      {Array.from({ length: 22 }, (_, i) => <path key={i}
        d={`M0 ${90 + 6 * i} C180 ${225 + 3 * i} 340 ${15 + 11 * i} 665 ${206 - 7 * i}`} />)}
    </g>
    <g stroke="currentColor" strokeWidth="1.5" opacity=".75">
      {[0, 11, 22, 33, 44].map(y => <path key={y} transform={`translate(0 ${y})`} d="M0 170C120 180 184 16 320 52S490 150 650 0" />)}
    </g>
    <g fill="currentColor">
      {[[111,155], [154,140], [198,105], [230,79], [263,81], [320,52], [375,80], [421,96], [490,128], [550,104], [586,70]].map(([x,y]) =>
        <ellipse key={x} cx={x} cy={y} rx="8.5" ry="5.6" transform={`rotate(-22 ${x} ${y})`} />)}
      <path d="M205 64L271 33V40L205 71ZM367 110L414 126V133L367 117ZM557 63L594 33V40L557 70Z" />
    </g>
    <path stroke="currentColor" strokeWidth="2.4" d="M118 154V116M161 139V101M205 104V65M237 78V51M270 80V35M313 53V93M368 81V115M414 97V132M497 127V88M557 103V64M593 69V34" />
  </svg>;
}

export function ProjectArt({ template, pinned }: { template: TemplateId; pinned?: boolean }) {
  const Icon = templates.find(item => item.id === template)!.icon;
  return <span className={`om-project-art om-project-art-${template}`} aria-hidden="true">
    <Icon size={17} />
    {pinned && <span className="om-project-pin"><Pin size={10} fill="currentColor" /></span>}
  </span>;
}

export function ProjectMenu({ project, busy, t, hint, pinned, onPinProject, onNameProject, onDelete, className = '', side = 'bottom' }: {
  project: Project; busy: boolean; t: Translate; hint?: string; className?: string; side?: 'right' | 'bottom';
  pinned?: boolean; onPinProject?: Props['onPinProject'];
  onNameProject?: Props['onNameProject']; onDelete(project: Project): void;
}) {
  const name = hint ? `${project.title} · ${hint}` : project.title;
  const label = t(`作品操作：${name}`, `Project actions: ${name}`);
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button tone="ghost" size="icon" className={`om-project-actions ${className}`} disabled={busy} aria-label={label} title={label}><MoreHorizontal size={16} /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent side={side} align={side === 'right' ? 'start' : 'end'}>
      {onPinProject && <DropdownMenuItem disabled={busy} onSelect={() => onPinProject(project.id, !pinned)}>
        {pinned ? <><PinOff />{t('取消置顶', 'Unpin project')}</> : <><Pin />{t('置顶作品', 'Pin project')}</>}
      </DropdownMenuItem>}
      {onNameProject && <>
        <DropdownMenuItem disabled={busy} onSelect={() => onNameProject(project, 'rename')}><Pencil />{t('重命名…', 'Rename…')}</DropdownMenuItem>
        <DropdownMenuItem disabled={busy} onSelect={() => onNameProject(project, 'duplicate')}><Copy />{t('复制作品…', 'Duplicate project…')}</DropdownMenuItem>
        <DropdownMenuSeparator />
      </>}
      <DropdownMenuItem className="text-[var(--danger)]" disabled={busy} onSelect={() => onDelete(project)}><Trash2 />{t('删除作品…', 'Delete project…')}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

import { localizeDiagnostic } from '../shared/localization';
import { WELCOME_SCORE_TITLES } from '@local-score/engine/welcome-score-info';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight, AudioLines, Check, FolderOpen, Guitar, Library, MoreHorizontal, Piano, Plus, Search, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import type { AppSettings, Project, ProviderProfile, TemplateId } from '../shared/contracts';
import { requiresApiKey } from '../shared/provider-presets';
import { Button, SelectField, type Translate } from './ui';
import { Input } from './components/ui/input';
import { Textarea } from './components/ui/textarea';
import { HOME_BRIEF_LIMIT, HOME_SESSION_KEY, LIBRARY_PAGE_SIZE, readHomeSession, selectHomeProjects, type LibraryFilter, type LibrarySort } from './home-library';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu';

export const templates = [
  { id: 'piano' as const, name: ['钢琴', 'Piano'], icon: Piano },
  { id: 'guitar' as const, name: ['吉他', 'Guitar'], icon: Guitar },
  { id: 'band' as const, name: ['乐队', 'Band'], icon: AudioLines },
];
const ideas = [
  { template: 'piano' as const, title: ['深夜的一段旋律', 'A late-night melody'], subtitle: ['温暖 · 乐队 · 30 秒', 'Warm · Band · 30 sec'], prompt: ['写一段 30 秒的温暖乐队小品，旋律简洁，伴奏轻柔，适合安静的夜晚。', 'Write a warm 30-second band piece with a simple melody and gentle accompaniment for a quiet evening.'], icon: Piano },
  { template: 'guitar' as const, title: ['让和弦慢慢展开', 'Let the chords unfold'], subtitle: ['轻盈 · 民谣 · 入门', 'Gentle · Folk · Beginner'], prompt: ['写一段轻盈的民谣乐队编配，用简单的和弦与流动的分解和弦，鼓和贝斯轻柔衬托，适合初学者。', 'Write a gentle folk band arrangement with simple chords, flowing arpeggios and soft bass and drums for a beginner.'], icon: Guitar },
  { template: 'band' as const, title: ['从一个律动出发', 'Start with a groove'], subtitle: ['松弛 · 乐队 · 多声部', 'Laid-back · Band · Multitrack'], prompt: ['写一段松弛的乐队编配，用鼓和贝斯建立律动，加入干净的吉他与简短旋律。', 'Write a laid-back band arrangement with a drum and bass groove, clean guitar and a short melody.'], icon: AudioLines },
];
interface Props {
  projects: Project[]; profiles: ProviderProfile[]; settings?: AppSettings; busy: boolean; t: Translate;
  onStart(template: TemplateId, brief?: string): void; onImport(): void; onOpen(project: Project): void; onSettings(): void; onDirectorySettings?(): void; onWelcome?(): void; onDelete?(project: Project): void;
}
export function Home({ projects, profiles, settings, busy, t, onStart, onImport, onOpen, onSettings, onDirectorySettings = onSettings, onWelcome, onDelete }: Props) {
  const [restored] = useState(readHomeSession);
  const [brief, setBrief] = useState(restored.brief);
  const instrument: TemplateId = 'band';
  const [query, setQuery] = useState(restored.query);
  const [filter, setFilter] = useState<LibraryFilter>(restored.filter);
  const [sort, setSort] = useState<LibrarySort>(restored.sort);
  const [visibleCount, setVisibleCount] = useState(restored.visibleCount);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [previousIdea, setPreviousIdea] = useState<{ brief: string }>();
  const [ideaNotice, setIdeaNotice] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const allFilter = useRef<HTMLButtonElement>(null);
  const library = useRef<HTMLDivElement>(null);
  const focusProject = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusProject.current) return;
    const target = Array.from(library.current?.querySelectorAll<HTMLButtonElement>('[data-project-id]') ?? []).find(element => element.dataset.projectId === focusProject.current);
    target?.focus();
    focusProject.current = undefined;
  }, [visibleCount]);
  useEffect(() => {
    try { sessionStorage.setItem(HOME_SESSION_KEY, JSON.stringify({ version: 1, brief, instrument, query, filter, sort, visibleCount })); setSessionUnavailable(false); }
    catch { setSessionUnavailable(true); }
  }, [brief, instrument, query, filter, sort, visibleCount]);
  const disabled = busy || !settings || !!settings.projectsDirectoryError;
  const language = settings?.language ?? 'zh-CN';
  const filtered = useMemo(() => selectHomeProjects(projects, query, filter, sort, language), [projects, query, filter, sort, language]);
  const visibleProjects = filtered.slice(0, visibleCount);
  const latest = useMemo(() => selectHomeProjects(projects, '', 'all', 'recent', language)[0], [projects, language]);
  const duplicateTitles = useMemo(() => {
    const titleCounts = new Map<string, number>();
    const normalizeTitle = (title: string) => title.normalize('NFKC').toLocaleLowerCase(language);
    for (const project of projects) titleCounts.set(normalizeTitle(project.title), (titleCounts.get(normalizeTitle(project.title)) ?? 0) + 1);
    return new Set(projects.filter(project => titleCounts.get(normalizeTitle(project.title))! > 1).map(project => project.id));
  }, [projects, language]);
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
    setPreviousIdea({ brief });
    setBrief(next);
    setIdeaNotice(brief.trim() ? t('灵感已添加在原文后。', 'Idea added after your text.') : t('灵感已填入，可以继续修改。', 'Idea added. Make it your own.'));
    input.current?.focus();
  };
  const insertIdea = (idea: typeof ideas[number]) => appendBrief(t(idea.prompt[0]!, idea.prompt[1]!));

  return <div className="om-home" aria-busy={!settings || busy}>{settings?.projectsDirectoryError ? <div className="om-banner om-error" role="alert"><span>{localizeDiagnostic(settings.projectsDirectoryError, t)}</span><Button onClick={onDirectorySettings}>{t('选择项目目录', 'Choose projects folder')}</Button></div> : null}
    <div className="om-home-content">
      {settings && latest ? <section className="om-resume-project" aria-label={t('继续最近作品', 'Resume your latest project')}><div><span>{t('继续最近作品', 'Resume your latest project')}</span><strong>{latest.title}</strong><small>{latest.constraints || t('从上次保存的曲谱继续', 'Pick up from the last saved score')}</small>{duplicateTitles.has(latest.id) ? <small title={latest.directory}>{latest.directory}</small> : null}</div><Button disabled={busy} onClick={() => onOpen(latest)} aria-label={t(`继续作品：${latest.title}`, `Continue project: ${latest.title}`)}>{t('继续创作', 'Continue creating')}<ArrowRight size={14} /></Button></section> : null}
      <section className="om-home-hero" aria-labelledby="home-title">
        <div className="om-home-signature"><img src="/branding/openmusic.png" width={56} height={56} alt="" /></div>
        <h1 id="home-title">{t('今天，想写一首什么？', 'What would you like to make?')}</h1>
        <p>{t('写下旋律、风格或乐器的想法，创建作品后再继续编配。', 'Describe a melody, style or set of instruments, then create a project to develop the arrangement.')}</p>
        <form className="om-home-composer" onSubmit={event => { event.preventDefault(); start(); }}>
          <div className="om-home-input-surface">
            <label className="om-sr-only" htmlFor="music-idea">{t('描述音乐想法', 'Describe your music')}</label>
            <Textarea variant="inline" ref={input} id="music-idea" value={brief} disabled={disabled} aria-invalid={overLimit || undefined} aria-describedby="home-brief-help" onChange={event => { setBrief(event.target.value); setPreviousIdea(undefined); setIdeaNotice(''); }} placeholder={t('例如：写一段旋律温暖的独立摇滚器乐，吉他保持留白。', 'For example: Write a warm indie rock instrumental with space between guitar phrases.')} rows={3} onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); start(); } }} />
            <div className="om-home-composer-footer">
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
          <div className="om-brief-tools"><Button tone="ghost" disabled={disabled} onClick={() => appendBrief(t('情绪：\n速度与时长：\n参考风格：\n演奏难度：', 'Mood:\nTempo and duration:\nStyle reference:\nPlaying difficulty:'))}>{t('加入创作提纲', 'Add a brief outline')}</Button><span>{t('提纲会添加到当前草稿末尾。', 'The outline is added to the end of your draft.')}</span></div>
          <div className="om-composer-tray"><Button tone="ghost" disabled={disabled} onClick={onImport}><Plus size={14} />{t('导入曲谱', 'Import score')}</Button><Button tone="ghost" disabled={disabled} onClick={() => onStart(instrument)}>{t('从空白曲谱开始', 'Start with a blank score')}<ArrowRight size={13} /></Button></div>
          <p className="om-home-import-help">{t('导入 JSON、Guitar Pro 或 YuE2 ABC 曲谱，即可在本地浏览、试听和导出。', 'Import JSON, Guitar Pro, or YuE2 ABC scores to browse, play and export locally.')}</p>
        </form>
        <button className="om-api-status" disabled={busy || !settings} onClick={onSettings}>{configuredProfiles ? <Check size={13} /> : <span className="om-api-dot-empty" />}<span>{!settings ? t('正在载入模型配置…', 'Loading model profiles…') : missingKeys ? t(`${missingKeys} 个模型配置缺少密钥`, `${missingKeys} model profile${missingKeys === 1 ? '' : 's'} need${missingKeys === 1 ? 's' : ''} a key`) : profiles.length ? t(`已保存 ${profiles.length} 个模型配置`, `${profiles.length} model profile${profiles.length === 1 ? '' : 's'} saved`) : t('尚未连接模型', 'No model connected')}</span><span>{profiles.length ? t('管理配置', 'Manage profiles') : t('配置模型', 'Set up a model')}<ArrowUpRight size={12} /></span></button>
        {!configuredProfiles && settings ? <p className="om-home-offline-note">{t('无需模型也能新建、导入、浏览和试听曲谱。', 'Create, import, browse and play scores without a model.')}</p> : null}
      </section>

      {onWelcome ? <section className="om-resume-project om-welcome-project" aria-label={t('原创示范曲', 'Original example')}><div><span>{t('先从一首完整乐曲开始', 'Start with a complete piece')}</span><strong>{t(WELCOME_SCORE_TITLES['zh-CN'], WELCOME_SCORE_TITLES.en)}</strong><small>{t('贝斯驱动的 5 轨乐队 · 136 BPM · 约 85 秒。无需配置模型，直接试听、选取片段与导出。', 'A bass-driven five-piece band · 136 BPM · about 85 seconds. Listen, select passages and export without a model.')}</small></div><Button disabled={disabled} onClick={onWelcome}><AudioLines size={15} />{t('打开示范曲', 'Open the example')}<ArrowRight size={14} /></Button></section> : null}

      <section className="om-inspiration" aria-labelledby="inspiration-title">
        <div className="om-section-heading"><h2 id="inspiration-title"><Sparkles size={15} />{t('给灵感一个起点', 'A little inspiration')}</h2><span>{t('选一个想法，再加上你的风格', 'Pick an idea. Add your own touch.')}</span></div>
        <div className="om-idea-grid">{ideas.map(idea => <button key={idea.template} className={`om-idea-card om-idea-${idea.template}`} disabled={disabled} onClick={() => insertIdea(idea)}><span className="om-idea-icon"><idea.icon size={21} strokeWidth={1.5} /></span><span><strong>{t(idea.title[0]!, idea.title[1]!)}</strong><small>{t(idea.subtitle[0]!, idea.subtitle[1]!)}</small></span><ArrowUpRight size={15} /></button>)}</div>
      </section>

      <section className="om-recent" aria-labelledby="recent-title">
        <div className="om-section-heading"><h2 id="recent-title">{t('你的作品', 'Your projects')}<span className="om-count">{projects.length}</span></h2>{projects.length ? <div className="om-project-search"><Search size={14} /><Input variant="inline" ref={search} type="search" aria-label={t('搜索作品', 'Search projects')} placeholder={t('搜索名称、创作说明或目录', 'Search by name, brief or folder')} value={query} onChange={event => changeQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); clearSearch(); } }} />{query ? <Button tone="ghost" aria-label={t('清除搜索', 'Clear search')} onClick={clearSearch}><X size={13} /></Button> : null}</div> : <span>{t('每一个想法，都值得留下', 'Make room for your next idea')}</span>}</div>
        {settings && projects.length ? <div className="om-library-controls">
          <div className="om-library-filters" role="group" aria-label={t('按编制筛选', 'Filter by ensemble')}>{[{ id: 'all' as const, name: [t('全部', 'All')] }, ...templates].map(item => <Button key={item.id} ref={item.id === 'all' ? allFilter : undefined} tone="ghost" aria-pressed={filter === item.id} data-count={templateCounts[item.id]} aria-label={`${item.id === 'all' ? item.name[0] : t(item.name[0]!, item.name[1]!)} (${templateCounts[item.id]})`} onClick={() => changeFilter(item.id)}>{item.id === 'all' ? item.name[0] : t(item.name[0]!, item.name[1]!)}</Button>)}</div>
          <SelectField aria-label={t('作品排序', 'Sort projects')} value={sort} onValueChange={value => { setSort(value as LibrarySort); setVisibleCount(LIBRARY_PAGE_SIZE); }} options={[{ value: 'recent', label: t('最近更新', 'Recently updated') }, { value: 'oldest', label: t('最早创建', 'Oldest created') }, { value: 'name', label: t('名称顺序', 'Name') }]} />
          <span className="om-library-results" role="status">{t(`${filtered.length} / ${projects.length} 份作品`, `${filtered.length} of ${projects.length} projects`)}</span>
        </div> : null}
        {settings && projects.length && (query.trim() || filter !== 'all') ? <div className="om-active-filters" aria-label={t('当前筛选', 'Active filters')}>{query.trim() ? <Button tone="ghost" onClick={clearSearch} aria-label={t(`移除搜索条件：${query}`, `Remove search: ${query}`)}>{t('搜索', 'Search')}: {query}<X size={12} /></Button> : null}{filter !== 'all' ? <Button tone="ghost" onClick={() => { changeFilter('all'); allFilter.current?.focus(); }} aria-label={t('移除编制筛选', 'Remove ensemble filter')}>{t(templates.find(item => item.id === filter)!.name[0]!, templates.find(item => item.id === filter)!.name[1]!)}<X size={12} /></Button> : null}<Button tone="ghost" onClick={resetFilters}>{t('重置全部', 'Reset all')}</Button></div> : null}
        {!settings ? <div className="om-library-loading" role="status">{t('正在载入作品库…', 'Loading your library…')}</div> : projects.length ? <>
          <div className="om-recent-list" ref={library}>{visibleProjects.map(project => <div className="om-project-card-wrap" key={project.id}><button className="om-project-card" data-project-id={project.id} disabled={busy} onClick={() => onOpen(project)} aria-label={t(`打开作品：${project.title}${duplicateTitles.has(project.id) ? ` · ${project.directory}` : ''}`, `Open project: ${project.title}${duplicateTitles.has(project.id) ? ` · ${project.directory}` : ''}`)}><div className={`om-project-art om-project-art-${project.template}`} aria-hidden="true"><div className="om-score-motif">{Array.from({ length: 14 }, (_, index) => <i key={index} />)}</div><span><FileGlyph template={project.template} />{t(templates.find(item => item.id === project.template)!.name[0]!, templates.find(item => item.id === project.template)!.name[1]!)}</span><ArrowUpRight size={17} /></div><div className="om-project-card-copy"><strong title={project.title}>{project.title}</strong><small title={project.constraints}>{project.constraints || t('继续你的音乐想法', 'Continue where you left off')}</small>{duplicateTitles.has(project.id) ? <small className="om-project-location" title={project.directory}>{project.directory}</small> : null}<time dateTime={project.updatedAt} title={new Date(project.updatedAt).toLocaleString(language)}>{t('更新于 ', 'Updated ')}{new Date(project.updatedAt).toLocaleDateString(language, { year: 'numeric', month: 'short', day: 'numeric' })}</time></div></button>{onDelete ? <ProjectMenu project={project} busy={busy} t={t} onDelete={onDelete} className="om-project-card-actions" /> : null}</div>)}{!filtered.length ? <div className="om-search-empty"><Search size={21} /><p>{t('没有找到相关作品', 'No matching projects')}</p><span>{t('试试其他关键词，或清除筛选。', 'Try another search, or clear the filters.')}</span><Button tone="ghost" onClick={resetFilters}>{query && filter === 'all' ? t('清除搜索', 'Clear search') : t('清除筛选', 'Clear filters')}</Button></div> : null}</div>
          {filtered.length > visibleProjects.length ? <div className="om-library-more"><Button onClick={() => { focusProject.current = filtered[visibleProjects.length]?.id; setVisibleCount(count => count + LIBRARY_PAGE_SIZE); }}>{t(`再显示 ${Math.min(LIBRARY_PAGE_SIZE, filtered.length - visibleProjects.length)} 份作品`, `Show ${Math.min(LIBRARY_PAGE_SIZE, filtered.length - visibleProjects.length)} more projects`)}</Button><span>{t(`已显示 ${visibleProjects.length} / ${filtered.length} 份`, `Showing ${visibleProjects.length} of ${filtered.length}`)}</span></div> : null}
        </> : <div className="om-library-empty"><span className="om-empty-library-icon"><Library size={23} strokeWidth={1.5} /></span><div><h3>{t('还没有作品', 'No projects yet')}</h3><p>{t('新建作品或导入曲谱后，就能在这里找到它。', 'Create a project or import a score to add it to your library.')}</p></div><Button disabled={disabled} onClick={() => onStart(instrument)}><Plus size={15} />{t('新建作品', 'New project')}<ArrowRight size={14} /></Button></div>}
      </section>
      <footer className="om-home-footnote"><FolderOpen size={12} />{t('作品、对话与版本，保存在这台设备。', 'Your projects, conversations and revisions stay on this device.')}</footer>
    </div>
  </div>;
}
export function FileGlyph({ template }: { template: TemplateId }) { const Icon = template === 'guitar' ? Guitar : template === 'band' ? AudioLines : Piano; return <Icon size={17} strokeWidth={1.5} />; }

export function ProjectMenu({ project, busy, t, onDelete, className = '' }: { project: Project; busy: boolean; t: Translate; onDelete(project: Project): void; className?: string }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><Button tone="ghost" className={`om-project-actions ${className}`} disabled={busy} aria-label={t(`作品操作：${project.title}`, `Project actions: ${project.title}`)} title={t(`作品操作：${project.title}`, `Project actions: ${project.title}`)}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem className="text-[var(--danger)]" disabled={busy} onSelect={() => onDelete(project)}><Trash2 />{t('删除作品…', 'Delete project…')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
}

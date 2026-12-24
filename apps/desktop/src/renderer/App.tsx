import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, PanelLeftClose, PanelLeftOpen, Upload, X, LoaderCircle, RotateCcw } from 'lucide-react';
import { themeStorageKey } from '@local-score/player-ui/theme-bootstrap';
import { clearTrackPreferences } from '@local-score/player-ui/track-preferences';
import { resolveLocale } from '@local-score/player-ui/i18n';
import type { AppSettings, Project, ProjectDetail, ProviderProfile, TemplateId } from '../shared/contracts';
import { localizeDiagnostic, localizeProjectTitle } from '../shared/localization';
import { Settings, type SettingsHandle } from './Settings';
import { Home, type ProjectNameAction } from './Home';
import { ProjectNameDialog, type ProjectNameRequest } from './ProjectNameDialog';
import { ProjectSwitcher } from './ProjectSwitcher';
import { KeyboardShortcuts } from './KeyboardShortcuts';
import { historyShortcut, historyTargets, initialHistory, recordVisit, type HistoryTarget } from './project-history';
import { PROJECT_PINS_KEY, projectNameHints, readProjectPins, suggestedCopyTitle } from './home-library';
import { writeLocalPreference } from './local-preferences';
import { NewProjectDialog } from './NewProjectDialog';
import { Workspace, type WorkspaceHandle } from './Workspace';
import { writeScoreBookmarks } from './workspace/score-bookmarks';
import { errorMessage } from './state';
import { Button, Dialog, type Translate } from './ui';
import { Sidebar } from './Sidebar';
import { Titlebar } from './Titlebar';
import { UpdateSettings } from './UpdateSettings';
import { UpdateToast } from './UpdateToast';

// With the 176px library, 264px assistant and four gaps, a 996px window leaves
// about 520px for the score. Temporary overrides must never replace the saved layout.
const compactWorkspace = '(max-width: 996px)';
const compactWindow = '(max-width: 760px)';

function useProjectSidebar(assistantVisible: boolean) {
  const [preference, setPreference] = useState(() => {
    try { return localStorage.getItem('openmusic.sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const [narrow, setNarrow] = useState(() => window.matchMedia(compactWorkspace).matches);
  const [small, setSmall] = useState(() => window.matchMedia(compactWindow).matches);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(compactWorkspace);
    const windowQuery = window.matchMedia(compactWindow);
    const update = () => {
      setNarrow(query.matches);
      setSmall(windowQuery.matches);
      if (!query.matches) setExpanded(false);
    };
    query.addEventListener('change', update);
    windowQuery.addEventListener('change', update);
    return () => {
      query.removeEventListener('change', update);
      windowQuery.removeEventListener('change', update);
    };
  }, []);
  useEffect(() => {
    try { localStorage.setItem('openmusic.sidebar-collapsed', String(preference)); } catch { /* Optional layout preference. */ }
  }, [preference]);

  const compact = small || (narrow && assistantVisible);
  const collapsed = compact ? !expanded : preference;
  function setCollapsed(value: boolean) {
    if (compact) setExpanded(!value);
    else {
      setExpanded(false);
      setPreference(value);
    }
  }
  return [collapsed, setCollapsed] as const;
}

export function App() {
  const [storedProjects, setProjects] = useState<Project[]>([]);
  const [pins, setPins] = useState(readProjectPins);
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  const [settings, setSettings] = useState<AppSettings>();
  const [active, setActive] = useState<ProjectDetail>();
  const [history, setHistory] = useState(initialHistory);
  const visit = useCallback((detail?: ProjectDetail, index?: number) => {
    setActive(detail);
    setHistory(previous => recordVisit(previous, detail?.project.id ?? null, index));
  }, []);
  const [showSettings, setShowSettings] = useState<boolean | 'updates' | 'music' | 'preferences'>(false);
  const [template, setTemplate] = useState<TemplateId>();
  const [title, setTitle] = useState('');
  const [constraints, setConstraints] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [operation, setOperation] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Project>();
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [projectNotice, setProjectNotice] = useState<string | Project>('');
  const [nameRequest, setNameRequest] = useState<ProjectNameRequest>();
  const [libraryDialog, setLibraryDialog] = useState<'switcher' | 'shortcuts'>();
  const [chooseAnotherFile, setChooseAnotherFile] = useState(false);
  const retryAction = useRef<(() => void) | undefined>(undefined);
  const [retryLabel, setRetryLabel] = useState('');
  const [assistantVisible, setAssistantVisible] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useProjectSidebar(!!active && assistantVisible);
  const [startup, setStartup] = useState<'loading' | 'ready' | 'error'>('loading');
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [draftTemplate, setDraftTemplate] = useState<TemplateId>('band');
  const listSequence = useRef(0);
  const main = useRef<HTMLElement>(null);
  const librarySearch = useRef<HTMLInputElement>(null);
  const [initialPrompt, setInitialPrompt] = useState('');
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const workspace = useRef<WorkspaceHandle>(null);
  const settingsDialog = useRef<SettingsHandle>(null);
  const returnToSong = useRef<(() => void) | undefined>(undefined);
  const pending = useRef(false);
  const [startupLanguage] = useState(() => resolveLocale(undefined, navigator.languages?.join(',') ?? navigator.language));
  const language = settings?.language ?? startupLanguage;
  const t: Translate = useCallback((zh, en) => language === 'en' ? en : zh, [language]);
  const projects = useMemo(() => storedProjects.map(project => {
    const title = localizeProjectTitle(project, t);
    return title === project.title ? project : { ...project, title };
  }), [storedProjects, t]);
  const nameHints = useMemo(() => projectNameHints(projects, language), [projects, language]);
  const destinations = useMemo(() => historyTargets(history, projects), [history, projects]);
  const theme = settings?.theme === 'system' || !settings ? (systemDark ? 'dark' : 'light') : settings.theme;
  const openUpdates = useCallback(() => setShowSettings('updates'), []);
  const openSongSettings = (reopen: () => void) => {
    returnToSong.current = reopen;
    setShowSettings('music');
  };
  const closeSettings = () => {
    setShowSettings(false);
    const reopen = returnToSong.current;
    returnToSong.current = undefined;
    reopen?.();
  };
  const listTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshProjects = useCallback(() => {
    clearTimeout(listTimer.current);
    const sequence = ++listSequence.current;
    void window.openMusic.invoke('projects.list', undefined).then(list => {
      if (sequence === listSequence.current) { setProjects(list); setLibraryError(''); }
    }).catch(cause => { if (sequence === listSequence.current) setLibraryError(errorMessage(cause)); });
  }, []);
  useEffect(() => {
    if (!window.openMusic) { setStartup('error'); setError('请在 OpenMusic 桌面应用中打开工作台。本地服务连接不可用。'); return; }
    let disposed = false;
    const sequence = ++listSequence.current;
    void Promise.all([window.openMusic.invoke('projects.list', undefined), window.openMusic.invoke('providers.list', undefined), window.openMusic.invoke('settings.get', undefined)])
      .then(async ([list, configurations, preferences]) => {
        if (disposed) return;
        let example: ProjectDetail | null | undefined;
        let exampleError = '';
        if (!list.length && !preferences.projectsDirectoryError) {
          try { example = await window.openMusic.invoke('projects.welcome', undefined); }
          catch (cause) { exampleError = errorMessage(cause); }
        }
        if (disposed) return;
        if (sequence === listSequence.current) setProjects(example ? [example.project] : list);
        else if (example) {
          const project = example.project;
          setProjects(previous => [...previous.filter(item => item.id !== project.id), project]);
        }
        if (example) { setInitialPrompt(''); visit(example); }
        if (exampleError) setError(exampleError);
        setProfiles(configurations); setSettings(preferences); setStartup('ready');
      })
      .catch(cause => { if (!disposed) { setStartup('error'); setError(errorMessage(cause)); } });
    return () => { disposed = true; };
  }, [startupAttempt, visit]);
  const activeTitle = projects.find(project => project.id === active?.project.id)?.title ?? (active && localizeProjectTitle(active.project, t));
  useEffect(() => { document.title = activeTitle ? `${activeTitle} — OpenMusic` : 'OpenMusic'; }, [activeTitle]);
  useEffect(() => { if (active) main.current?.focus(); }, [active?.project.id]);
  useEffect(() => {
    if (!window.openMusic) return;
    return window.openMusic.onBeforeClose(async purpose => {
      if (pending.current || document.querySelector('[role="dialog"] [aria-busy="true"]')) throw new Error('请等待当前操作完成 / Wait for the current operation to finish');
      settingsDialog.current?.beforeClose(purpose);
      await workspace.current?.flush();
    });
  }, []);
  useEffect(() => {
    if (!window.openMusic) return;
    const unsubscribe = window.openMusic.subscribe(event => {
      if (event.type !== 'project' && event.type !== 'backend') return;
      if (event.type === 'backend' && event.payload && typeof event.payload === 'object' && 'message' in event.payload && typeof event.payload.message === 'string') {
        const { message } = event.payload;
        if ('status' in event.payload && event.payload.status === 'projects-directory-unavailable') {
          setSettings(previous => previous && { ...previous, projectsDirectoryError: message });
        } else setError(message);
      }
      clearTimeout(listTimer.current);
      listTimer.current = setTimeout(refreshProjects, 120);
    });
    return () => { unsubscribe(); clearTimeout(listTimer.current); };
  }, [refreshProjects]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const changed = () => setSystemDark(media.matches);
    media.addEventListener('change', changed); return () => media.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document.documentElement.lang = language;
    // The embedded player reads this UI preference at mount. The host settings
    // remain authoritative and resolve system appearance for all player roots.
    try { localStorage.setItem(themeStorageKey, theme); } catch { /* Optional UI cache. */ }
  }, [theme, language]);
  const perform = async (action: () => Promise<void>, label: string, canRetry = true) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setOperation(label); setChooseAnotherFile(false); setError(''); setProjectNotice(''); setRetryLabel(''); retryAction.current = undefined;
    try { await workspace.current?.flush(); await action(); }
    catch (cause) {
      setError(errorMessage(cause));
      if (canRetry) { retryAction.current = () => { void perform(action, label, canRetry); }; setRetryLabel(label); }
    } finally { pending.current = false; setBusy(false); setOperation(''); }
  };
  const pinProject = (id: string, pinned: boolean) => {
    if (pins.has(id) === pinned) return;
    const next = new Set(pins);
    if (pinned) next.add(id);
    else next.delete(id);
    setPins(next);
    const failure = t('无法保存置顶设置，本次更改仅在当前窗口生效。', 'Could not save pinned projects. Changes apply only in this window.');
    try {
      writeLocalPreference(PROJECT_PINS_KEY, JSON.stringify([...next]));
      if (projectNotice === failure) setProjectNotice('');
    } catch { setProjectNotice(failure); }
  };
  const requestName = (project: Project, action: ProjectNameAction) => {
    if (pending.current) return;
    if (action === 'duplicate' && settings?.projectsDirectoryError) { setShowSettings('preferences'); return; }
    setError(''); setProjectNotice(''); setRetryLabel(''); retryAction.current = undefined;
    setNameRequest({
      project, action, hint: nameHints.get(project.id)?.full,
      initialName: action === 'duplicate' ? suggestedCopyTitle(project, projects, language) : project.title,
    });
  };
  const saveName = (title: string) => {
    if (!nameRequest) return;
    const { project, action } = nameRequest;
    const copying = action === 'duplicate';
    void perform(async () => {
      const saved = await window.openMusic.invoke(copying ? 'projects.duplicate' : 'projects.update', { projectId: project.id, title });
      ++listSequence.current;
      setProjects(previous => [saved, ...previous.filter(item => item.id !== saved.id)]);
      setActive(previous => previous?.project.id === saved.id ? { ...previous, project: saved } : previous);
      setNameRequest(undefined);
      if (copying) setProjectNotice(saved);
    }, copying ? t('复制作品', 'Duplicate project') : t('重命名作品', 'Rename project'), false);
  };
  const requestDelete = (project: Project) => {
    if (pending.current) return;
    setDeleteTarget(project); setDeleteError(''); setError(''); setProjectNotice(''); setRetryLabel(''); retryAction.current = undefined;
  };
  const deleteProject = async () => {
    if (!deleteTarget || pending.current) return;
    const target = deleteTarget;
    pending.current = true; setBusy(true); setDeleting(true); setDeleteError('');
    try {
      await workspace.current?.flush();
      await window.openMusic.invoke('projects.delete', { projectId: target.id });
      clearTrackPreferences(target.id);
      writeScoreBookmarks(target.id, []);
      pinProject(target.id, false);
      // A library request started before deletion must not put this project back.
      listSequence.current++;
      setProjects(previous => previous.filter(project => project.id !== target.id));
      if (active?.project.id === target.id) { visit(); setInitialPrompt(''); }
      setDeleteTarget(undefined);
      setProjectNotice(t(`“${target.title}”已移到回收站。`, `“${target.title}” was moved to Trash.`));
    } catch (cause) {
      setDeleteError(errorMessage(cause));
    } finally { pending.current = false; setBusy(false); setDeleting(false); }
  };
  const flushBeforeSwitch = async () => {
    try { await workspace.current?.flush(); }
    catch (cause) {
      // Main has already activated the destination for playback. Restore the
      // previous project if a late draft save keeps its workspace on screen.
      if (active) await window.openMusic.invoke('projects.open', { projectId: active.project.id, compact: true, activate: true }).catch(() => {});
      throw cause;
    }
  };
  const open = (project: Project, historyIndex?: number) => {
    if (active?.project.id === project.id) { main.current?.focus(); return; }
    void perform(async () => {
      const opened = await window.openMusic.invoke('projects.open', { projectId: project.id, compact: true, activate: true });
      await flushBeforeSwitch();
      setInitialPrompt('');
      visit(opened, historyIndex);
    }, t(`打开“${project.title}”`, `Open “${project.title}”`));
  };
  const openExample = () => {
    if (settings?.projectsDirectoryError) { setShowSettings('preferences'); return; }
    void perform(async () => {
      const example = await window.openMusic.invoke('projects.welcome', { explicit: true });
      if (!example) return;
      await flushBeforeSwitch();
      refreshProjects(); setInitialPrompt(''); visit(example);
    }, t('打开示范曲', 'Open the example'));
  };
  const importScore = () => {
    if (settings?.projectsDirectoryError) { setShowSettings('preferences'); return; }
    let imported: ProjectDetail | null | undefined;
    void perform(async () => {
      // Parsing may finish before the former editor can save changes made while
      // the picker was open. Retry the transition, retaining the imported copy.
      if (imported === undefined) {
        try { imported = await window.openMusic.invoke('projects.import', {}); }
        catch (cause) { setChooseAnotherFile(true); throw cause; }
      } else if (imported) imported = await window.openMusic.invoke('projects.open', { projectId: imported.project.id, compact: true, activate: true });
      if (imported) { refreshProjects(); await flushBeforeSwitch(); setInitialPrompt(''); visit(imported); }
    }, t('导入曲谱', 'Import score'));
  };
  const newProject = (value?: TemplateId, brief = '') => {
    if (pending.current || !settings) return;
    if (settings.projectsDirectoryError) { setShowSettings('preferences'); return; }
    setError('');
    setTemplate(value ?? draftTemplate);
    if (value) setDraftTemplate(value);
    if (brief && brief !== constraints) { setTitle(''); setConstraints(brief); setDraftTemplate(value ?? 'band'); }
    else if (!constraints && !title && value) setDraftTemplate(value);
  };
  const goHome = (index?: number) => void perform(async () => { visit(undefined, index); main.current?.focus(); }, t('返回工作台', 'Return home'));
  const home = () => goHome();
  const navigate = (target?: HistoryTarget) => {
    if (!target || pending.current) return;
    if (target.project) open(target.project, target.index);
    else goHome(target.index);
  };
  // Native menu accelerators use the same guarded, saving workflow as buttons.
  useEffect(() => {
    if (!window.openMusic) return;
    return window.openMusic.subscribe(event => {
      if (event.type !== 'command' || pending.current || !settings || document.querySelector('[role="dialog"]')) return;
      if (event.payload === 'import-score') importScore();
      else if (event.payload === 'new-project') newProject();
    });
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey || event.altKey) || event.isComposing || event.keyCode === 229 || event.repeat || pending.current || !settings || document.querySelector('[role="dialog"]')) return;
      const direction = historyShortcut(event);
      const switchProject = event.key.toLowerCase() === 'k' && !event.shiftKey && projects.length > 0;
      const shortcuts = event.key === '/' && !event.shiftKey;
      if ((direction || switchProject || shortcuts) && document.querySelector('dialog[open], [role="menu"]:not([hidden]), [role="listbox"]:not([hidden])')) return;
      if (direction) { event.preventDefault(); navigate(destinations[direction]); return; }
      if (event.altKey || (event.ctrlKey && event.metaKey)) return;
      if (event.key.toLowerCase() === 'n' && !event.shiftKey) { event.preventDefault(); newProject(); }
      else if (event.key.toLowerCase() === 'o' && !event.shiftKey) { event.preventDefault(); importScore(); }
      else if (event.key === ',' && !event.shiftKey) { event.preventDefault(); setShowSettings(true); }
      else if (switchProject) { event.preventDefault(); setLibraryDialog('switcher'); }
      else if (shortcuts) {
        const target = event.composedPath()[0];
        if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]')) return;
        event.preventDefault();
        setLibraryDialog('shortcuts');
      }
      else if (event.key.toLowerCase() === 'f' && event.shiftKey) { event.preventDefault(); setSidebarCollapsed(false); requestAnimationFrame(() => librarySearch.current?.focus()); }
    };
    window.addEventListener('keydown', keydown); return () => window.removeEventListener('keydown', keydown);
  });
  const toggleLabel = sidebarCollapsed ? t('展开侧栏', 'Expand sidebar') : t('收起侧栏', 'Collapse sidebar');
  const destinationName = (target: HistoryTarget) => {
    if (!target.project) return t('工作台', 'Home');
    return [target.project.title, nameHints.get(target.project.id)?.full].filter(Boolean).join(' · ');
  };
  const { back, forward } = destinations;
  const mac = navigator.platform?.startsWith('Mac');
  return <><div className={`om-app ${sidebarCollapsed ? 'om-sidebar-collapsed' : ''}`}>
    <a className="om-skip-link" href="#main-content" onClick={event => { event.preventDefault(); main.current?.focus(); }}>{t('跳到内容', 'Skip to content')}</a>
    <Titlebar language={language} onHome={home}>
      <div className="om-titlebar-navigation" role="group" aria-label={t('作品导航', 'Project navigation')}>
        <Button className="om-sidebar-toggle" tone="ghost" size="icon" aria-label={toggleLabel} title={toggleLabel}
          aria-expanded={!sidebarCollapsed} aria-controls="project-navigation" onClick={() => setSidebarCollapsed(!sidebarCollapsed)}>
          {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </Button>
        <Button tone="ghost" size="icon" aria-label={t('后退', 'Back')} aria-keyshortcuts="Meta+[ Alt+ArrowLeft"
          title={back ? t(`后退至${destinationName(back)}`, `Back to ${destinationName(back)}`) + (mac ? ' (⌘[)' : ' (Alt+←)') : undefined}
          disabled={!back || busy} onClick={() => navigate(back)}><ChevronLeft size={18} /></Button>
        <Button tone="ghost" size="icon" aria-label={t('前进', 'Forward')} aria-keyshortcuts="Meta+] Alt+ArrowRight"
          title={forward ? t(`前进至${destinationName(forward)}`, `Forward to ${destinationName(forward)}`) + (mac ? ' (⌘])' : ' (Alt+→)') : undefined}
          disabled={!forward || busy} onClick={() => navigate(forward)}><ChevronRight size={18} /></Button>
      </div>
    </Titlebar>
    <Sidebar projects={projects} pins={pins} onPinProject={pinProject} hints={nameHints} activeId={active?.project.id} busy={busy} settings={settings} t={t}
      collapsed={sidebarCollapsed} search={librarySearch} onHome={home} onSwitchProject={() => setLibraryDialog('switcher')}
      onShortcuts={() => setLibraryDialog('shortcuts')} onNew={() => newProject()} onImport={importScore}
      onOpen={open} onNameProject={requestName} onDelete={requestDelete} onSettings={() => setShowSettings(true)} onUpdates={openUpdates} />
    <main id="main-content" data-navigation-key={active?.project.id ?? 'home'} ref={main} tabIndex={-1} className="om-main" aria-busy={busy || undefined} aria-label={activeTitle ?? t('工作台', 'Workspace')}>{error && !nameRequest ? <div className="om-banner om-error" role="alert"><span>{localizeDiagnostic(error, t)}</span>{startup === 'ready' ? <div className="om-shell-feedback-actions">{retryLabel ? <Button disabled={busy} onClick={() => retryAction.current?.()} title={retryLabel}>{chooseAnotherFile ? <><Upload size={14} />{t('重新选文件', 'Choose another file')}</> : <><RotateCcw size={14} />{t('重试此操作', 'Retry action')}</>}</Button> : null}<Button tone="ghost" aria-label={t('关闭错误', 'Dismiss error')} onClick={() => { setError(''); setRetryLabel(''); retryAction.current = undefined; }}><X size={15} /></Button></div> : null}</div> : null}{projectNotice ? <div className="om-banner om-project-notice" role="status"><span>{typeof projectNotice === 'string' ? projectNotice : t(`已创建“${projectNotice.title}”`, `Created “${projectNotice.title}”`)}</span>
      {typeof projectNotice !== 'string' && <Button tone="ghost" disabled={busy} onClick={() => open(projectNotice)}>{t('打开副本', 'Open copy')}</Button>}
      <Button tone="ghost" aria-label={t('关闭提示', 'Dismiss notification')} onClick={() => setProjectNotice('')}><X size={15} /></Button></div> : null}{libraryError && startup === 'ready' ? <div className="om-banner om-library-warning" role="alert"><span>{t('作品列表刷新失败，当前显示上次读取的内容。', 'Library refresh failed. Showing the last loaded projects.')} {localizeDiagnostic(libraryError, t)}</span><Button disabled={busy} onClick={refreshProjects}><RotateCcw size={14} />{t('刷新作品列表', 'Refresh library')}</Button></div> : null}{busy && !deleting ? <div className="om-banner om-operation-status" role="status"><LoaderCircle size={14} className="om-spin" /><span>{operation}…</span></div> : null}{startup !== 'ready' ? <div className="om-startup-state" role="status" aria-busy={startup === 'loading'}>{startup === 'loading' ? <><LoaderCircle size={24} className="om-spin" /><h1>{t('正在打开工作台', 'Opening your workspace')}</h1><p>{t('正在读取本地作品与偏好设置…', 'Loading local projects and preferences…')}</p></> : <><h1>{t('暂时无法打开工作台', 'Unable to open your workspace')}</h1><p>{t('本地内容尚未载入，可以重新连接。', 'Your local content has not loaded. Try connecting again.')}</p><Button onClick={() => { setError(''); setStartup('loading'); setStartupAttempt(value => value + 1); }}><RotateCcw size={15} />{t('重试连接', 'Retry connection')}</Button></>}</div> : active && settings ? <Workspace key={active.project.id} ref={workspace} initial={active} initialPrompt={initialPrompt} profiles={profiles} settings={settings} theme={theme} t={t} onImport={importScore} onSettings={() => setShowSettings(true)} onMusicSettings={openSongSettings} onProjectsChanged={refreshProjects} onChatOpenChange={setAssistantVisible} /> : <Home projects={projects} pins={pins} onPinProject={pinProject} projectHints={nameHints} profiles={profiles} settings={settings} busy={busy} t={t} onStart={newProject} onImport={importScore} onOpen={open} onWelcome={openExample} onNameProject={requestName} onDelete={requestDelete} onSettings={() => setShowSettings(true)} onDirectorySettings={() => setShowSettings('preferences')} />}</main>
    {libraryDialog === 'shortcuts' && <KeyboardShortcuts mac={mac} t={t} onClose={() => setLibraryDialog(undefined)} />}
    {libraryDialog === 'switcher' && <ProjectSwitcher projects={projects} activeId={active?.project.id} hints={nameHints} pins={pins} language={language} t={t}
      onClose={() => setLibraryDialog(undefined)} onOpen={project => { setLibraryDialog(undefined); open(project); }} />}
    {nameRequest && <ProjectNameDialog request={nameRequest} busy={busy} t={t} error={error} onSave={saveName}
      onClose={() => { setNameRequest(undefined); setError(''); }} />}
    {deleteTarget ? <Dialog closeLabel={t('关闭', 'Close')} title={t('将作品移到回收站？', 'Move this project to Trash?')} description={t(`“${deleteTarget.title}”的整个作品文件夹（包括版本历史、聊天和导出文件）将移到系统回收站。最初导入的原文件（例如下载目录中的曲谱）会保留。`, `The entire folder for “${deleteTarget.title}”, including revision history, chats and exports, will move to the system Trash. The original file you imported, such as a score in Downloads, will be kept.`)} error={localizeDiagnostic(deleteError, t)} closeDisabled={deleting} onClose={() => { if (!pending.current) setDeleteTarget(undefined); }}>
      <div className="om-delete-project" aria-busy={deleting || undefined}><code className="om-directory">{deleteTarget.directory}</code>{deleting ? <p className="om-help" role="status">{t('正在保存更改并移到回收站…', 'Saving changes and moving to Trash…')}</p> : null}<div className="om-form-actions"><Button disabled={deleting} onClick={() => { if (!pending.current) setDeleteTarget(undefined); }}>{t('取消', 'Cancel')}</Button><Button tone="danger" disabled={deleting} onClick={() => void deleteProject()}>{t('移到回收站', 'Move to Trash')}</Button></div></div>
    </Dialog> : null}
    {showSettings && settings ? <Settings ref={settingsDialog} profiles={profiles} settings={settings} onProfiles={setProfiles} onSettings={setSettings} onClose={closeSettings} t={t} initialSection={typeof showSettings === 'string' ? showSettings : 'models'} updates={<UpdateSettings t={t} />} /> : null}
    {template ? <NewProjectDialog template={template} title={title} constraints={constraints} busy={busy} error={error} t={t}
      onTemplate={value => { setTemplate(value); setDraftTemplate(value); }} onTitle={setTitle} onConstraints={setConstraints} onClose={() => { if (!pending.current) setTemplate(undefined); }}
      onCreate={() => void perform(async () => {
        if (title.trim().length > 160 || constraints.length > 16000) return;
        const created = await window.openMusic.invoke('projects.create', { title: title.trim() || t('未命名作品', 'Untitled piece'), template, constraints, compact: true });
        setTemplate(undefined); refreshProjects(); setInitialPrompt(constraints.trim()); visit(created); setTitle(''); setConstraints(''); setDraftTemplate('band');
      }, t('创建作品', 'Create project'), false)} /> : null}
  </div>
    {settings ? <UpdateToast t={t} onOpenUpdates={openUpdates} /> : null}
  </>;
}

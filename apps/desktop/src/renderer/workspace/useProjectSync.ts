import { useCallback, useEffect, useRef, useState } from 'react';
import { EVENT_PAGE_SIZE, type ProjectDetail, type WorkspaceCollection } from '../../shared/contracts';
import { errorMessage } from '../state';
import { scoreEditParents } from '../score-context';
import { WORKSPACE_PAGE_SIZE } from '../workspace-utils';
import { cacheRevisions, isRun, mergeById, mergeRevisionSummaries, recordingChanged, summaryOf } from './workspace-data';

export function useProjectSync(initial: ProjectDetail, onProjectsChanged: () => void, setError: (value: string) => void) {
  const projectId = initial.project.id;
  const [detail, setDetail] = useState<ProjectDetail & { previousEdits?: ReadonlyMap<string, string> }>(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshSequence = useRef(0);
  const invalidateRefresh = () => { refreshSequence.current++; clearTimeout(timer.current); };
  const mounted = useRef(true);
  const retryDetail = useRef(false);
  // Search can replace all accepted summaries while a candidate page is
  // still in flight. Keep local decisions independently of that filter.
  const settledCandidates = useRef(new Set<string>());
  const settleCandidate = (id: string) => { settledCandidates.current.add(id); };
  const eventSequence = useRef(initial.eventCursor ?? 0);
  const refresh = useCallback(async () => {
    clearTimeout(timer.current);
    const request = ++refreshSequence.current;
    try {
      const fresh = await window.openMusic.invoke('projects.open', { projectId, compact: true });
      if (!mounted.current || request !== refreshSequence.current) return;
      retryDetail.current = false;
      const summaries = (fresh.revisionSummaries ?? fresh.revisions.map(summaryOf))
        .filter(item => item.status !== 'candidate' || !settledCandidates.current.has(item.id));
      setDetail(previous => fresh.pages ? { ...fresh, previousEdits: previous.previousEdits,
        revisions: cacheRevisions(mergeById(previous.revisions, fresh.revisions), fresh.project.currentRevisionId),
        revisionSummaries: mergeRevisionSummaries(previous.revisionSummaries ?? previous.revisions.map(summaryOf), summaries),
        messages: mergeById(previous.messages, fresh.messages).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        runs: mergeById(previous.runs, fresh.runs),
        artifacts: mergeById(previous.artifacts, fresh.artifacts),
        pages: { ...fresh.pages, ...previous.pages },
      } : fresh);
      return fresh.eventCursor;
    } catch (cause) {
      if (mounted.current && request === refreshSequence.current) {
        retryDetail.current = true;
        throw cause;
      }
    }
  }, [projectId]);

  useEffect(() => {
    mounted.current = true;
    const report = (cause: unknown) => { if (mounted.current) setError(errorMessage(cause)); };
    const reload = () => { void refresh().catch(report); };
    const off = window.openMusic.subscribe(event => {
      // Do not advance past a gap. The next focus can still recover a missed
      // notification even after live events for another project arrive.
      if (event.seq === eventSequence.current + 1) eventSequence.current = event.seq;
      if (event.type === 'backend') { reload(); return; }
      if (event.projectId !== projectId) return;
      if (event.type === 'music') {
        if (recordingChanged(event.payload)) reload();
        return;
      }
      if (event.type === 'run' && isRun(event.payload)) {
        const run = event.payload;
        const updateRun = () => setDetail(previous => ({ ...previous, runs: mergeById(previous.runs, [run]) }));
        // The candidate is already saved. Bring it in together with the
        // completed run so the score pane never falls back to the idle prompt.
        if (run.kind === 'compose' && run.status === 'completed' && run.candidateRevisionId) {
          void refresh().catch(cause => { updateRun(); report(cause); });
          return;
        }
        updateRun();
        if (run.status === 'running' || run.status === 'created') return;
      }
      // App owns live library updates. An explicit refresh after a command
      // consumes its queued notification, avoiding another round trip.
      clearTimeout(timer.current);
      timer.current = setTimeout(reload, 120);
    });
    const reconnect = async () => {
      try {
        const after = eventSequence.current;
        const events = await window.openMusic.invoke('runs.events', { after });
        if (!mounted.current) return;
        const missed = events.filter(event => event.seq > eventSequence.current);
        // A full replay page may omit changes for this project. A fresh
        // snapshot carries the cursor at which it was read.
        const fullPage = events.length === EVENT_PAGE_SIZE;
        const resync = fullPage || missed.some(event => event.type === 'backend');
        if (resync || missed.some(event => event.type === 'project')) onProjectsChanged();
        const needsDetail = retryDetail.current || resync || missed.some(event => event.projectId === projectId);
        const cursor = needsDetail ? await refresh() : undefined;
        eventSequence.current = Math.max(eventSequence.current, fullPage ? cursor ?? 0 : 0, ...missed.map(event => event.seq));
      } catch (cause) { report(cause); }
    };
    window.addEventListener('focus', reconnect);
    return () => {
      mounted.current = false;
      invalidateRefresh();
      off();
      window.removeEventListener('focus', reconnect);
    };
  }, [projectId, onProjectsChanged, refresh, setError]);

  const [historyQuery, setHistoryQuery] = useState('');
  const [historySource, setHistorySource] = useState('all');
  const [historyVisible, setHistoryVisible] = useState(WORKSPACE_PAGE_SIZE);
  const [artifactQuery, setArtifactQuery] = useState('');
  const [artifactFormat, setArtifactFormat] = useState('all');
  const [artifactsVisible, setArtifactsVisible] = useState(WORKSPACE_PAGE_SIZE);
  const pageSequence = useRef<Partial<Record<WorkspaceCollection, number>>>({});
  const [loadingPages, setLoadingPages] = useState<WorkspaceCollection[]>([]);
  const loadPage = async (collection: WorkspaceCollection, replace = false) => {
    const sequence = (pageSequence.current[collection] ?? 0) + 1;
    pageSequence.current[collection] = sequence;
    setLoadingPages(previous => [...new Set([...previous, collection])]);
    try {
      const page = await window.openMusic.invoke('projects.page', { projectId, collection, limit: WORKSPACE_PAGE_SIZE,
        ...(!replace ? { cursor: detail.pages?.[collection]?.nextCursor } : {}),
        ...(collection === 'revisions' ? { query: historyQuery, source: historySource } : {}),
        ...(collection === 'artifacts' ? { query: artifactQuery, format: artifactFormat } : {}),
      });
      if (!mounted.current || sequence !== pageSequence.current[collection]) return;
      const candidates = page.candidates?.filter(item => !settledCandidates.current.has(item.id));
      setDetail(previous => {
        const next = { ...previous, pages: { ...previous.pages, [collection]: { nextCursor: page.nextCursor } } };
        if (collection === 'revisions' || collection === 'candidates') {
          const status = collection === 'candidates' ? 'candidate' : 'accepted';
          const old = previous.revisionSummaries ?? previous.revisions.map(summaryOf);
          if (collection === 'revisions' && replace)
            next.previousEdits = scoreEditParents(old.filter(item => item.status === 'accepted'), previous.previousEdits);
          const updates = collection === 'candidates' ? candidates : page.revisions;
          next.revisionSummaries = mergeRevisionSummaries(replace ? old.filter(item => item.status !== status) : old, updates ?? []);
        } else if (collection === 'messages') next.messages = mergeById(replace ? [] : previous.messages, page.messages ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        else if (collection === 'runs') next.runs = mergeById(replace ? [] : previous.runs, page.runs ?? []);
        else next.artifacts = mergeById(replace ? [] : previous.artifacts, page.artifacts ?? []);
        return next;
      });
    } catch (cause) { if (mounted.current && sequence === pageSequence.current[collection]) setError(errorMessage(cause)); }
    finally { if (mounted.current && sequence === pageSequence.current[collection]) setLoadingPages(previous => previous.filter(value => value !== collection)); }
  };
  const filterKey = useRef({ history: `${historyQuery}\0${historySource}`, artifacts: `${artifactQuery}\0${artifactFormat}` });
  useEffect(() => {
    const history = `${historyQuery}\0${historySource}`;
    if (!detail.pages || history === filterKey.current.history) return;
    const timer = setTimeout(() => { filterKey.current.history = history; void loadPage('revisions', true); }, 180);
    return () => clearTimeout(timer);
  }, [historyQuery, historySource]);
  useEffect(() => {
    const artifacts = `${artifactQuery}\0${artifactFormat}`;
    if (!detail.pages || artifacts === filterKey.current.artifacts) return;
    const timer = setTimeout(() => { filterKey.current.artifacts = artifacts; void loadPage('artifacts', true); }, 180);
    return () => clearTimeout(timer);
  }, [artifactQuery, artifactFormat]);

  return {
    detail, setDetail, refresh, invalidateRefresh, settleCandidate, mounted, loadPage, loadingPages,
    historyQuery, setHistoryQuery, historySource, setHistorySource, historyVisible, setHistoryVisible,
    artifactQuery, setArtifactQuery, artifactFormat, setArtifactFormat, artifactsVisible, setArtifactsVisible,
  };
}

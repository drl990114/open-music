import type { Project } from '../shared/contracts';

// null represents Home. History never holds a project detail or a draft.
interface ProjectHistory {
  entries: (string | null)[];
  index: number;
}

export interface HistoryTarget {
  index: number;
  project?: Project;
}

export const initialHistory: ProjectHistory = { entries: [null], index: 0 };

/** Commit only after the destination has opened and both save checks succeeded. */
export function recordVisit(history: ProjectHistory, id: string | null, index?: number): ProjectHistory {
  if (index !== undefined && history.entries[index] === id) return { ...history, index };
  if (history.entries[history.index] === id) return history;
  const entries = [...history.entries.slice(0, history.index + 1), id].slice(-50);
  return { entries, index: entries.length - 1 };
}

export function historyTargets(history: ProjectHistory, projects: Project[]) {
  const available = new Map(projects.map(project => [project.id, project]));
  function find(direction: -1 | 1): HistoryTarget | undefined {
    for (let index = history.index + direction; index >= 0 && index < history.entries.length; index += direction) {
      const id = history.entries[index];
      // A deletion can leave two visits to the current project next to each other.
      if (id === history.entries[history.index]) continue;
      if (id === null) return { index };
      const project = available.get(id);
      if (project) return { index, project };
    }
  }
  return { back: find(-1), forward: find(1) };
}

export function historyShortcut(event: KeyboardEvent) {
  if (event.shiftKey || event.ctrlKey || (event.metaKey && event.altKey)) return;
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]')) return;
  if ((event.metaKey && event.key === '[') || (event.altKey && event.key === 'ArrowLeft')) return 'back';
  if ((event.metaKey && event.key === ']') || (event.altKey && event.key === 'ArrowRight')) return 'forward';
}

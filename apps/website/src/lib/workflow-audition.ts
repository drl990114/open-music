import { SynchronizedLoop } from './synchronized-loop';
import { workflowExcerptSource, workflowScore, type WorkflowRevision } from './workflow-score';

export class WorkflowAudition extends SynchronizedLoop<WorkflowRevision> {
  constructor() {
    const { start, end } = workflowScore.selection;
    super(['original', 'candidate'], workflowExcerptSource, { start: 0, end: end - start }, 'candidate');
  }
}

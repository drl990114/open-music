import type { ModelRole } from '@local-score/music-generation/model';
import type { RunInput } from './contracts';

export const modelRoles = ['planner', 'composer', 'reviewer'] as const;
const scoreConversationRoles = ['composer'] as const;

export function requiredModelRoles(kind: RunInput['kind']): readonly ModelRole[] {
  return kind === 'compose' ? modelRoles : scoreConversationRoles;
}

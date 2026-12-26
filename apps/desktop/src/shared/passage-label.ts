import { MAX_CONTEXT_LABEL, type ScoreSnapshot } from './contracts.ts';

type Track = ScoreSnapshot['song']['parts'][number];

/** A locale-independent fallback for saved drafts, message history and model requests. */
export function passageLabel(parts: readonly Track[], part: Track) {
  const name = part.name.trim();
  const number = '#' + (parts.indexOf(part) + 1);
  if (!name) return number;
  const duplicate = parts.some(other => other !== part && other.name.trim() === name);
  const label = duplicate ? number + ' · ' + name : name;
  if (label.length <= MAX_CONTEXT_LABEL) return label;
  // The IPC schema counts UTF-16 units. Avoid splitting the final code point.
  return label.slice(0, MAX_CONTEXT_LABEL - 1).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

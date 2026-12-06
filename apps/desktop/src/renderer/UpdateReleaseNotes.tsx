import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useMemo } from 'react';

const allowedTags = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li',
  'strong', 'b', 'em', 'i', 'del', 'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'details', 'summary',
];

export default function UpdateReleaseNotes({ notes, emptyLabel }: { notes: string; emptyLabel: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(notes, { async: false }), {
    ALLOWED_TAGS: allowedTags,
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  }).trim(), [notes]);

  return html ? <div className="om-release-notes" dangerouslySetInnerHTML={{ __html: html }} /> : <p className="om-help">{emptyLabel}</p>;
}

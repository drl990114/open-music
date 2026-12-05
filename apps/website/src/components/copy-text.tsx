'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@openmusic/ui';

export function CopyText({ text, targetId, context, className, labels }: {
  text: string;
  targetId: string;
  context?: string;
  className: string;
  labels: { copy: string; copied: string; failed: string };
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const resetTimer = useRef<number | undefined>(undefined);
  const latest = useRef(0);

  useEffect(() => () => {
    latest.current += 1;
    window.clearTimeout(resetTimer.current);
  }, []);

  async function copy() {
    const request = ++latest.current;
    window.clearTimeout(resetTimer.current);
    try {
      await navigator.clipboard.writeText(text);
      if (request !== latest.current) return;
      setStatus('copied');
      resetTimer.current = window.setTimeout(() => setStatus('idle'), 2000);
    } catch {
      if (request !== latest.current) return;
      const element = document.getElementById(targetId);
      const selection = window.getSelection();
      if (element && selection) {
        const range = document.createRange();
        range.selectNodeContents(element);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setStatus('failed');
    }
  }

  const actionName = context ? `${labels.copy} · ${context}` : labels.copy;
  const accessibleName = status === 'copied' ? `${labels.copied} · ${actionName}` : actionName;
  return <div className={className}>
    <Button type="button" size="sm" variant="ghost" aria-label={accessibleName} onClick={copy}>
      {status === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      <span data-copy-label={labels.copy} aria-hidden="true"><span>{status === 'copied' ? labels.copied : labels.copy}</span></span>
    </Button>
    <span className={status === 'failed' ? undefined : 'sr-only'} data-copy-error={status === 'failed' ? '' : undefined} role="status">
      {status === 'failed' ? labels.failed : status === 'copied' ? labels.copied : ''}
    </span>
  </div>;
}

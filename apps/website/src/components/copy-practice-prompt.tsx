'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@openmusic/ui';

export function CopyPracticePrompt({ prompt, title, labels }: {
  prompt: string;
  title: string;
  labels: { copy: string; copied: string; failed: string };
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return <div className="practice-copy">
    <Button type="button" size="sm" variant="ghost" aria-label={`${labels.copy} · ${title}`} onClick={copy}>
      {status === 'copied' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      {status === 'copied' ? labels.copied : labels.copy}
    </Button>
    <span className={status === 'failed' ? 'practice-copy-error' : 'sr-only'} role="status">
      {status === 'failed' ? labels.failed : status === 'copied' ? labels.copied : ''}
    </span>
  </div>;
}

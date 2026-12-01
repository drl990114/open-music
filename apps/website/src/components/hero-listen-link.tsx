'use client';

import { Play } from 'lucide-react';
import { Button } from '@openmusic/ui';
import type { SiteLocale } from '../lib/locale';

export function HeroListenLink({ locale = 'zh-CN' }: { locale?: SiteLocale }) {
  return (
    <Button asChild variant="ghost" className="site-cta site-cta-listen">
      <a href="#listen" onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const playback = document.querySelector<HTMLButtonElement>('#sample-player [data-sample-toggle]');
        if (!playback) return;
        if (playback.dataset.samplePlaying === 'false') playback.click();
        if (event.detail === 0) requestAnimationFrame(() => playback.focus({ preventScroll: true }));
      }}>
        <Play size={15} fill="currentColor" aria-hidden="true" />
        {locale === 'en' ? 'Listen to the demo' : '试听示范曲'}
      </a>
    </Button>
  );
}

import type { PlayerState } from '@local-score/engine';
import type { MixSettings } from '../shared/contracts';

function localSoundfontURL(raw: string, rendererURL: string): string {
  try {
    // URL parsing canonicalizes dot segments and backslashes. Do not turn a
    // suspicious absolute address into an accepted local path while doing so.
    const decoded = decodeURIComponent(raw);
    if (raw !== raw.trim() || decoded.includes('\\')
      || [...decoded].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
      || /(?:^|\/)\.{1,2}(?:\/|[?#]|$)/.test(decoded)
      || /%(?:2e|2f|5c|00)/i.test(decoded)) return raw;
    const source = new URL(raw);
    const app = new URL(rendererURL);
    const appProtocol = app.protocol === 'http:' || app.protocol === 'https:'
      || (app.protocol === 'openmusic:' && app.hostname === 'app');
    // Custom schemes have an opaque ("null") origin, so compare components.
    if (!appProtocol || source.protocol !== app.protocol || source.hostname !== app.hostname
      || source.port !== app.port || source.username || source.password
      || !source.pathname.startsWith('/soundfont/') || !/\.sf[23]$/i.test(source.pathname)
      || source.search || source.hash) return raw;
    return source.pathname;
  } catch {
    return raw;
  }
}

/** Serialize engine-resolved app assets back to backend-local resource paths. */
export function playerExportMix(
  state: Pick<PlayerState, 'mix' | 'song' | 'soundfont' | 'trackSoundfonts'>,
  rendererURL: string,
): MixSettings {
  const local = <T extends { sf2Url: string }>(font: T): T => ({
    ...font, sf2Url: localSoundfontURL(font.sf2Url, rendererURL),
  });
  return structuredClone({
    tracks: state.mix.map((track, index) => ({ ...track, partId: state.song?.parts[index]?.partId ?? index })),
    soundfont: state.soundfont ? local(state.soundfont) : undefined,
    trackSoundfonts: state.trackSoundfonts
      ? Object.fromEntries(Object.entries(state.trackSoundfonts).map(([id, font]) => [id, local(font)]))
      : undefined,
  });
}

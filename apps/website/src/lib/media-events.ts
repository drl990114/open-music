// HTML media share the native "play" event. Web Audio excerpts publish this
// equivalent when the listener starts a loop on a score.
export const auditionStarted = 'openmusic:audition-started';

// Let the browser's own transport keep handling media keys and playback state.
export function publishRecording(audio: HTMLAudioElement, title: string, artwork: string) {
  const session = navigator.mediaSession;
  if (!session || typeof MediaMetadata !== 'function') return;
  const metadata = new MediaMetadata({ title, artist: 'OpenMusic', artwork: [{ src: artwork, type: 'image/webp' }] });
  session.metadata = metadata;
  function clear() {
    if (session.metadata === metadata) session.metadata = null;
    audio.removeEventListener('ended', clear);
    audio.removeEventListener('error', clear);
    audio.removeEventListener('emptied', clear);
  }
  audio.addEventListener('ended', clear);
  audio.addEventListener('error', clear);
  audio.addEventListener('emptied', clear);
  return clear;
}

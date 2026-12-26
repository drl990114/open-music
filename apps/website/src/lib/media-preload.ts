// An audio element may be visually hidden behind custom controls. Observe the
// actual transport so an offscreen track does not compete with the first paint.
export function preloadVisibleRecording(audio: HTMLMediaElement, transport: Element = audio, mode: 'metadata' | 'auto' = 'metadata') {
  if (typeof IntersectionObserver === 'undefined') return;
  let active = true;
  const observer = new IntersectionObserver(entries => {
    if (!active || !entries.some(entry => entry.isIntersecting)) return;
    active = false;
    if (audio.paused && audio.preload !== 'auto' && (mode === 'auto' || audio.readyState < HTMLMediaElement.HAVE_METADATA)) {
      audio.preload = mode;
    }
    observer.disconnect();
  });
  observer.observe(transport);
  return () => {
    active = false;
    observer.disconnect();
  };
}

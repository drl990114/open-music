// An audio element may be visually hidden behind custom controls. Observe the
// actual transport so an offscreen track does not compete with the first paint.
export function preloadVisibleRecording(audio: HTMLMediaElement, transport: Element = audio) {
  if (typeof IntersectionObserver === 'undefined') return;
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    if (audio.readyState < HTMLMediaElement.HAVE_METADATA) audio.preload = 'metadata';
    observer.disconnect();
  });
  observer.observe(transport);
  return () => observer.disconnect();
}

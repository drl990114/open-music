import { auditionStarted, publishRecording } from './media-events';

type Listener = (media: HTMLMediaElement | null) => void;
type Owner = { media?: HTMLMediaElement; stop(): void };

// One transport per page. A loop claims playback before decoding, so a
// subsequent recording can cancel it even while its buffers are loading.
class MediaCoordinator {
  private readonly observers = new Set<Listener>();
  private media: HTMLMediaElement | null = null;
  private owner?: Owner;
  private clearMetadata?: () => void;
  private listening = false;

  subscribe(observer: Listener) {
    this.observers.add(observer);
    this.listen();
    if (this.media && !this.media.paused) observer(this.media);
    return () => {
      this.observers.delete(observer);
      if (!this.observers.size && this.media?.isConnected && !this.media.paused) this.media.pause();
      this.detachIfIdle();
    };
  }

  beginAudition(stop: () => void) {
    return this.claim({ stop });
  }

  // HTMLMediaElement.play() queues its native event. Reserve the transport
  // during the gesture so a newer sound can also cancel a pending seek.
  beginRecording(media: HTMLMediaElement, stop: () => void) {
    return this.claim({ media, stop });
  }

  private claim(owner: Owner) {
    this.listen();
    this.activate(owner.media === this.media ? this.media : null, owner);
    return () => {
      if (this.owner !== owner) return;
      this.owner = undefined;
      this.detachIfIdle();
    };
  }

  private readonly onPlay = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLMediaElement && !target.paused)
      this.activate(target, this.owner?.media === target ? this.owner : undefined);
  };
  private readonly reset = () => this.activate(null);

  private listen() {
    if (this.listening) return;
    this.listening = true;
    // A native player can already be running before React hydrates the page.
    for (const media of document.querySelectorAll<HTMLMediaElement>('audio, video')) {
      if (!media.paused && !media.ended) { this.media = media; break; }
    }
    document.addEventListener('play', this.onPlay, true);
    document.addEventListener(auditionStarted, this.reset);
    window.addEventListener('pagehide', this.reset);
  }

  private detachIfIdle() {
    if (this.observers.size || this.owner || !this.listening) return;
    this.listening = false;
    document.removeEventListener('play', this.onPlay, true);
    document.removeEventListener(auditionStarted, this.reset);
    window.removeEventListener('pagehide', this.reset);
    this.clearMetadata?.();
    this.clearMetadata = undefined;
    this.media = null;
  }

  private activate(media: HTMLMediaElement | null, owner?: Owner) {
    const previous = this.media;
    const previousOwner = this.owner;
    this.media = media;
    this.owner = owner;
    if (previousOwner !== owner) previousOwner?.stop();
    // Let the dock restore focus before a synchronous pause can unmount it.
    for (const observer of this.observers) observer(media);
    const pending = previousOwner?.media;
    if (pending && pending !== media && pending !== owner?.media) pending.pause();
    if (previous && previous !== media && previous !== pending && !previous.paused) previous.pause();
    this.clearMetadata?.();
    this.clearMetadata = undefined;
    if (media instanceof HTMLAudioElement && media.dataset.recordingTitle && media.dataset.recordingArtwork)
      this.clearMetadata = publishRecording(media, media.dataset.recordingTitle, media.dataset.recordingArtwork);
    this.detachIfIdle();
  }
}

export const playback = new MediaCoordinator();

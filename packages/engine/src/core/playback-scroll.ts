/** Let manual browsing own the viewport until playback catches up or follow
 * restarts. Like alphaTab's BasicScrollHandler, reveal only a new staff row. */
export class PlaybackScroll {
  private expectedTop: number;
  private suspended = false;
  private quietUntil = 0;
  private following = false;
  private target?: number;

  constructor(private viewport: HTMLElement) {
    this.expectedTop = viewport.scrollTop;
    viewport.addEventListener("wheel", this.wheel, { passive: true });
    viewport.addEventListener("touchmove", this.interact, { passive: true });
    viewport.addEventListener("scroll", this.scrolled, { passive: true });
  }

  private interact = () => {
    this.suspended = true;
    // Include touch/trackpad momentum before allowing visible playback to
    // reclaim the viewport. No timer may later pull an offscreen row back.
    this.quietUntil = performance.now() + 1000;
  };

  private wheel = (event: WheelEvent) => {
    if (event.deltaY && !event.ctrlKey) this.interact();
  };

  private scrolled = () => {
    if (this.viewport.scrollTop === this.expectedTop) return;
    this.expectedTop = this.viewport.scrollTop;
    this.interact();
  };

  shouldFollow(
    enabled: boolean,
    target: number | undefined,
    visible: () => boolean,
  ) {
    if (!enabled || !this.following) {
      this.suspended = false;
      this.target = undefined;
      this.expectedTop = this.viewport.scrollTop;
    }
    this.following = enabled;
    if (!enabled || target === undefined) return false;
    // A position update can arrive before the browser dispatches scroll.
    this.scrolled();
    const changed = this.target !== target;
    this.target = target;
    if (this.suspended) {
      if (performance.now() < this.quietUntil || !visible()) return false;
      this.suspended = false;
      return false;
    }
    return changed;
  }

  scrollTo(top: number) {
    if (this.viewport.scrollTo)
      this.viewport.scrollTo({ top, behavior: "instant" });
    else this.viewport.scrollTop = top;
    // Read back the browser-clamped value so our own scroll event is ignored.
    this.expectedTop = this.viewport.scrollTop;
  }

  resetTarget() {
    this.target = undefined;
  }

  destroy() {
    this.viewport.removeEventListener("wheel", this.wheel);
    this.viewport.removeEventListener("touchmove", this.interact);
    this.viewport.removeEventListener("scroll", this.scrolled);
  }
}

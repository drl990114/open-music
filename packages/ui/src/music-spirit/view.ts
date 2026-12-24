import { renderSpirit, spiritBands } from './render';

export const defaultSpiritAngle = -10;

/** Bind a responsive, CSS-sized square canvas. No permanent animation loop. */
export function mountMusicSpirit(canvas: HTMLCanvasElement, initialAngle = defaultSpiritAngle,
  onTurn?: (degrees: number, settled: boolean) => void) {
  const context = canvas.getContext('2d');
  let angle = initialAngle;
  let headphones = true;
  let frame = 0;
  let refinement = 0;
  let preview: ImageData | undefined;
  let drag: { id: number; startX: number; angle: number } | undefined;
  let shown: { size: number; angle: number; detailed: boolean } | undefined;

  function present(target: ImageData, detailed: boolean) {
    if (canvas.width !== target.width || canvas.height !== target.height) {
      canvas.width = target.width;
      canvas.height = target.height;
    }
    context?.putImageData(target, 0, 0);
    shown = { size: target.width, angle, detailed };
  }

  function paint(settled: boolean) {
    const width = canvas.clientWidth;
    if (!width || !context) return;
    const size = Math.min(2048, Math.ceil(width * Math.max(2, window.devicePixelRatio)));
    const quick = Math.min(size, 768);
    if (shown?.angle === angle && shown.detailed && shown.size === size) return;
    if (shown?.angle !== angle || (!shown.detailed && shown.size !== quick)) {
      if (preview?.width !== quick) preview = context.createImageData(quick, quick);
      renderSpirit(preview.data, quick, angle, { detailed: false, headphones });
      present(preview, false);
    }
    if (!settled) return;

    // Leave the current pose visible while refining. A new gesture can cancel
    // the remaining strips, and a partial frame is never swapped on screen.
    const target = context.createImageData(size, size);
    const bands = spiritBands(target.data, size, angle, { headphones });
    function refine() {
      const deadline = performance.now() + 10;
      do {
        if (bands.next().done) {
          present(target, true);
          return;
        }
      } while (performance.now() < deadline);
      refinement = window.setTimeout(refine, 0);
    }
    refinement = window.setTimeout(refine, 0);
  }

  function schedule(settled: boolean) {
    window.clearTimeout(refinement);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => paint(settled));
  }

  function turn(degrees: number, settled = true) {
    if (!Number.isFinite(degrees)) return;
    angle = Math.round(degrees) % 360;
    if (angle > 180) angle -= 360;
    if (angle < -180) angle += 360;
    schedule(settled);
    onTurn?.(angle, settled);
  }

  const start = (event: PointerEvent) => {
    if (drag || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, startX: event.clientX, angle };
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== drag?.id) return;
    turn(drag.angle + (event.clientX - drag.startX) * 300 / canvas.clientWidth, false);
  };
  const end = (event: PointerEvent) => {
    if (event.pointerId !== drag?.id) return;
    drag = undefined;
    turn(angle);
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const targets: Record<string, number> = {
      ArrowRight: angle + 5, ArrowUp: angle + 5, ArrowLeft: angle - 5, ArrowDown: angle - 5,
      Home: -180, End: 180, Enter: defaultSpiritAngle,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    turn(Math.min(180, Math.max(-180, targets[event.key])));
  };
  const events = new AbortController();
  const options = { signal: events.signal };
  canvas.addEventListener('pointerdown', start, options);
  canvas.addEventListener('pointermove', move, options);
  canvas.addEventListener('pointerup', end, options);
  canvas.addEventListener('pointercancel', end, options);
  canvas.addEventListener('lostpointercapture', end, options);
  canvas.addEventListener('keydown', keyboard, options);
  const observer = new ResizeObserver(() => schedule(!drag));
  observer.observe(canvas);
  window.addEventListener('resize', () => schedule(!drag), options);
  schedule(true);
  return {
    turn,
    setHeadphones(enabled: boolean) {
      if (headphones === enabled) return;
      headphones = enabled;
      shown = undefined;
      schedule(!drag);
    },
    dispose() {
      observer.disconnect();
      events.abort();
      window.clearTimeout(refinement);
      cancelAnimationFrame(frame);
    },
  };
}

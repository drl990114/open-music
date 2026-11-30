type SheetOptions = {
  active(): HTMLDialogElement | undefined;
  cancelMotion(): void;
  dismiss(event: PointerEvent): void;
};

/** CSS owns the sheet breakpoint, including phone landscape and safe areas. */
export function isBottomSheet(panel: HTMLDialogElement) {
  return (
    panel.ownerDocument
      .defaultView!.getComputedStyle(panel)
      .getPropertyValue("--panel-sheet")
      .trim() === "1"
  );
}

/** Only the header drags; scrolling, sliders and fields keep their native gestures. */
export function createSheetGesture(
  root: HTMLElement,
  signal: AbortSignal,
  options: SheetOptions,
) {
  const view = root.ownerDocument.defaultView!;
  let settling: Animation | undefined;
  let movedPanel: HTMLDialogElement | undefined;
  let gesture:
    | {
        panel: HTMLDialogElement;
        handle: HTMLElement;
        pointerId: number;
        x: number;
        y: number;
        offset: number;
        distance: number;
        lastY: number;
        lastTime: number;
        velocity: number;
        dragging: boolean;
      }
    | undefined;
  const release = () => {
    const current = gesture;
    gesture = undefined;
    if (current?.handle.hasPointerCapture?.(current.pointerId))
      current.handle.releasePointerCapture(current.pointerId);
    current?.panel.removeAttribute("data-sheet-dragging");
  };
  const reset = () => {
    release();
    settling?.cancel();
    settling = undefined;
    movedPanel?.style.removeProperty("transform");
    movedPanel = undefined;
  };
  const returnToRest = () => {
    const panel = movedPanel;
    const transform = panel?.style.transform;
    reset();
    if (
      panel?.open &&
      transform &&
      panel.animate &&
      !view.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      movedPanel = panel;
      settling = panel.animate(
        [{ transform }, { transform: "translateY(0)" }],
        { duration: 180, easing: "cubic-bezier(.23,1,.32,1)" },
      );
    }
  };
  root.addEventListener(
    "pointerdown",
    (event) => {
      // A second contact cancels a pending drag, rather than dismissing on pinch.
      if (gesture && event.pointerId !== gesture.pointerId) {
        returnToRest();
        return;
      }
      const panel = options.active();
      const target = event.target as Element;
      const handle = target.closest<HTMLElement>(".panel-heading");
      if (
        !panel ||
        !handle ||
        !panel.contains(handle) ||
        event.isPrimary === false ||
        event.button !== 0 ||
        !["touch", "pen"].includes(event.pointerType) ||
        target.closest(
          "button, a, input, select, textarea, summary, [role=button], [contenteditable]",
        ) ||
        !isBottomSheet(panel)
      )
        return;
      const transform = view.getComputedStyle(panel).transform;
      const offset =
        transform && transform !== "none" && view.DOMMatrixReadOnly
          ? Math.max(0, new view.DOMMatrixReadOnly(transform).m42)
          : 0;
      reset();
      options.cancelMotion();
      movedPanel = panel;
      panel.style.transform = `translateY(${offset}px)`;
      gesture = {
        panel,
        handle,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        offset,
        distance: offset,
        lastY: event.clientY,
        lastTime: event.timeStamp,
        velocity: 0,
        dragging: false,
      };
      handle.setPointerCapture?.(event.pointerId);
    },
    { signal },
  );
  root.addEventListener(
    "pointermove",
    (event) => {
      const current = gesture;
      if (!current || current.pointerId !== event.pointerId) return;
      const dy = event.clientY - current.y;
      if (!current.dragging) {
        if (Math.max(Math.abs(dy), Math.abs(event.clientX - current.x)) < 8)
          return;
        if (Math.abs(event.clientX - current.x) > Math.abs(dy)) {
          returnToRest();
          return;
        }
        current.dragging = true;
        current.panel.setAttribute("data-sheet-dragging", "");
      }
      if (event.cancelable) event.preventDefault();
      const elapsed = event.timeStamp - current.lastTime;
      if (elapsed > 0)
        current.velocity = (event.clientY - current.lastY) / elapsed;
      current.lastTime = event.timeStamp;
      current.lastY = event.clientY;
      current.distance = Math.max(0, current.offset + dy);
      current.panel.style.transform = `translateY(${current.distance}px)`;
    },
    { signal, passive: false },
  );
  root.addEventListener(
    "pointerup",
    (event) => {
      const current = gesture;
      if (!current || current.pointerId !== event.pointerId) return;
      const velocity =
        event.timeStamp - current.lastTime > 100 ? 0 : current.velocity;
      const threshold = Math.min(
        120,
        Math.max(64, current.panel.getBoundingClientRect().height * 0.25),
      );
      if (
        current.dragging &&
        velocity >= 0 &&
        (current.distance >= threshold ||
          (current.distance > 24 && velocity > 0.6))
      ) {
        release();
        options.dismiss(event);
      } else returnToRest();
    },
    { signal },
  );
  for (const type of ["pointercancel", "lostpointercapture"] as const)
    root.addEventListener(
      type,
      (event) => {
        if (gesture?.pointerId === event.pointerId) returnToRest();
      },
      { signal },
    );
  // Rotation, keyboard resize and app interruption never commit a pending drag.
  view.addEventListener("resize", reset, { signal });
  view.visualViewport?.addEventListener("resize", reset, { signal });
  view.addEventListener("blur", reset, { signal });
  root.ownerDocument.addEventListener("visibilitychange", reset, { signal });
  signal.addEventListener("abort", reset, { once: true });
  return { reset };
}

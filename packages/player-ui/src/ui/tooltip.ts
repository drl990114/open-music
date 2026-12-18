import {
  type Placement,
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
} from "@floating-ui/dom";

export type TooltipOptions = {
  placement?: Placement;
  delay?: number;
  closeDelay?: number;
  skipDelayDuration?: number;
};

type TooltipController = { destroy: () => void };
const controllers = new WeakMap<HTMLElement, TooltipController>();
const openTooltips = new WeakMap<Document, () => void>();
let nextId = 0;

/** One delegated tooltip for a UI root, including controls inserted or moved later. */
export function mountTooltips(
  root: HTMLElement,
  signal?: AbortSignal,
  {
    placement = "top",
    delay = 120,
    closeDelay = 80,
    skipDelayDuration = 500,
  }: TooltipOptions = {},
): TooltipController {
  const existing = controllers.get(root);
  if (existing) return existing;
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const abort = new view.AbortController();
  const events = { signal: abort.signal };
  const tooltip = doc.createElement("div");
  tooltip.id = `score-tooltip-${++nextId}`;
  tooltip.className = "ui-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.setAttribute("popover", "manual");
  tooltip.hidden = true;

  let anchor: HTMLElement | undefined;
  let described: HTMLElement | undefined;
  let hovered: HTMLElement | undefined;
  let tooltipHovered = false;
  let focused: HTMLElement | undefined;
  let keyboardFocus = true;
  let openTimer: number | undefined;
  let closeTimer: number | undefined;
  let warmUntil = 0;
  let version = 0;
  let stopPositioning: (() => void) | undefined;
  const clearTimers = () => {
    view.clearTimeout(openTimer);
    view.clearTimeout(closeTimer);
    openTimer = closeTimer = undefined;
  };
  const close = () => {
    clearTimers();
    version++;
    if (!tooltip.hidden) warmUntil = Date.now() + skipDelayDuration;
    stopPositioning?.();
    stopPositioning = undefined;
    observer.disconnect();
    if (described) {
      const ids = (described.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((id) => id && id !== tooltip.id);
      if (ids.length) described.setAttribute("aria-describedby", ids.join(" "));
      else described.removeAttribute("aria-describedby");
    }
    if (tooltip.hidePopover && tooltip.matches(":popover-open"))
      tooltip.hidePopover();
    tooltip.hidden = true;
    tooltip.remove();
    tooltipHovered = false;
    anchor = described = undefined;
    if (openTooltips.get(doc) === close) openTooltips.delete(doc);
  };
  const available = (target: HTMLElement) =>
    root.isConnected &&
    root.contains(target) &&
    !!target.dataset.tooltip?.trim() &&
    !target.closest("[hidden], [inert]") &&
    !target.closest("dialog:not([open])") &&
    target.getAttribute("aria-expanded") !== "true";
  const find = (target: EventTarget | null) => {
    const control =
      target instanceof view.Element
        ? target.closest<HTMLElement>("[data-tooltip]")
        : null;
    return control && root.contains(control) ? control : undefined;
  };
  const contains = (parent: HTMLElement, target: EventTarget | null) =>
    target instanceof view.Node && parent.contains(target);
  const position = () => {
    const target = anchor;
    if (!target) return;
    if (!available(target)) return close();
    const current = ++version;
    void computePosition(target, tooltip, {
      strategy: "fixed",
      placement,
      middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
    })
      .then(({ x, y }) => {
        if (anchor !== target || tooltip.hidden || current !== version) return;
        tooltip.style.left = `${x}px`;
        tooltip.style.top = `${y}px`;
        tooltip.style.visibility = "visible";
      })
      .catch(() => {
        // The owning UI may unmount while asynchronous measurement is pending.
        if (anchor === target && current === version) close();
      });
  };
  const observer = new view.MutationObserver(() => {
    if (!anchor) return;
    if (
      !available(anchor) ||
      (anchor.closest("dialog") ?? root) !== tooltip.parentElement
    )
      return close();
    const text = anchor.dataset.tooltip!;
    if (tooltip.textContent !== text) {
      tooltip.textContent = text;
      position();
    }
  });
  const open = () => {
    openTimer = undefined;
    if (!anchor || !available(anchor)) return close();
    openTooltips.get(doc)?.();
    openTooltips.set(doc, close);
    const owner = anchor.closest("dialog") ?? root;
    const theme = anchor.closest<HTMLElement>("[data-theme]");
    // Keep the anchor's theme when the tooltip is attached higher in the tree.
    if (theme && !theme.contains(owner))
      tooltip.dataset.theme = theme.dataset.theme;
    else delete tooltip.dataset.theme;
    tooltip.textContent = anchor.dataset.tooltip!;
    owner.append(tooltip);
    tooltip.hidden = false;
    tooltip.style.visibility = "hidden";
    tooltip.showPopover?.();
    described =
      anchor instanceof view.HTMLLabelElement
        ? (anchor.control ?? anchor)
        : anchor;
    const ids = new Set(
      (described.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter(Boolean),
    );
    ids.add(tooltip.id);
    described.setAttribute("aria-describedby", [...ids].join(" "));
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-tooltip", "hidden", "open", "aria-expanded"],
    });
    stopPositioning = autoUpdate(anchor, tooltip, position, {
      elementResize: typeof ResizeObserver !== "undefined",
      layoutShift: typeof IntersectionObserver !== "undefined",
    });
  };
  const request = (target: HTMLElement, immediate = false) => {
    if (!available(target)) return;
    view.clearTimeout(closeTimer);
    if (anchor === target) {
      if (immediate && tooltip.hidden) {
        view.clearTimeout(openTimer);
        open();
      }
      return;
    }
    const instant = immediate || !tooltip.hidden || Date.now() < warmUntil;
    close();
    anchor = target;
    if (instant || delay === 0) open();
    else openTimer = view.setTimeout(open, delay);
  };
  const leave = () => {
    if (!anchor || focused === anchor || hovered === anchor || tooltipHovered)
      return;
    if (tooltip.hidden) close();
    else {
      view.clearTimeout(closeTimer);
      closeTimer = view.setTimeout(close, closeDelay);
    }
  };
  root.addEventListener(
    "pointerover",
    (event) => {
      if (event.pointerType === "touch" || event.buttons) return;
      const target = find(event.target);
      if (!target || contains(target, event.relatedTarget)) return;
      hovered = target;
      request(target);
    },
    events,
  );
  root.addEventListener(
    "pointerout",
    (event) => {
      const target = find(event.target);
      if (!target || contains(target, event.relatedTarget)) return;
      hovered = undefined;
      if (!contains(tooltip, event.relatedTarget)) leave();
    },
    events,
  );
  tooltip.addEventListener(
    "pointerenter",
    () => {
      tooltipHovered = true;
      view.clearTimeout(closeTimer);
    },
    events,
  );
  tooltip.addEventListener(
    "pointerleave",
    () => {
      tooltipHovered = false;
      leave();
    },
    events,
  );
  root.addEventListener(
    "focusin",
    (event) => {
      const target = find(event.target);
      if (!target || !keyboardFocus) return;
      focused = target;
      request(target, true);
    },
    events,
  );
  root.addEventListener(
    "focusout",
    (event) => {
      if (focused && !contains(focused, event.relatedTarget)) {
        focused = undefined;
        leave();
      }
    },
    events,
  );
  doc.addEventListener(
    "pointerdown",
    () => {
      keyboardFocus = false;
      focused = hovered = undefined;
      close();
    },
    { ...events, capture: true },
  );
  doc.addEventListener("click", close, { ...events, capture: true });
  doc.addEventListener(
    "keydown",
    (event) => {
      keyboardFocus = true;
      if (event.key === "Escape" && anchor && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    },
    { ...events, capture: true },
  );
  doc.addEventListener("scroll", close, { ...events, capture: true });
  view.addEventListener("blur", close, events);
  view.addEventListener("resize", close, events);
  const destroy = () => {
    if (abort.signal.aborted) return;
    close();
    abort.abort();
    signal?.removeEventListener("abort", destroy);
    controllers.delete(root);
  };
  const controller = { destroy };
  controllers.set(root, controller);
  if (signal?.aborted) destroy();
  else signal?.addEventListener("abort", destroy, { once: true });
  return controller;
}

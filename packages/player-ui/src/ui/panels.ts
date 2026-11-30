import { interactionSource, type InteractionSource } from "./interaction";
import { createSheetGesture, isBottomSheet } from "./sheet-gesture";

type PanelAction = {
  event?: Event;
  source?: InteractionSource;
  reason?: "commit" | "dismiss" | "programmatic";
};
export type PanelClose = {
  panel: HTMLDialogElement;
  trigger?: HTMLElement;
  source: InteractionSource;
  reason: NonNullable<PanelAction["reason"]>;
};
type PanelOptions = {
  onClose?: (event: PanelClose) => void;
  checkpoint?: () => () => boolean;
};

/** Native dialog owns modality. Hosts may opt into a contextual focus handoff. */
export function createPanels(
  root: HTMLElement,
  signal: AbortSignal,
  options: PanelOptions = {},
) {
  const doc = root.ownerDocument,
    view = doc.defaultView!;
  let active: HTMLDialogElement | undefined;
  let trigger: HTMLElement | undefined;
  let pendingClose: PanelClose | undefined;
  let version = 0;
  let animation: Animation | undefined;
  const restore = () => {
    const panel = active;
    const notification = pendingClose;
    sheet.reset();
    animation?.cancel();
    animation = undefined;
    if (active)
      root
        .querySelector(`[aria-controls="${active.id}"]`)
        ?.setAttribute("aria-expanded", "false");
    active = undefined;
    trigger = undefined;
    pendingClose = undefined;
    version++;
    if (panel && !signal.aborted)
      options.onClose?.(
        notification ?? {
          panel,
          source: "programmatic",
          reason: "programmatic",
        },
      );
  };
  const motionAllowed = () =>
    !view.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const close = (animate = false, action: PanelAction = {}) => {
    const target = active;
    if (!target) return;
    const current = ++version;
    const isCurrent = options.checkpoint?.() ?? (() => true);
    const from = view.getComputedStyle(target).transform;
    const bottomSheet = isBottomSheet(target);
    sheet.reset();
    animation?.cancel();
    animation = undefined;
    const finish = () => {
      if (active !== target || version !== current) return;
      if (!isCurrent() && !signal.aborted) {
        animation?.cancel();
        animation = undefined;
        return;
      }
      pendingClose = {
        panel: target,
        trigger,
        source: action.source ?? interactionSource(action.event),
        reason: action.reason ?? (action.event ? "dismiss" : "programmatic"),
      };
      target.close();
      if (active === target) restore();
    };
    if (animate && motionAllowed() && target.animate) {
      animation = target.animate(
        [
          {
            opacity: 1,
            transform: from === "none" || !from ? "translateY(0)" : from,
          },
          {
            opacity: bottomSheet ? 1 : 0,
            transform: bottomSheet ? "translateY(100%)" : "translateY(8px)",
          },
        ],
        {
          duration: bottomSheet ? 200 : 140,
          easing: "cubic-bezier(.23,1,.32,1)",
          fill: "forwards",
        },
      );
      void animation.finished.then(finish).catch(() => {});
    } else finish();
  };
  const open = (id: string, opener?: HTMLElement, animate = false) => {
    close();
    const target = root.querySelector<HTMLDialogElement>("#" + id);
    if (!target) throw new Error("Missing panel: " + id);
    active = target;
    trigger = opener;
    version++;
    opener?.setAttribute("aria-controls", id);
    opener?.setAttribute("aria-expanded", "true");
    if (id === "tracks-dialog") {
      const transport = root.querySelector<HTMLElement>(".transport");
      if (transport)
        target.style.setProperty(
          "--transport-height",
          transport.getBoundingClientRect().height + "px",
        );
    }
    target.showModal();
    if (id === "tracks-dialog") {
      const selected = target.querySelector<HTMLElement>(
        '.track-select[aria-current="true"]',
      );
      selected?.scrollIntoView?.({ block: "nearest" });
    }
    if (animate && motionAllowed() && target.animate) {
      const bottomSheet = isBottomSheet(target);
      animation = target.animate(
        [
          {
            opacity: bottomSheet ? 1 : 0,
            transform: bottomSheet ? "translateY(100%)" : "translateY(12px)",
          },
          { opacity: 1, transform: "translateY(0)" },
        ],
        {
          duration: bottomSheet ? 240 : 180,
          easing: "cubic-bezier(.23,1,.32,1)",
        },
      );
    }
  };
  const sheet = createSheetGesture(root, signal, {
    active: () => active,
    cancelMotion: () => {
      version++;
      animation?.cancel();
      animation = undefined;
    },
    dismiss: (event) => close(true, { event, reason: "dismiss" }),
  });
  root.addEventListener(
    "click",
    (event) => {
      const target = event.target as HTMLElement;
      const opener = target.closest<HTMLElement>("[data-open-panel]");
      if (opener) {
        if (active?.id === opener.dataset.openPanel)
          close(event.detail > 0, { event });
        else open(opener.dataset.openPanel!, opener, event.detail > 0);
      }
      if (target.closest("[data-close-panel]"))
        close(event.detail > 0, { event });
      if (target === active) {
        const bounds = active.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          close(event.detail > 0, { event });
      }
    },
    { signal },
  );
  for (const panel of root.querySelectorAll<HTMLDialogElement>("dialog")) {
    panel.addEventListener(
      "cancel",
      (event) => {
        event.preventDefault();
        close(false, { source: "keyboard", reason: "dismiss" });
      },
      { signal },
    );
    panel.addEventListener(
      "close",
      () => {
        if (active === panel && !panel.open) restore();
      },
      { signal },
    );
  }
  signal.addEventListener("abort", () => close(), { once: true });
  return {
    open,
    close,
    /** An async selection must not dismiss a newer panel or interrupt later input. */
    deferClose(event?: Event) {
      const target = active,
        current = version;
      const isCurrent = options.checkpoint?.() ?? (() => true);
      return () => {
        if (target && active === target && version === current && isCurrent())
          close(false, { event, reason: "commit" });
      };
    },
    get isOpen() {
      return !!active;
    },
  };
}

/** Move the original controls so IDs, listeners, native values and SDK state stay shared. */
export function dockResponsivePanels(
  root: HTMLElement,
  panels: ReturnType<typeof createPanels>,
) {
  const view = root.ownerDocument.defaultView!;
  const mobileHost = !!root.closest(".mobile-host");
  const desktopHost = root.classList.contains("om-player-root");
  const queries = new Map<number, MediaQueryList | undefined>();
  const groups = [
    ["source-controls", "source-dock", "source-slot", 768],
    ["practice-toggles", "practice-quick-dock", "practice-quick-slot", 1024],
    ["notation-controls", "notation-dock", "notation-slot", 768],
  ] as const;
  // The desktop workspace hides the transport shortcuts to fit the score pane.
  const visibleGroups = groups.filter(([contentId]) => !desktopHost || contentId !== "practice-toggles");
  const entries = visibleGroups.map(([contentId, dockId, slotId, minimum]) => {
    if (!queries.has(minimum)) {
      // A phone in landscape crosses the desktop width breakpoint without
      // gaining enough room for all source/notation controls and safe areas.
      const query =
        mobileHost && minimum === 768
          ? "(min-width: 1024px), (min-width: 768px) and (min-height: 521px)"
          : "(min-width: " + minimum + "px)";
      queries.set(minimum, view.matchMedia?.(query));
    }
    return {
      content: root.querySelector<HTMLElement>("#" + contentId)!,
      dock: root.querySelector<HTMLElement>("#" + dockId)!,
      slot: root.querySelector<HTMLElement>("#" + slotId)!,
      media: queries.get(minimum),
    };
  });
  const place = () => {
    const changes = entries
      .map((entry) => ({
        ...entry,
        destination: (entry.media?.matches ?? true) ? entry.dock : entry.slot,
      }))
      .filter((entry) => entry.content.parentElement !== entry.destination);
    if (!changes.length) return;
    panels.close();
    changes.forEach((entry) => entry.destination.append(entry.content));
  };
  place();
  for (const media of queries.values())
    media?.addEventListener("change", place);
  return () => {
    for (const media of queries.values())
      media?.removeEventListener("change", place);
  };
}

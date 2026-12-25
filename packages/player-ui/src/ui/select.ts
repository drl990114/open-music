import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
  size,
} from "@floating-ui/dom";
import { icon } from "./components";
import {
  dispatchControlChange,
  interactionSource,
  registerControlPortal,
  type InteractionSource,
} from "./interaction";

export type SelectClose = {
  select: HTMLSelectElement;
  trigger: HTMLButtonElement;
  reason: "commit" | "dismiss" | "programmatic";
  source: InteractionSource;
};
export type SelectOptions = { onClose?: (event: SelectClose) => void };

type SelectController = { sync: () => void; destroy: () => void };
const controllers = new WeakMap<HTMLSelectElement, SelectController>();
const openMenus = new WeakMap<Document, () => void>();

/** Programmatic state updates must refresh the visible control without emitting change. */
export function setSelectValue(select: HTMLSelectElement, value: string) {
  select.value = value;
  controllers.get(select)?.sync();
}

/**
 * The hidden select retains the existing form/state API. Only the combobox is
 * interactive; Floating UI positions our listbox, including inside modal dialogs.
 */
export function mountSelect(
  select: HTMLSelectElement,
  signal?: AbortSignal,
  options: SelectOptions = {},
) {
  const existing = controllers.get(select);
  if (existing) return existing;
  const doc = select.ownerDocument;
  const view = doc.defaultView!;
  const wrapper = select.closest<HTMLElement>(".ui-select-wrap")!;
  const trigger = wrapper.querySelector<HTMLButtonElement>(".ui-select")!;
  const valueNode = trigger.querySelector<HTMLElement>(".ui-select-value")!;
  const menu = doc.createElement("div");
  menu.id = select.id + "-listbox";
  menu.className = "ui-select-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("popover", "manual");
  menu.hidden = true;
  wrapper.append(menu);
  const unregisterPortal = registerControlPortal(menu, trigger);
  const abort = new view.AbortController();
  const listenOptions = { signal: abort.signal };
  const label = wrapper.closest("label");
  const previousFor = label?.htmlFor;
  if (label && !label.htmlFor) label.htmlFor = trigger.id;

  let expanded = false;
  let active = -1;
  let selected = -1;
  let items: HTMLElement[] = [];
  let stopPositioning: (() => void) | undefined;
  let positionVersion = 0;
  let revealActive = false;
  const enabled = (index: number) => {
    const option = select.options[index];
    return (
      !!option &&
      !option.disabled &&
      !option.hidden &&
      !option.closest("optgroup[disabled]")
    );
  };
  const available = () =>
    Array.from(select.options, (_, index) => index).filter(enabled);
  const revealActiveOption = () => {
    revealActive = false;
    const item = items[active];
    if (!expanded || !item || !menu.clientHeight) return;
    // scrollIntoView also scrolls the score and the enclosing bottom sheet.
    // Move only this listbox, and leave manual scrolling alone on reposition.
    const bounds = menu.getBoundingClientRect();
    const option = item.getBoundingClientRect();
    const top = bounds.top + menu.clientTop;
    const bottom = top + menu.clientHeight;
    if (option.top < top) menu.scrollTop += option.top - top;
    else if (option.bottom > bottom) menu.scrollTop += option.bottom - bottom;
  };
  const paintActive = (index: number) => {
    active = index;
    items.forEach((item, i) => {
      item.toggleAttribute("data-active", expanded && i === active);
    });
    if (expanded && items[active]) {
      trigger.setAttribute("aria-activedescendant", items[active].id);
      revealActive = true;
      if (menu.style.visibility === "visible") revealActiveOption();
    } else trigger.removeAttribute("aria-activedescendant");
  };
  const close = (
    reason: SelectClose["reason"] = "programmatic",
    event?: Event,
  ) => {
    const wasOpen = expanded;
    expanded = false;
    positionVersion++;
    stopPositioning?.();
    stopPositioning = undefined;
    if (menu.hidePopover && menu.matches(":popover-open")) menu.hidePopover();
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    paintActive(-1);
    if (openMenus.get(doc) === closeMenu) openMenus.delete(doc);
    if (wasOpen)
      options.onClose?.({
        select,
        trigger,
        reason,
        source: interactionSource(event),
      });
  };
  const closeMenu = () => close();
  const sync = () => {
    const current = select.selectedIndex;
    const text =
      select.options[current]?.label ?? select.dataset.placeholder ?? "选择…";
    if (valueNode.textContent !== text) valueNode.textContent = text;
    trigger.disabled = select.disabled || !available().length;
    const name = select.getAttribute("aria-label") ?? "";
    trigger.dataset.tooltip = name ? `${name} · ${text}` : text;
    trigger.setAttribute("aria-label", name);
    menu.setAttribute("aria-label", name);
    items.forEach((item, index) =>
      item.setAttribute("aria-selected", String(index === current)),
    );
    if (expanded && (selected !== current || !enabled(active))) {
      paintActive(enabled(current) ? current : (available()[0] ?? -1));
    }
    selected = current;
    if (trigger.disabled) close();
  };
  const rebuild = () => {
    items = Array.from(select.options, (option, index) => {
      const item = doc.createElement("div");
      item.className = "ui-select-option";
      item.id = menu.id + "-" + index;
      item.dataset.index = String(index);
      item.setAttribute("role", "option");
      item.setAttribute("aria-disabled", String(!enabled(index)));
      item.hidden = option.hidden;
      const text = doc.createElement("span");
      text.textContent = option.label;
      const check = doc.createElement("span");
      check.className = "ui-select-check";
      check.innerHTML = icon("check");
      item.append(text, check);
      return item;
    });
    menu.replaceChildren(...items);
    sync();
    if (expanded)
      paintActive(enabled(active) ? active : (available()[0] ?? -1));
  };
  const position = () => {
    const version = ++positionVersion;
    void computePosition(trigger, menu, {
      strategy: "fixed",
      placement: "bottom-start",
      middleware: [
        offset(6),
        flip({ padding: 8 }),
        shift({ padding: 8 }),
        size({
          padding: 8,
          apply({ availableHeight, availableWidth, rects }) {
            if (!expanded || version !== positionVersion) return;
            menu.style.minWidth =
              Math.min(Math.max(164, rects.reference.width), availableWidth) +
              "px";
            menu.style.maxWidth =
              Math.max(0, Math.min(440, availableWidth)) + "px";
            menu.style.maxHeight =
              `min(var(--select-menu-max-height, 320px), ${Math.max(0, availableHeight)}px)`;
          },
        }),
      ],
    }).then(({ x, y }) => {
      if (!expanded || version !== positionVersion) return;
      menu.style.left = x + "px";
      menu.style.top = y + "px";
      menu.style.visibility = "visible";
      if (revealActive) revealActiveOption();
    });
  };
  const open = () => {
    if (expanded || trigger.disabled) return;
    openMenus.get(doc)?.();
    sync();
    if (trigger.disabled) return;
    openMenus.set(doc, closeMenu);
    expanded = true;
    menu.hidden = false;
    menu.style.visibility = "hidden";
    // The top layer escapes clipped toolbars, while retaining modal ownership
    // and inherited theme tokens. Older engines fall back to a local portal.
    if (menu.showPopover) menu.showPopover();
    else {
      const themed = wrapper.closest<HTMLElement>("[data-theme]");
      if (themed && themed !== doc.documentElement)
        menu.dataset.theme = themed.dataset.theme;
      (wrapper.closest("dialog") ?? doc.body).append(menu);
    }
    trigger.setAttribute("aria-expanded", "true");
    paintActive(
      enabled(select.selectedIndex)
        ? select.selectedIndex
        : (available()[0] ?? -1),
    );
    stopPositioning = autoUpdate(trigger, menu, position, {
      elementResize: typeof ResizeObserver !== "undefined",
      layoutShift: typeof IntersectionObserver !== "undefined",
    });
  };
  const choose = (index: number, event: Event) => {
    if (!enabled(index)) return;
    const changed = select.selectedIndex !== index;
    select.selectedIndex = index;
    sync();
    close("commit", event);
    if (changed) dispatchControlChange(select, event);
  };
  const move = (amount: number) => {
    const choices = available();
    const next = Math.max(
      0,
      Math.min(choices.length - 1, choices.indexOf(active) + amount),
    );
    paintActive(choices[next] ?? -1);
  };
  trigger.addEventListener(
    "click",
    (event) => {
      event.preventDefault(); // Do not activate an enclosing label a second time.
      if (expanded) close("dismiss", event);
      else open();
    },
    listenOptions,
  );
  trigger.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
        return;
      if (event.key === "Escape" && expanded) {
        event.preventDefault();
        event.stopPropagation(); // Escape dismisses the menu before its parent dialog.
        close("dismiss", event);
        return;
      }
      if (event.key === "Tab") {
        close("dismiss", event);
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!expanded && !["ArrowDown", "ArrowUp"].includes(event.key)) return;
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        const wasOpen = expanded;
        if (!expanded) open();
        if (!expanded) return;
        if (wasOpen && ["Enter", " "].includes(event.key))
          choose(active, event);
        else if (wasOpen && event.key.startsWith("Arrow"))
          move(event.key === "ArrowDown" ? 1 : -1);
      }
    },
    listenOptions,
  );
  trigger.addEventListener("blur", () => close(), listenOptions);
  select.addEventListener("change", sync, listenOptions);
  menu.addEventListener(
    "mousedown",
    (event) => event.preventDefault(),
    listenOptions,
  );
  menu.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
      const item = (event.target as HTMLElement).closest<HTMLElement>(
        "[role=option]",
      );
      if (item) {
        choose(Number(item.dataset.index), event);
      }
    },
    listenOptions,
  );
  doc.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node;
      if (expanded && !trigger.contains(target) && !menu.contains(target))
        close();
    },
    { ...listenOptions, capture: true },
  );
  doc.addEventListener(
    "close",
    (event) => {
      if ((event.target as HTMLElement).contains(select)) close();
    },
    { ...listenOptions, capture: true },
  );
  doc.addEventListener(
    "toggle",
    (event) => {
      const target = event.target as HTMLElement;
      if (
        target.tagName === "DETAILS" &&
        !target.hasAttribute("open") &&
        target.contains(select)
      )
        close();
    },
    { ...listenOptions, capture: true },
  );

  const observer = new view.MutationObserver(rebuild);
  observer.observe(select, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "disabled",
      "hidden",
      "label",
      "selected",
      "aria-label",
      "data-placeholder",
    ],
  });
  rebuild();
  const controller = {
    sync,
    destroy() {
      close();
      unregisterPortal();
      observer.disconnect();
      abort.abort();
      menu.remove();
      if (label && !previousFor) label.removeAttribute("for");
      signal?.removeEventListener("abort", controller.destroy);
      controllers.delete(select);
    },
  };
  controllers.set(select, controller);
  signal?.addEventListener("abort", controller.destroy, { once: true });
  return controller;
}

export function mountSelects(
  root: HTMLElement,
  signal: AbortSignal,
  options: SelectOptions = {},
) {
  root
    .querySelectorAll<HTMLSelectElement>(".ui-select-native")
    .forEach((select) => mountSelect(select, signal, options));
}

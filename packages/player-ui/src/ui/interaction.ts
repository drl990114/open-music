export type InteractionSource = "pointer" | "keyboard" | "programmatic";

const sources = new WeakMap<Event, Event>();
const portals = new WeakMap<Element, HTMLElement>();

export function sourceEvent(event: Event): Event {
  return sources.get(event) ?? event;
}

export function interactionSource(event?: Event): InteractionSource {
  if (!event) return "programmatic";
  event = sourceEvent(event);
  if (event.type.startsWith("key")) return "keyboard";
  if (event.type.startsWith("pointer") || event.type.startsWith("mouse"))
    return "pointer";
  // Keyboard/assistive activation and .click() both have detail 0. Neither
  // should cause the pointer-only return to the score.
  if (event.type === "click")
    return (event as MouseEvent).detail > 0 ? "pointer" : "keyboard";
  return "programmatic";
}

export function dispatchControlChange(target: HTMLElement, origin: Event) {
  const view = target.ownerDocument.defaultView!;
  for (const type of ["input", "change"]) {
    const event = new view.Event(type, { bubbles: true });
    sources.set(event, origin);
    target.dispatchEvent(event);
  }
}

export function registerControlPortal(portal: HTMLElement, owner: HTMLElement) {
  portals.set(portal, owner);
  return () => portals.delete(portal);
}

/** Include Floating UI's body portals without treating other page UI as ours. */
export function controlOwner(target: Element): Element {
  for (
    let element: Element | null = target;
    element;
    element = element.parentElement
  ) {
    const owner = portals.get(element);
    if (owner) return owner;
  }
  return target;
}

export function eventElement(event: Event): Element | undefined {
  return event
    .composedPath()
    .find((node): node is Element => (node as Node).nodeType === 1);
}

/** Form fields own text input; switches, buttons and ranges do not. */
export function isTextInput(target: Element) {
  const input = target.closest("input");
  if (
    input &&
    ![
      "button",
      "submit",
      "reset",
      "checkbox",
      "radio",
      "range",
      "file",
      "hidden",
    ].includes(input.type)
  )
    return true;
  if (
    target.closest(
      'textarea, [role="textbox"], [role="searchbox"], [role="spinbutton"]',
    )
  )
    return true;
  const editable = target.closest("[contenteditable]");
  return !!editable && editable.getAttribute("contenteditable") !== "false";
}

export function createPlayerFocus(
  root: HTMLElement,
  score: HTMLElement,
  signal: AbortSignal,
  activeViewport?: () => HTMLElement | undefined,
) {
  const doc = root.ownerDocument;
  let revision = 0;
  let range: HTMLInputElement | undefined;
  const invalidate = () => {
    revision++;
  };
  for (const type of ["pointerdown", "focusin", "input"])
    doc.addEventListener(type, invalidate, { capture: true, signal });
  doc.addEventListener(
    "keydown",
    (event) => {
      // Transport Space does not transfer focus or cancel a requested panel close.
      if (event.key !== " " && event.code !== "Space") invalidate();
    },
    { capture: true, signal },
  );
  doc.defaultView!.addEventListener("blur", invalidate, { signal });
  const checkpoint = () => {
    const current = revision;
    return () => !signal.aborted && root.isConnected && revision === current;
  };
  const focusScore = () => {
    if (
      !signal.aborted &&
      root.isConnected &&
      !root.querySelector('dialog[open], .ui-select[aria-expanded="true"]')
    )
      (activeViewport?.() ?? score.shadowRoot?.querySelector<HTMLElement>('[data-selectable="true"]') ?? score)
        .focus({ preventScroll: true });
  };
  root.addEventListener(
    "click",
    (event) => {
      const target = eventElement(event);
      if (
        !target ||
        interactionSource(event) !== "pointer" ||
        target.closest("dialog")
      )
        return;
      const action = target.closest(
        '.transport button, .transport input[type="checkbox"], .score-tools input[type="checkbox"]',
      );
      if (
        action &&
        !action.matches(
          '[role="combobox"], [aria-haspopup], [data-open-panel], [data-close-panel]',
        )
      )
        focusScore();
      else if (target.closest(".score-wrap")) focusScore();
    },
    { signal },
  );
  root.addEventListener(
    "pointerdown",
    (event) => {
      range =
        eventElement(event)?.closest<HTMLInputElement>('input[type="range"]') ??
        undefined;
    },
    { signal },
  );
  doc.addEventListener(
    "pointerup",
    () => {
      if (range?.isConnected && !range.closest("dialog")) focusScore();
      range = undefined;
    },
    { signal },
  );
  doc.addEventListener(
    "pointercancel",
    () => {
      range = undefined;
    },
    { signal },
  );
  return { checkpoint, focusScore };
}

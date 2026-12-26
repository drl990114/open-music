import { controlOwner, eventElement, isTextInput } from "./interaction";

type PlaybackKeys = {
  canPlay: () => boolean;
  canSeek: () => boolean;
  toggle: () => void;
  seek: (delta: number) => void;
  scoreShortcut: (key: string) => boolean;
};
type Owner = { root: HTMLElement };
const available = ({ root }: Owner) => !root.closest("[hidden], [inert]");
const owners = new WeakMap<Document, Set<Owner>>();
const activeOwners = new WeakMap<Document, Owner>();
const spaceOwners = new WeakMap<Document, Owner>();
const isSpace = (event: KeyboardEvent) =>
  event.code === "Space" || event.key === " ";
const composing = (event: KeyboardEvent) =>
  event.isComposing || event.keyCode === 229;
const modified = (event: KeyboardEvent) =>
  event.ctrlKey ||
  event.metaKey ||
  event.altKey ||
  event.shiftKey ||
  event.getModifierState?.("AltGraph");
const consume = (event: KeyboardEvent) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

/** One playback dispatcher per shell; local widgets retain all other keys.
 * Filtering and exact modifier matching follow tinykeys' event-handler model.
 */
export function createPlayerKeyboard(
  root: HTMLElement,
  score: HTMLElement,
  signal: AbortSignal,
) {
  const doc = root.ownerDocument;
  const owner = { root };
  const instances = owners.get(doc) ?? new Set<Owner>();
  owners.set(doc, instances);
  instances.add(owner);
  let playback: PlaybackKeys | undefined;
  // A passage jump focuses the notation inside the score's open shadow root.
  const contains = (target: Element) =>
    root.contains(controlOwner(target)) || target.getRootNode() === score.shadowRoot;
  const belongs = (target: Element) => {
    if (!available(owner)) return false;
    if (contains(target)) return true;
    if (target !== doc.body && target !== doc.documentElement) return false;
    const focused = doc.activeElement;
    if (focused && focused !== doc.body && focused !== doc.documentElement)
      return contains(focused);
    const active = activeOwners.get(doc);
    return active && available(active)
      ? active === owner
      : [...instances].filter(available).length === 1;
  };
  const activate = (event: Event) => {
    const target = eventElement(event);
    if (target && available(owner) && contains(target))
      activeOwners.set(doc, owner);
  };
  doc.addEventListener("pointerdown", activate, { capture: true, signal });
  doc.addEventListener("focusin", activate, { capture: true, signal });
  doc.addEventListener(
    "keydown",
    (event) => {
      if (!isSpace(event)) return;
      // A held Space remains consumed even if focus/mode changes before keyup.
      let heldBy = spaceOwners.get(doc);
      // A retained player yields shortcuts while its host shows another screen.
      if (heldBy && !available(heldBy)) {
        spaceOwners.delete(doc);
        heldBy = undefined;
      }
      if (heldBy) {
        if (heldBy === owner) consume(event);
        return;
      }
      if (event.defaultPrevented || composing(event) || modified(event)) return;
      const target = eventElement(event);
      if (!target || !belongs(target) || isTextInput(target)) return;
      if (target.closest('#recording-source-trigger, #recording-viewport button, #recording-viewport input')) return;
      // Track visibility controls use native Space activation in their panel.
      // Let the checkbox/switch or button handle it without starting playback.
      if (target.closest('#tracks-dialog[open]') && target.closest('button, input[type="checkbox"], input[type="radio"], summary')) return;
      if (!playback) return;
      spaceOwners.set(doc, owner);
      consume(event);
      if (!event.repeat && playback.canPlay()) playback.toggle();
    },
    { capture: true, signal },
  );
  doc.addEventListener(
    "keyup",
    (event) => {
      if (isSpace(event) && spaceOwners.get(doc) === owner) {
        if (available(owner)) consume(event);
        spaceOwners.delete(doc);
      }
    },
    { capture: true, signal },
  );
  doc.addEventListener(
    "keydown",
    (event) => {
      if (
        event.defaultPrevented ||
        composing(event) ||
        event.altKey ||
        event.getModifierState?.("AltGraph") ||
        (event.ctrlKey && event.metaKey)
      )
        return;
      const target = eventElement(event);
      if (!target || !belongs(target) || isTextInput(target)) return;
      if (!playback) return;
      // Native checkboxes/radios only activate on Space. Browsing reserves that
      // key for transport, so Enter provides their keyboard activation instead.
      if (
        event.key === "Enter" &&
        !modified(event) &&
        target.matches('input[type="checkbox"], input[type="radio"]')
      ) {
        event.preventDefault();
        const input = target as HTMLInputElement;
        if (!event.repeat && !input.disabled) input.click();
        return;
      }
      if (
        root.querySelector('dialog[open], .ui-select[aria-expanded="true"]') ||
        target.closest(
          'input, textarea, select, button, a, summary, [role="button"], [role="combobox"]',
        )
      )
        return;
      if (event.defaultPrevented || modified(event))
        return;
      // The document sees the score host for keys originating inside its notation.
      if (event.target === score && doc.activeElement === score && event.key.length === 1) {
        if (event.repeat || doc.querySelector(
          'dialog[open], :is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]):not([hidden])',
        )) return;
        if (playback.scoreShortcut(event.key)) event.preventDefault();
        return;
      }
      if (
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.code === "ArrowLeft" ||
        event.code === "ArrowRight"
      ) {
        if (!playback.canSeek()) return;
        event.preventDefault();
        playback.seek(
          event.key === "ArrowLeft" || event.code === "ArrowLeft"
            ? -5000
            : 5000,
        );
      }
    },
    { signal },
  );
  const releaseSpace = () => {
    if (spaceOwners.get(doc) === owner) spaceOwners.delete(doc);
  };
  doc.defaultView!.addEventListener("blur", releaseSpace, { signal });
  doc.addEventListener(
    "visibilitychange",
    () => {
      if (doc.visibilityState === "hidden") releaseSpace();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      releaseSpace();
      instances.delete(owner);
      if (activeOwners.get(doc) === owner) activeOwners.delete(doc);
    },
    { once: true },
  );
  return {
    registerPlayback(keys: PlaybackKeys) {
      playback = keys;
      return () => {
        if (playback === keys) {
          playback = undefined;
          releaseSpace();
        }
      };
    },
  };
}

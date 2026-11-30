import { isMessageKey, type I18n } from "./index";
import { setSelectValue } from "../ui/select";

/**
 * Bind only the trusted, freshly rendered UI template, before inserting song data.
 * Keep the original text nodes so language changes preserve focus, forms and dialogs.
 * Dynamic fields opt out and subscribe in their owning control instead.
 */
export function bindTemplateTranslations(
  root: HTMLElement,
  i18n: I18n,
  signal: AbortSignal,
) {
  const updates: (() => void)[] = [];
  const initialUpdates: (() => void)[] = [];
  const excluded = ".ui-select-value, script, style";
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.parentElement?.closest(excluded)) continue;
    const text = node.textContent ?? "";
    const key = text.trim();
    if (!isMessageKey(key)) continue;
    const target = node;
    const bindings = node.parentElement?.closest("[data-i18n-dynamic]")
      ? initialUpdates
      : updates;
    bindings.push(() => {
      target.textContent = text.replace(key, () => i18n.t(key));
    });
  }
  for (const element of root.querySelectorAll<HTMLElement>("*")) {
    if (element.closest(excluded)) continue;
    for (const attribute of [
      "aria-label",
      "title",
      "data-tooltip",
      "placeholder",
      "data-placeholder",
    ]) {
      const key = element.getAttribute(attribute);
      const bindings = element.closest("[data-i18n-dynamic]")
        ? initialUpdates
        : updates;
      if (key && isMessageKey(key))
        bindings.push(() => {
          element.setAttribute(attribute, i18n.t(key));
        });
    }
  }
  const update = () => {
    updates.forEach((apply) => apply());
    for (const select of root.querySelectorAll<HTMLSelectElement>("select"))
      setSelectValue(select, select.value);
  };
  initialUpdates.forEach((apply) => apply());
  update();
  const off = i18n.subscribe(update);
  signal.addEventListener("abort", off, { once: true });
}

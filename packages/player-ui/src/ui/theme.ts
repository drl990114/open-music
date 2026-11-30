import type { ScoreTheme } from "@local-score/engine";
import { themeStorageKey } from "./theme-bootstrap";
export { themeStorageKey } from "./theme-bootstrap";

export type ThemePreference = "system" | ScoreTheme;
export function readThemePreference(
  storage: Pick<Storage, "getItem">,
): ThemePreference {
  try {
    const saved = storage.getItem(themeStorageKey);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
}

export function createThemeController(
  onChange: (theme: ScoreTheme) => void,
  view: Window = window,
) {
  const media = view.matchMedia("(prefers-color-scheme: dark)");
  let preference: ThemePreference = "system";
  try {
    preference = readThemePreference(view.localStorage);
  } catch {
    /* Optional. */
  }
  const resolved = (): ScoreTheme =>
    preference === "system" ? (media.matches ? "dark" : "light") : preference;
  const apply = () => {
    const theme = resolved();
    view.document.documentElement.dataset.theme = theme;
    view.document.documentElement.style.colorScheme = theme;
    onChange(theme);
  };
  const change = () => {
    if (preference === "system") apply();
  };
  media.addEventListener("change", change);
  apply();
  return {
    get preference() {
      return preference;
    },
    get theme() {
      return resolved();
    },
    set(value: ThemePreference) {
      preference = value;
      try {
        view.localStorage.setItem(themeStorageKey, value);
      } catch {
        /* Optional. */
      }
      apply();
    },
    destroy() {
      media.removeEventListener("change", change);
    },
  };
}

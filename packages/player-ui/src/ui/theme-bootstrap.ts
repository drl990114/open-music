/** Self-contained so Next can serialize it into a parser-blocking head script. */
function initializeTheme(storageKey: string) {
  let theme = "system";
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === "light" || saved === "dark") theme = saved;
  } catch {
    /* Storage is optional, including in private browsing. */
  }
  if (theme === "system")
    theme = matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export const themeStorageKey = "open-music.theme.v1";
export const themeInitializationScript =
  "(" +
  initializeTheme.toString() +
  ")(" +
  JSON.stringify(themeStorageKey) +
  ")";

// Gives the document its canvas color even before the application CSS arrives.
export const themeCanvasStyle =
  'html{background:#f5f2ed;color-scheme:light}html[data-theme="dark"]{background:#1d1c1a;color-scheme:dark}@media(prefers-color-scheme:dark){html:not([data-theme]){background:#1d1c1a;color-scheme:dark}}';

import {
  createElement,
  Music2,
  FolderOpen,
  Upload,
  Download,
  Link,
  Play,
  Pause,
  SkipBack,
  SlidersHorizontal,
  AudioLines,
  X,
  Repeat2,
  SunMoon,
  Languages,
  ChevronDown,
  Check,
  CircleAlert,
  LoaderCircle,
  Guitar,
  Drum,
  Piano,
  Volume2,
  CheckCheck,
  Headphones,
  VolumeX,
  ListMusic,
  LocateFixed,
  Metronome,
  Timer,
  Plus,
  type IconNode,
} from "lucide";
import { instrumentIcon, instrumentInfo } from "./instruments";
import { translateDiagnostic, type I18n } from "../i18n";

const icons = {
  music: Music2,
  folder: FolderOpen,
  upload: Upload,
  download: Download,
  link: Link,
  play: Play,
  pause: Pause,
  rewind: SkipBack,
  settings: SlidersHorizontal,
  tracks: AudioLines,
  close: X,
  loop: Repeat2,
  theme: SunMoon,
  language: Languages,
  chevron: ChevronDown,
  check: Check,
  alert: CircleAlert,
  loading: LoaderCircle,
  guitar: Guitar,
  drum: Drum,
  piano: Piano,
  volume: Volume2,
  done: CheckCheck,
  headphones: Headphones,
  muted: VolumeX,
  notation: ListMusic,
  follow: LocateFixed,
  metronome: Metronome,
  countIn: Timer,
  plus: Plus,
} satisfies Record<string, IconNode>;
export type IconName = keyof typeof icons;

export function icon(name: IconName, className = ""): string {
  return createElement(icons[name], {
    class: "ui-icon " + className,
    width: 20,
    height: 20,
    "stroke-width": 1.75,
    "aria-hidden": "true",
    focusable: "false",
  }).outerHTML;
}
export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
}
export function button(
  id: string,
  label: string,
  options: {
    icon?: IconName;
    tone?: "primary" | "secondary" | "ghost" | "danger";
    iconOnly?: boolean;
    title?: string;
    className?: string;
    attrs?: string;
  } = {},
): string {
  return (
    '<button type="button" id="' +
    escapeHtml(id) +
    '" class="ui-button ' +
    (options.tone ? "ui-button--" + options.tone : "ui-button--secondary") +
    (options.iconOnly ? " ui-button--icon" : "") +
    " " +
    (options.className ?? "") +
    '" aria-label="' +
    escapeHtml(label) +
    '"' +
    (options.title || options.iconOnly
      ? ' data-tooltip="' + escapeHtml(options.title ?? label) + '"'
      : "") +
    " " +
    (options.attrs ?? "") +
    ">" +
    (options.icon
      ? '<span class="button-icon" data-icon="' +
        options.icon +
        '">' +
        icon(options.icon) +
        "</span>"
      : "") +
    '<span class="button-label">' +
    escapeHtml(label) +
    "</span></button>"
  );
}
export function updateButton(
  element: HTMLElement,
  label: string,
  glyph?: IconName,
) {
  const labelNode = element.querySelector(".button-label");
  if (labelNode?.textContent !== label && labelNode)
    labelNode.textContent = label;
  element.setAttribute("aria-label", label);
  if (element.classList.contains("ui-button--icon"))
    element.dataset.tooltip = label;
  const holder = element.querySelector<HTMLElement>(".button-icon");
  if (glyph && holder && holder.dataset.icon !== glyph) {
    holder.innerHTML = icon(glyph);
    holder.dataset.icon = glyph;
  }
}
export function select(
  id: string,
  label: string,
  options: readonly (readonly [string, string])[],
  className = "",
  glyph?: IconName,
) {
  return (
    '<span class="ui-select-wrap ' +
    className +
    '"><select class="ui-select-native" data-placeholder="选择…" hidden aria-hidden="true" tabindex="-1" id="' +
    id +
    '" aria-label="' +
    escapeHtml(label) +
    '">' +
    options
      .map(
        ([value, text]) =>
          '<option value="' +
          escapeHtml(value) +
          '">' +
          escapeHtml(text) +
          "</option>",
      )
      .join("") +
    '</select><button type="button" class="ui-select' +
    (glyph ? " ui-select--icon" : "") +
    '" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="' +
    id +
    '-listbox" id="' +
    id +
    '-trigger" aria-label="' +
    escapeHtml(label) +
    '">' +
    (glyph ? '<span class="ui-select-icon">' + icon(glyph) + "</span>" : "") +
    '<span class="ui-select-value">' +
    escapeHtml(options[0]?.[1] ?? "选择…") +
    "</span>" +
    icon("chevron") +
    "</button></span>"
  );
}
export function toggle(
  id: string,
  label: string,
  checked = false,
  disabled = false,
  glyph?: IconName,
  variant: "checkbox" | "switch" = "checkbox",
) {
  return (
    '<label class="ui-toggle' +
    (variant === "switch" ? " ui-toggle--switch" : "") +
    (glyph ? ' ui-toggle--icon" data-tooltip="' + escapeHtml(label) : "") +
    '"><input type="checkbox" id="' +
    id +
    '"' +
    (variant === "switch" ? ' role="switch"' : "") +
    (checked ? " checked" : "") +
    (disabled ? " disabled" : "") +
    '><span class="toggle-mark">' +
    icon(glyph ?? "check") +
    '</span><span class="toggle-label">' +
    escapeHtml(label) +
    "</span></label>"
  );
}
export function range(
  id: string,
  label: string,
  max = 100,
  value = 0,
  step = 1,
) {
  return (
    '<input class="ui-range" type="range" id="' +
    id +
    '" aria-label="' +
    escapeHtml(label) +
    '" min="0" max="' +
    max +
    '" step="' +
    step +
    '" value="' +
    value +
    '">'
  );
}
export function paintRange(input: HTMLInputElement) {
  const min = Number(input.min) || 0,
    max = Number(input.max) || 1;
  const progress = Math.max(
    0,
    Math.min(100, ((Number(input.value) - min) / (max - min)) * 100),
  );
  input.style.setProperty("--range-progress", progress + "%");
}
export function dialog(
  id: string,
  title: string,
  description: string,
  content: string,
) {
  return (
    '<dialog id="' +
    id +
    '" class="ui-dialog" aria-labelledby="' +
    id +
    '-title" aria-describedby="' +
    id +
    '-description">' +
    '<div class="panel-heading"><div><h2 id="' +
    id +
    '-title">' +
    title +
    '</h2><p id="' +
    id +
    '-description">' +
    description +
    "</p></div>" +
    button(id + "-close", "关闭" + title, {
      icon: "close",
      iconOnly: true,
      tone: "ghost",
      attrs: "data-close-panel",
    }) +
    '</div><div class="panel-body">' +
    '<div class="ui-notice ui-notice--error panel-feedback" data-panel-feedback role="alert" hidden>' +
    icon("alert") +
    "<span></span></div>" +
    content +
    "</div></dialog>"
  );
}

export function emptyState(title: string, description: string) {
  return (
    '<div class="ui-empty"><span class="empty-mark">' +
    icon("music") +
    '</span><h3 class="empty-title">' +
    escapeHtml(title) +
    '</h3><p class="empty-description">' +
    escapeHtml(description) +
    "</p></div>"
  );
}

/** Render score titles as text. */
export function trackRow(
  part: { partId: number; name: string; instrumentId: number },
  index: number,
) {
  const row = document.createElement("section");
  row.className = "track";
  row.dataset.partId = String(part.partId);
  const instrument = instrumentInfo(part.instrumentId);
  row.innerHTML =
    '<div class="track-heading"><button class="track-select" type="button"><span class="track-selection-mark" aria-hidden="true">' +
    icon("check") +
    '</span>' +
    instrumentIcon(part.instrumentId) +
    '<span class="track-copy"><span class="track-instrument-name">' +
    instrument.label +
    '<span class="track-number">' +
    String(index + 1).padStart(2, "0") +
    '</span></span><span class="track-name"></span></span></button>' +
    '</div><div class="track-mix">' +
    '<button type="button" class="ui-button mix-button" data-mix="solo" aria-pressed="false">' +
    icon("headphones") +
    "</button>" +
    '<button type="button" class="ui-button mix-button" data-mix="muted" aria-pressed="false">' +
    icon("muted") +
    "</button>" +
    range("volume-" + part.partId, part.name + " 音量", 127, 100) +
    '<output class="track-volume" for="volume-' +
    part.partId +
    '">100</output></div>';
  const name = row.querySelector<HTMLButtonElement>(".track-select")!;
  name.querySelector(".track-name")!.textContent = part.name;
  name.setAttribute("aria-label", "切换到 " + part.name);
  name.dataset.tooltip = part.name;
  for (const [property, label] of [
    ["muted", "静音"],
    ["solo", "独奏"],
  ] as const) {
    const control = row.querySelector<HTMLButtonElement>(
      "[data-mix=" + property + "]",
    )!;
    control.setAttribute("aria-label", part.name + " " + label);
    control.dataset.tooltip = label;
  }
  paintRange(row.querySelector("input")!);
  return row;
}

/** Update UI labels in place, keeping track names, focus and mixer controls intact. */
export function translateTrackRow(
  row: HTMLElement,
  part: { name: string; instrumentId: number },
  i18n: I18n,
) {
  const { t } = i18n;
  const name = row.querySelector<HTMLButtonElement>(".track-select")!;
  name.setAttribute("aria-label", t("切换到 {{name}}", { name: part.name }));
  row.querySelector(".track-instrument-name")!.firstChild!.textContent =
    translateDiagnostic(i18n, instrumentInfo(part.instrumentId).label);
  row
    .querySelector("input")!
    .setAttribute("aria-label", t("{{name}} 音量", { name: part.name }));
  for (const property of ["muted", "solo"] as const) {
    const control = row.querySelector<HTMLButtonElement>(
      "[data-mix=" + property + "]",
    )!;
    control.setAttribute(
      "aria-label",
      t(property === "muted" ? "{{name}} 静音" : "{{name}} 独奏", {
        name: part.name,
      }),
    );
    control.dataset.tooltip = t(property === "muted" ? "静音" : "独奏");
  }
}

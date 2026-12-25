import {
  button,
  dialog,
  emptyState,
  icon,
  range,
  select,
  toggle,
} from "./components";
import { createPanels, dockResponsivePanels } from "./panels";
import { instrumentIcon } from "./instruments";
import { mountSelects, setSelectValue } from "./select";
import { mountTooltips } from "./tooltip";
import {
  createI18n,
  languageOptions,
  translateDiagnostic,
  type I18n,
  type Locale,
} from "../i18n";
import { bindTemplateTranslations } from "../i18n/dom";
import type { PlayerHost } from "../host";
import { createPlayerFocus } from "./interaction";
import { createPlayerKeyboard } from "./keyboard";
import type { SelectOptions } from "./select";

export function createShell(
  root: HTMLElement,
  options: { i18n?: I18n; host?: PlayerHost; contextSelection?: boolean } = {},
) {
  const i18n = options.i18n ?? createI18n();
  const { t } = i18n;
  const viewportTag = root.closest('main, [role="main"]') ? 'section' : 'main';
  root.innerHTML = [
    '<div class="app">',
    '<header class="topbar flex items-center justify-between">',
    '<a class="brand" href="/" aria-label="OpenMusic 首页"><span class="brand-mark">' +
      icon("music") +
      "</span><span>OpenMusic</span></a>",
    '<nav class="top-actions flex items-center gap-2" aria-label="曲谱与外观">',
    '<div id="source-dock"><div id="source-controls" class="source-controls">',
    '<label class="sample-field"><span class="panel-only field-caption">本地曲谱</span>',
    select("samples", "本地曲谱", [["", "导入的曲谱"]]),
    "</label>",
    button("import-file", "导入曲谱", {
      icon: "upload",
      tone: "ghost",
      iconOnly: true,
      className: "source-action",
      title: "导入 Guitar Pro、JSON 或 YuE2 ABC 曲谱",
    }),
    button("export", "保存曲谱", {
      icon: "download",
      tone: "ghost",
      iconOnly: true,
      className: "source-action",
      attrs: "disabled",
    }),
    button("new-score", "新建曲谱", {
      icon: "plus",
      tone: "ghost",
      iconOnly: true,
      className: "source-action",
    }),
    options.host?.openLibrary
      ? button("open-library", "我的曲谱", {
          icon: "folder",
          tone: "ghost",
          iconOnly: true,
          className: "source-action",
        })
      : "",
    '<p class="panel-only helper-text">支持 Guitar Pro、JSON 和 YuE2 ABC 文件。<span>所有练习均可离线进行。</span></p>',
    "</div></div>",
    button("open-sources", "曲谱", {
      icon: "folder",
      tone: "ghost",
      iconOnly: true,
      attrs: 'data-open-panel="source-dialog" aria-haspopup="dialog"',
    }),
    '<span class="topbar-divider"></span>',
    button("open-appearance", "外观设置", {
      icon: "theme",
      tone: "ghost",
      iconOnly: true,
      attrs: 'data-open-panel="appearance-dialog" aria-haspopup="dialog"',
    }),
    "</nav></header>",
    '<div class="workspace">',
    `<${viewportTag} class="score-pane" id="viewport" tabindex="-1" aria-label="乐谱">`,
    '<div class="score-heading">',
    '<h1 id="title">正在准备曲谱…</h1>',
    '<div class="song-detail"><span id="artist"></span><span aria-hidden="true" class="detail-dot">·</span><span id="detail"></span></div>',
    '<span id="current-track-caption" hidden>正在准备音轨…</span>',
    '<div id="notation-dock"><div id="notation-controls" class="notation-controls">',
    '<label><span class="panel-only field-caption">记谱方式</span>',
    select(
      "notation",
      "记谱方式",
      [
        ["tab", "六线谱 / 鼓谱"],
        ["std", "标准记谱"],
      ],
      "",
      "notation",
    ),
    "</label>",
    '<label><span class="panel-only field-caption">谱面缩放</span>',
    select("zoom", "谱面缩放", [
      ["0.85", "85%"],
      ["1", "100%"],
      ["1.2", "120%"],
      ["1.5", "150%"],
    ]),
    "</label>",
    toggle("follow", "跟随播放", true, false, "follow"),
    "</div></div>",
    "</div>",
    '<div id="error-notice" class="ui-notice ui-notice--error" role="alert" hidden>' +
      icon("alert") +
      '<span id="error-text"></span></div>',
    '<div id="notice" class="ui-notice ui-notice--warning" role="status"></div>',
    '<div class="score-wrap"><div id="score-placeholder">' +
      emptyState("正在铺开谱面", "稍等片刻，让音乐准备就绪。") +
      '</div><div id="score" class="score" tabindex="0" aria-label="' +
      (options.contextSelection === false ? "曲谱预览" : "曲谱，可拖选片段") +
      '"></div></div>',
    `</${viewportTag}>`,
    options.host?.mountRecordingView
      ? '<div id="recording-pane" class="recording-pane" hidden><div id="recording-error" class="ui-notice ui-notice--error" role="alert" hidden></div><div id="recording-viewport" tabindex="-1"></div></div>'
      : "",
    "</div>",
    '<footer class="transport" aria-label="播放控制">',
    '<button type="button" id="open-tracks" class="track-trigger" data-open-panel="tracks-dialog" aria-haspopup="dialog" aria-controls="tracks-dialog" aria-expanded="false" disabled aria-label="选择音轨与混音"><span id="track-trigger-icon">' +
      instrumentIcon(24) +
      '</span><span class="track-trigger-copy"><span id="track-trigger-name">选择音轨</span> <span id="track-trigger-detail">音轨与混音</span></span>' +
      icon("chevron") +
      "</button>",
    '<div class="transport-buttons">',
    button("rewind", "回到开头", {
      icon: "rewind",
      iconOnly: true,
      tone: "ghost",
    }),
    button("play", "播放", {
      icon: "play",
      tone: "primary",
      iconOnly: true,
      className: "play-button",
      attrs: 'disabled aria-keyshortcuts="Space"',
    }),
    '</div><div class="seek-block"><span class="time" id="time">0:00 / 0:00</span>',
    range("seek", "播放位置", 1, 0, 10),
    "</div>",
    '<div class="transport-settings">',
    options.host?.recording
      ? '<label id="recording-source-field" class="recording-source-field" hidden>' +
        select("recording-source", "播放来源", [["recording", "原曲"], ["score", "曲谱试听"]]) +
        "</label>"
      : "",
    '<label id="speed-field" class="speed-field">',
    select("speed", "播放速度", [
      ["25", "25%"],
      ["50", "50%"],
      ["75", "75%"],
      ["80", "80%"],
      ["85", "85%"],
      ["90", "90%"],
      ["95", "95%"],
      ["100", "100%"],
      ["125", "125%"],
      ["150", "150%"],
      ["200", "200%"],
    ]),
    "</label>",
    '<div class="transport-shortcuts">',
    button("open-loop", "循环", {
      icon: "loop",
      tone: "ghost",
      iconOnly: true,
      attrs:
        'data-open-panel="practice-dialog" aria-haspopup="dialog" disabled',
    }),
    button("track-solo", "独奏", {
      icon: "headphones",
      tone: "ghost",
      iconOnly: true,
      attrs: 'aria-pressed="false" disabled data-i18n-dynamic',
    }),
    button("track-mute", "静音", {
      icon: "muted",
      tone: "ghost",
      iconOnly: true,
      attrs: 'aria-pressed="false" disabled data-i18n-dynamic',
    }),
    '<div id="practice-quick-dock"></div>',
    "</div>",
    button("open-practice", "练习设置", {
      icon: "settings",
      tone: "ghost",
      iconOnly: true,
      attrs: 'data-open-panel="practice-dialog" aria-haspopup="dialog"',
    }),
    '</div><span id="status" hidden>准备曲谱…</span></footer>',
    '<input type="file" id="file" accept=".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.gp8,.json,.abc" hidden>',
    dialog(
      "source-dialog",
      "打开一首曲子",
      "从熟悉的旋律开始今天的练习。",
      '<div id="source-slot"></div>',
    ),
    dialog(
      "tracks-dialog",
      "音轨与混音",
      "选择音轨，调出适合练习的声音。",
      '<div id="tracks-slot"><div id="track-panel"><div class="track-menu-toolbar"><span><span id="track-count">0</span> 条音轨</span><span id="track-menu-help" class="helper-text" data-i18n-dynamic>勾选显示谱面 · 耳机独奏 · 喇叭静音</span>' +
        button("reset-mix", "清除独奏 / 静音", { tone: "ghost" }) +
        '</div>' +
        '<div class="track-view-options">' +
        toggle("full-score", "多轨", true, true, undefined, "switch") +
        '<span id="track-selection-count" role="status" aria-live="polite" data-i18n-dynamic></span>' +
        '<p id="track-selection-help" class="helper-text" data-i18n-dynamic>至少保留一条音轨；勾选只影响谱面，混音保持不变。</p></div>' +
        '<div id="tracks" role="group" aria-label="显示音轨" aria-describedby="track-selection-help"></div></div></div>',
    ),
    dialog(
      "practice-dialog",
      "练习设置",
      "找到自己的节奏，一遍一遍慢慢来。",
      '<div id="practice-slot"><div id="practice-controls" class="practice-controls"><div id="practice-quick-slot"><div id="practice-toggles" class="practice-toggles">' +
        toggle("count-in", "预备拍", false, false, "countIn") +
        toggle("metronome", "节拍器", false, false, "metronome") +
        '</div></div><div class="loop-control"><span class="loop-icon">' +
        icon("loop") +
        "</span>" +
        button("loop-a", "设 A", {
          tone: "ghost",
          title: "将当前位置设为循环起点",
          attrs: 'aria-pressed="false"',
        }) +
        '<span id="loop-times" class="loop-times">未设置循环</span>' +
        button("loop-b", "设 B", {
          tone: "ghost",
          title: "将当前位置设为循环终点",
          attrs: 'aria-pressed="false"',
        }) +
        button("loop-clear", "清除循环", {
          icon: "close",
          iconOnly: true,
          tone: "ghost",
        }) +
        '</div></div></div><div id="notation-slot"></div><section class="panel-section"><h3>声音</h3><label class="output-field"><span>输出电平</span><meter id="output-level" class="output-level" min="-60" max="0" value="-60" aria-label="输出电平"></meter></label>' +
        '<label id="current-soundfont-field" class="field"><span>当前音轨音源</span>' +
        select("mobile-soundfont", "当前音轨音源", []) +
        '</label></section><p id="practice-status" class="helper-text" role="status"></p>',
    ),
    dialog(
      "appearance-dialog",
      "外观",
      "让谱面适合此刻的光线。",
      '<label class="field"><span>显示主题</span>' +
        select("theme", "显示主题", [
          ["system", "跟随系统"],
          ["light", "浅色 · 纸与墨"],
          ["dark", "深色 · 夜间练习"],
        ]) +
        '</label><label class="field"><span>界面语言</span>' +
        select("language", "界面语言", languageOptions) +
        "</label>",
    ),
    "</div>",
  ].join("");
  const abort = new AbortController();
  const element = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const found = root.querySelector<T>("#" + id);
    if (!found) throw new Error("Missing player element: " + id);
    return found;
  };
  const listen = <K extends keyof HTMLElementEventMap>(
    id: string,
    type: K,
    callback: (event: HTMLElementEventMap[K]) => void,
  ) =>
    element(id).addEventListener(type, callback as EventListener, {
      signal: abort.signal,
    });
  const recordingPane = options.host?.mountRecordingView ? element("recording-pane") : undefined;
  const recordingError = recordingPane && element("recording-error");
  const focus = createPlayerFocus(root, element("score"), abort.signal, () =>
    recordingPane && !recordingPane.hidden ? element("recording-viewport") : undefined,
  );
  const keyboard = createPlayerKeyboard(root, abort.signal);
  const selectOptions: SelectOptions = {
    onClose: ({ source, reason }) => {
      if (source === "pointer" && reason !== "programmatic") focus.focusScore();
    },
  };
  const panels = createPanels(root, abort.signal, {
    checkpoint: focus.checkpoint,
    onClose: ({ source, trigger }) => {
      if (source === "pointer") focus.focusScore();
      else if (source === "keyboard" && trigger?.isConnected)
        trigger.focus({ preventScroll: true });
    },
  });
  element("tracks-dialog").classList.add("track-menu");
  const undock = dockResponsivePanels(root, panels);
  // These fields belong to the player, rather than the static shell template.
  for (const id of [
    "title",
    "detail",
    "current-track-caption",
    "open-tracks",
    "play",
    "status",
    "practice-status",
    "score-placeholder",
    "loop-times",
  ])
    element(id).setAttribute("data-i18n-dynamic", "");
  bindTemplateTranslations(root, i18n, abort.signal);
  setSelectValue(element<HTMLSelectElement>("language"), i18n.locale);
  listen("language", "change", () =>
    i18n.setLocale(element<HTMLSelectElement>("language").value as Locale),
  );
  let lastError: string | undefined;
  const clearError = () => {
    lastError = undefined;
    element("error-notice").hidden = true;
    element("error-text").textContent = "";
    if (recordingError) {
      recordingError.hidden = true;
      recordingError.textContent = "";
    }
    for (const feedback of root.querySelectorAll<HTMLElement>(
      "[data-panel-feedback]",
    )) {
      feedback.hidden = true;
      feedback.querySelector("span")!.textContent = "";
    }
  };
  const renderError = (error: string, reveal = false) => {
    const message = translateDiagnostic(i18n, error);
    element("status").textContent = message;
    element("practice-status").textContent = message;
    element("error-text").textContent = message;
    element("error-notice").hidden = false;
    if (recordingError) {
      recordingError.textContent = message;
      recordingError.hidden = false;
    }
    if (!element("score-placeholder").hidden) {
      element("score-placeholder").querySelector(".empty-title")!.textContent =
        t("曲谱未能载入");
      element("score-placeholder").querySelector(
        ".empty-description",
      )!.textContent = t("查看上方提示，或从曲谱入口重新导入。");
    }
    const feedback = root.querySelector<HTMLElement>("dialog[open] [data-panel-feedback]");
    if (feedback) {
      feedback.querySelector("span")!.textContent = message;
      feedback.hidden = false;
      if (reveal) feedback.scrollIntoView?.({ block: "nearest" });
    }
  };
  const fail = (error: unknown) => {
    lastError = error instanceof Error ? error.message : String(error);
    renderError(lastError, true);
  };
  const offLanguage = i18n.subscribe(() => {
    setSelectValue(element<HTMLSelectElement>("language"), i18n.locale);
    if (lastError) renderError(lastError);
  });
  setSelectValue(element<HTMLSelectElement>("zoom"), "1");
  setSelectValue(element<HTMLSelectElement>("speed"), "100");
  element<HTMLOptionElement>("samples").querySelector("option")!.disabled =
    true;
  mountSelects(root, abort.signal, selectOptions);
  mountTooltips(root, abort.signal);
  return {
    i18n,
    element,
    listen,
    fail,
    clearError,
    panels,
    focus,
    keyboard,
    selectOptions,
    signal: abort.signal,
    destroy: () => {
      offLanguage();
      undock();
      abort.abort();
    },
  };
}
export type PlayerShell = ReturnType<typeof createShell>;
export const time = (milliseconds: number) =>
  Math.floor(milliseconds / 60_000) +
  ":" +
  String(Math.floor(milliseconds / 1000) % 60).padStart(2, "0");

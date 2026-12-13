import type { PlayerState, ScorePlayer } from "@local-score/engine";
import type { TrackPreferences } from "../track-preferences";
import type { PlayerShell } from "./shell";
import { translateDiagnostic } from "../i18n";
import {
  icon,
  paintRange,
  select,
  trackRow,
  translateTrackRow,
  updateButton,
} from "./components";
import { instrumentIcon, instrumentInfo } from "./instruments";
import { mountSelect, setSelectValue } from "./select";
import {
  saveTrackSoundfontPreferences,
  soundfontsForInstrument,
  trackSoundfontId,
} from "../track-soundfonts";

export function bindTracks(shell: PlayerShell, player: ScorePlayer, preferences?: TrackPreferences) {
  const { element, listen, fail, signal, i18n } = shell;
  const { t } = i18n;
  let shownSong: PlayerState["song"];
  let shownSession: number | undefined;
  let trackEvents = new AbortController();
  let volumeFrame: number | undefined;
  const pendingVolumes = new Map<number, number>();
  const mobileSoundfont = element<HTMLSelectElement>("mobile-soundfont");
  let mobileInstrument: number | undefined;
  let shownTrack: number | undefined;
  let shownFullScore = false;
  let shownVisibleTracks = "";
  let shownCustomMix = false;
  function visibleTracks(state: PlayerState) {
    const all = state.song?.parts.map(part => part.partId) ?? [];
    if (state.scoreView !== "full") return all.filter(id => id === state.trackId);
    const selected = new Set(state.visibleTrackIds ?? all);
    return all.filter(id => selected.has(id));
  }
  const cancelVolume = () => {
    if (volumeFrame !== undefined) window.cancelAnimationFrame(volumeFrame);
    volumeFrame = undefined;
    pendingVolumes.clear();
  };
  // The SDK commits the view synchronously, before awaiting notation and audio.
  // Record only menu actions, never an automatic reveal of a passage or a new layout.
  function changeView(operation: Promise<void>) {
    preferences?.rememberView(player.getState());
    return operation;
  }
  function changeMix(state: PlayerState, mix: PlayerState["mix"]) {
    void player.configure({ mix }).catch(fail);
    preferences?.rememberMix(state, mix);
  }
  const toggleMix = (partId: number, property: "muted" | "solo") => {
    const state = player.getState();
    const index =
      state.song?.parts.findIndex((part) => part.partId === partId) ?? -1;
    if (index < 0 || !state.mix[index]) return;
    const mix = state.mix.map((track, trackIndex) =>
      trackIndex === index ? { ...track, [property]: !track[property] } : track,
    );
    changeMix(state, mix);
  };
  function flushVolumes() {
    volumeFrame = undefined;
    const state = player.getState();
    if (state.song !== shownSong) {
      pendingVolumes.clear();
      return;
    }
    const mix = state.mix.map((track, index) => {
      const part = state.song?.parts[index];
      const volume = part && pendingVolumes.get(part.partId);
      return volume === undefined ? track : { ...track, volume };
    });
    pendingVolumes.clear();
    changeMix(state, mix);
  }
  function queueVolume(
    partId: number,
    input: HTMLInputElement,
    output: HTMLOutputElement,
  ) {
    output.value = input.value;
    input.setAttribute(
      "aria-valuetext",
      t("{{value}}，最大 127", { value: input.value }),
    );
    paintRange(input);
    pendingVolumes.set(partId, Number(input.value));
    if (volumeFrame === undefined) {
      if (window.requestAnimationFrame)
        volumeFrame = window.requestAnimationFrame(flushVolumes);
      else flushVolumes();
    }
  }
  function fillSoundfonts(target: HTMLSelectElement, instrumentId: number) {
    target.dataset.placeholder = t("选择…");
    target.replaceChildren();
    for (const choice of [
      { id: "default", label: "跟随默认音源" },
      ...soundfontsForInstrument(instrumentId),
    ]) {
      const option = document.createElement("option");
      option.value = choice.id;
      option.textContent = translateDiagnostic(i18n, choice.label);
      target.append(option);
    }
  }
  async function selectSoundfont(partId: number, id: string) {
    const state = player.getState(),
      song = state.song;
    const part = song?.parts.find((part) => part.partId === partId);
    if (!song || !part) return;
    const selected = state.trackSoundfonts;
    if (id === "default") delete selected[partId];
    else {
      const choice = soundfontsForInstrument(part.instrumentId).find(
        (font) => font.id === id,
      );
      if (!choice) return;
      selected[partId] = { ...choice.soundfont };
    }
    shell.clearError();
    try {
      await player.configure({ trackSoundfonts: selected });
      const current = player.getState();
      if (
        !signal.aborted && !preferences?.preview && current.song === song &&
        trackSoundfontId(current.trackSoundfonts[partId]) === id
      )
        saveTrackSoundfontPreferences(song, current.trackSoundfonts, preferences?.projectId);
    } finally {
      refresh(player.getState());
    }
  }
  function refresh(state: PlayerState, languageChanged = false) {
    const fullScore = state.scoreView === "full";
    const visible = visibleTracks(state);
    const visibleKey = visible.join(",");
    const customMix = state.mix.some(track => track.solo || track.muted || track.volume === 0);
    const hasSong = !!state.song?.parts.length;
    const fullScoreControl = element<HTMLInputElement>("full-score");
    fullScoreControl.disabled = !hasSong;
    fullScoreControl.checked = fullScore;
    fullScoreControl.setAttribute("aria-describedby", "track-selection-help");
    element("track-selection-count").textContent = t("已选择 {{count}} 音轨", { count: visible.length });
    element("track-selection-help").textContent = t(fullScore
      ? "至少保留一条音轨；勾选只影响谱面，混音保持不变。"
      : preferences
        ? "点击音轨切换单轨谱面，切回多轨时恢复上次勾选。"
        : "点击音轨显示单轨谱面；开启多轨会选中全部音轨。");
    element("track-menu-help").textContent = t(fullScore
      ? "勾选显示谱面 · 耳机独奏 · 喇叭静音"
      : "点击切换谱面 · 耳机独奏 · 喇叭静音");
    // Note edits replace the immutable document on each keystroke. Keep the
    // track controls (and their focus/open menus) while their identity is stable.
    const sameTracks =
      state.editor !== undefined &&
      shownSession === state.editor.session &&
      shownSong?.parts.length === state.song?.parts.length &&
      shownSong?.parts.every((part, index) => {
        const next = state.song?.parts[index];
        return (
          next?.partId === part.partId &&
          next.name === part.name &&
          next.instrumentId === part.instrumentId
        );
      });
    if (shownSong !== state.song && !sameTracks) {
      trackEvents.abort();
      trackEvents = new AbortController();
      cancelVolume();
      shownSong = state.song;
      shownSession = state.editor?.session;
      element("tracks").replaceChildren();
      shownTrack = undefined;
      element("track-count").textContent = String(
        state.song?.parts.length ?? 0,
      );
      state.song?.parts.forEach((part, index) => {
        const row = trackRow(part, index);
        row.querySelector("button")!.addEventListener(
          "click",
          (event) => {
            const current = player.getState();
            if (current.scoreView === "full") {
              const selected = visibleTracks(current);
              if (selected.includes(part.partId) && selected.length <= 1) return;
              const next = selected.includes(part.partId)
                ? selected.filter(id => id !== part.partId)
                : current.song!.parts.filter(track => selected.includes(track.partId) || track.partId === part.partId).map(track => track.partId);
              void changeView(player.configure({ scoreView: "full", visibleTrackIds: next })).catch(fail);
              return;
            }
            const close = shell.panels.deferClose(event);
            void changeView(player.selectTrack(part.partId)).then(close).catch(fail);
          },
          { signal: trackEvents.signal },
        );
        for (const property of ["muted", "solo"] as const) {
          row
            .querySelector("[data-mix=" + property + "]")!
            .addEventListener("click", () => toggleMix(part.partId, property), {
              signal: trackEvents.signal,
            });
        }
        const volume = row.querySelector<HTMLInputElement>("input")!;
        const output = row.querySelector<HTMLOutputElement>("output")!;
        for (const event of ["input", "change"] as const)
          volume.addEventListener(
            event,
            () => queueVolume(part.partId, volume, output),
            { signal: trackEvents.signal },
          );
        const details = document.createElement("details");
        details.className = "track-options";
        const summary = document.createElement("summary");
        summary.textContent = t(
          soundfontsForInstrument(part.instrumentId).length
            ? "音轨详情与音源"
            : "音轨详情",
        );
        const fullName = document.createElement("p");
        fullName.className = "track-fullname";
        fullName.textContent = part.name;
        details.append(summary, fullName);
        if (soundfontsForInstrument(part.instrumentId).length) {
          const field = document.createElement("div");
          field.innerHTML = select(
            "track-soundfont-" + part.partId,
            t("{{name}} 音源", { name: part.name }),
            [],
          );
          const picker = field.querySelector<HTMLSelectElement>("select")!;
          picker.classList.add("track-soundfont");
          fillSoundfonts(picker, part.instrumentId);
          mountSelect(picker, trackEvents.signal, shell.selectOptions);
          picker.addEventListener(
            "change",
            () => {
              void selectSoundfont(part.partId, picker.value).catch(fail);
            },
            { signal: trackEvents.signal },
          );
          details.append(field);
        }
        row.append(details);
        element("tracks").append(row);
      });
    }
    shownSong = state.song;
    for (const [index, row] of [...element("tracks").children].entries()) {
      const mix = state.mix[index];
      if (!mix) continue;
      const partId = Number((row as HTMLElement).dataset.partId);
      const part = state.song!.parts[index];
      translateTrackRow(row as HTMLElement, part, i18n);
      row.querySelector("summary")!.textContent = t(
        soundfontsForInstrument(part.instrumentId).length
          ? "音轨详情与音源"
          : "音轨详情",
      );
      const selected = visible.includes(partId);
      row.classList.toggle("selected", selected);
      (row as HTMLElement).dataset.selectionMode = fullScore ? "multiple" : "single";
      const choice = row.querySelector<HTMLButtonElement>(".track-select")!;
      choice.disabled = fullScore && selected && visible.length === 1;
      if (fullScore) {
        choice.setAttribute("role", "checkbox");
        choice.setAttribute("aria-checked", String(selected));
        choice.removeAttribute("aria-current");
        choice.setAttribute("aria-label", t("显示 {{name}}", { name: part.name }));
        choice.setAttribute("aria-describedby", "track-selection-help");
      } else {
        choice.removeAttribute("role");
        choice.removeAttribute("aria-checked");
        choice.removeAttribute("aria-describedby");
        choice.setAttribute("aria-current", String(selected));
      }
      for (const property of ["muted", "solo"] as const)
        row
          .querySelector("[data-mix=" + property + "]")
          ?.setAttribute("aria-pressed", String(mix[property]));
      const volume = row.querySelector("input")!;
      if (document.activeElement !== volume && !pendingVolumes.has(partId))
        volume.value = String(mix.volume);
      row.querySelector("output")!.value = volume.value;
      volume.setAttribute(
        "aria-valuetext",
        t("{{value}}，最大 127", { value: volume.value }),
      );
      paintRange(volume);
      const picker = row.querySelector<HTMLSelectElement>(".track-soundfont");
      if (picker) {
        if (languageChanged) fillSoundfonts(picker, part.instrumentId);
        picker.setAttribute(
          "aria-label",
          t("{{name}} 音源", { name: part.name }),
        );
        setSelectValue(picker, trackSoundfontId(state.trackSoundfonts[partId]));
      }
    }
    const partIndex =
      state.song?.parts.findIndex((part) => part.partId === state.trackId) ??
      -1;
    const part = state.song?.parts[partIndex];
    for (const [id, property] of [
      ["track-solo", "solo"],
      ["track-mute", "muted"],
    ] as const) {
      const control = element<HTMLButtonElement>(id);
      control.disabled = fullScore || !part || !state.mix[partIndex];
      control.setAttribute(
        "aria-pressed",
        String(!!state.mix[partIndex]?.[property]),
      );
      const label = part && !fullScore
        ? t(property === "solo" ? "{{name}} 独奏" : "{{name}} 静音", {
            name: part.name,
          })
        : t(property === "solo" ? "独奏" : "静音");
      updateButton(control, label);
    }
    const trigger = element<HTMLButtonElement>("open-tracks");
    trigger.disabled = !hasSong;
    if (shownTrack !== state.trackId || shownFullScore !== fullScore || shownVisibleTracks !== visibleKey || shownCustomMix !== customMix || !part || languageChanged) {
      shownTrack = state.trackId;
      shownFullScore = fullScore;
      shownVisibleTracks = visibleKey;
      shownCustomMix = customMix;
      const info = instrumentInfo(part?.instrumentId ?? 24);
      element("track-trigger-icon").innerHTML = fullScore
        ? icon("tracks", "full-score-icon")
        : instrumentIcon(part?.instrumentId ?? 24);
      element("track-trigger-name").textContent = fullScore
        ? t("多轨")
        : part
        ? translateDiagnostic(i18n, info.label)
        : t("选择音轨");
      element("track-trigger-detail").textContent = fullScore
        ? t(customMix ? "已选择 {{count}} 音轨 · 自定义混音" : "已选择 {{count}} 音轨", { count: visible.length })
        : part?.name ?? t("音轨与混音");
      element("current-track-caption").textContent = fullScore
        ? t("多轨 · 已选择 {{count}} 音轨", { count: visible.length })
        : part?.name ?? t("正在准备音轨…");
      trigger.setAttribute(
        "aria-label",
        fullScore
          ? t("多轨：已选择 {{count}} 音轨，选择显示音轨与混音", { count: visible.length })
          : part
          ? t("当前音轨：{{name}}，选择音轨与混音", { name: part.name })
          : t("选择音轨与混音"),
      );
      trigger.dataset.tooltip = trigger.getAttribute("aria-label")!;
    }
    if (mobileInstrument !== part?.instrumentId || languageChanged) {
      mobileInstrument = part?.instrumentId;
      fillSoundfonts(mobileSoundfont, mobileInstrument ?? -1);
    }
    const hasSoundfont =
      !fullScore && !!part && !!soundfontsForInstrument(part.instrumentId).length;
    element("current-soundfont-field").hidden = !hasSoundfont;
    setSelectValue(
      mobileSoundfont,
      trackSoundfontId(state.trackSoundfonts[state.trackId]),
    );
    mobileSoundfont.setAttribute(
      "aria-label",
      t("{{name}} 音源", { name: part?.name ?? t("当前音轨") }),
    );
    if (hasSong) {
      element("artist").textContent = state.song?.artist?.trim() ?? "";
      element("detail").textContent = fullScore
        ? t("{{count}} 音轨 · {{bars}} 小节", { count: visible.length, bars: Math.max(0, ...state.song!.parts.map(part => part.measures.length)) })
        : t("{{count}} 小节", { count: part?.measures.length ?? 0 });
    }
  }
  listen("full-score", "change", () => {
    const { song } = player.getState();
    if (!song) return;
    const full = element<HTMLInputElement>("full-score").checked;
    const last = preferences?.view(song, full ? "full" : "track");
    const operation = last?.scoreView === "track"
      ? player.selectTrack(last.trackId)
      : player.configure(last ?? (full
          ? { scoreView: "full", visibleTrackIds: song.parts.map(part => part.partId) }
          : { scoreView: "track" }));
    void changeView(operation).catch(error => { refresh(player.getState()); fail(error); });
  });
  listen("reset-mix", "click", () => {
    const state = player.getState();
    changeMix(state, state.mix.map(track => ({ ...track, muted: false, solo: false })));
  });
  listen("track-solo", "click", () =>
    toggleMix(player.getState().trackId, "solo"),
  );
  listen("track-mute", "click", () =>
    toggleMix(player.getState().trackId, "muted"),
  );
  listen("mobile-soundfont", "change", () => {
    void selectSoundfont(
      player.getState().trackId,
      mobileSoundfont.value,
    ).catch(fail);
  });
  const abort = () => {
    trackEvents.abort();
    cancelVolume();
  };
  signal.addEventListener("abort", abort, { once: true });
  refresh(player.getState());
  const off = player.on("state", refresh);
  const offLanguage = i18n.subscribe(() => refresh(player.getState(), true));
  return () => {
    offLanguage();
    off();
    abort();
    signal.removeEventListener("abort", abort);
  };
}

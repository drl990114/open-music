import type {
  ScorePlayer,
  SongDocument,
  ScoreLoadRecovery,
} from "@local-score/engine";
import {
  loadFile,
  loadSnapshot,
  localSnapshots,
  validateSong,
} from "../input";
import { createBlankScore } from "../sample";
import { loadTrackSoundfontPreferences } from "../track-soundfonts";
import { automaticTrackDefaults } from "../soundfonts";
import type { PlayerShell } from "./shell";
import { icon } from "./components";
import { setSelectValue } from "./select";
import { translateDiagnostic } from "../i18n";
import type { PlayerHost } from "../host";
export function bindInput(
  shell: PlayerShell,
  player: ScorePlayer,
  reset: () => void,
  options: {
    initialFile?: File;
    host?: PlayerHost;
  } = {},
) {
  const { element, listen, fail, panels, clearError, i18n } = shell;
  const { t } = i18n;
  const [sample] = localSnapshots;
  const samplePicker = element<HTMLSelectElement>("samples");
  const sampleOption = document.createElement("option");
  sampleOption.value = sample.id;
  samplePicker.append(sampleOption);
  const title = element("title");
  const refreshTitle = ({ song }: ReturnType<ScorePlayer["getState"]>) => {
    const label = song?.title === sample.title && samplePicker.value === sample.id
      ? sample.titles[i18n.locale] : song?.title || t("正在准备曲谱…");
    if (title.textContent !== label) title.textContent = label;
    if (song && !options.host?.managesPersistence) {
      const pageTitle = `${label} · OpenMusic`;
      if (title.ownerDocument.title !== pageTitle) title.ownerDocument.title = pageTitle;
    }
  };
  const offTitle = player.on("state", refreshTitle);
  let sequence = 0,
    disposed = false;
  const refreshLanguage = () => {
    refreshTitle(player.getState());
    sampleOption.textContent = sample.titles[i18n.locale];
    setSelectValue(samplePicker, samplePicker.value);
    const warning = element("notice").querySelector("[data-warnings]");
    if (warning)
      warning.textContent =
        player
          .getState()
          .song?.warnings?.map((text) => translateDiagnostic(i18n, text))
          .join("\n") ?? "";
  };
  refreshLanguage();
  const offLanguage = i18n.subscribe(refreshLanguage);
  let importRequest: AbortController | undefined;
  const load = async (
    input: SongDocument | File | Promise<SongDocument>,
    recovery?: ScoreLoadRecovery,
    sampleId = "",
  ) => {
    const revision = ++sequence;
    importRequest?.abort();
    const currentImport = (importRequest = new AbortController());
    if (options.host?.beforeLoad) await options.host.beforeLoad();
    if (revision !== sequence || disposed) return;
    clearError();
    player.pause();
    element("status").textContent = t("载入曲谱…");
    element<HTMLButtonElement>("play").disabled = true;
    element("play").setAttribute("aria-busy", "true");
    element("viewport").setAttribute("aria-busy", "true");
    try {
      const song =
        input instanceof File
          ? await loadFile(input, { signal: currentImport.signal })
          : validateSong(await input);
      if (revision !== sequence || disposed) return;
      reset();
      const preferences = options.host?.trackPreferences;
      const trackView = preferences?.view(song);
      await player.load(song, trackView ? { ...recovery, trackView } : recovery);
      if (revision !== sequence || disposed) return;
      const state = player.getState();
      const mix = preferences?.mix(state);
      await player.configure({
        ...preferences?.practice(),
        ...(mix && { mix }),
        trackSoundfonts: loadTrackSoundfontPreferences(
          song,
          automaticTrackDefaults(state.soundfont),
          preferences?.projectId,
        ),
      });
      if (revision !== sequence || disposed) return;
      setSelectValue(samplePicker, sampleId);
      refreshTitle(player.getState());
      const notice = element("notice");
      notice.replaceChildren();
      if (song.warnings?.length) {
        const mark = document.createElement("span");
        mark.innerHTML = icon("alert");
        const message = document.createElement("span");
        message.dataset.warnings = "";
        message.textContent = song.warnings
          .map((text) => translateDiagnostic(i18n, text))
          .join("\n");
        notice.append(mark, message);
      }
      element("viewport").scrollTop = 0;
    } catch (error) {
      if (revision !== sequence || disposed) return;
      element<HTMLButtonElement>("play").disabled = !player.getState().song;
      throw error;
    } finally {
      if (revision === sequence && !disposed) {
        element("play").removeAttribute("aria-busy");
        element("viewport").removeAttribute("aria-busy");
      }
    }
  };
  const chooseSample = async (id: string) => {
    const revision = sequence + 1;
    await load(loadSnapshot(id), undefined, sample.id);
    if (revision !== sequence || disposed) return;
    const url = new URL(window.location.href);
    url.searchParams.set("sample", sample.id);
    window.history.replaceState(null, "", url);
  };
  listen("samples", "change", (event) => {
    const close = panels.deferClose(event);
    void chooseSample(samplePicker.value).then(close).catch(fail);
  });
  listen("import-file", "click", () => {
    if (!options.host?.pickFile) {
      element<HTMLInputElement>("file").click();
      return;
    }
    if (panels.isOpen) panels.close();
    void options.host
      .pickFile()
      .then(async (file) => {
        if (file && !disposed) await load(file);
      })
      .catch(fail);
  });
  if (options.host?.openLibrary)
    listen("open-library", "click", () => {
      if (panels.isOpen) panels.close();
      void options.host!.openLibrary!().catch(fail);
    });
  const newScore = async () => {
    const isCurrent = shell.focus.checkpoint();
    const revision = sequence + 1;
    await load(createBlankScore());
    if (revision !== sequence || disposed) return;
    const returnFocus = isCurrent();
    if (returnFocus && panels.isOpen) panels.close();
    const afterClose = shell.focus.checkpoint();
    await player.configure({ notation: "tab" });
    if (revision !== sequence || disposed) return;
    const url = new URL(window.location.href);
    url.searchParams.set("sample", "blank");
    window.history.replaceState(null, "", url);
    if (returnFocus && afterClose()) shell.focus.focusScore();
  };
  listen("new-score", "click", () => {
    void newScore().catch(fail);
  });
  listen("file", "change", (event) => {
    const close = panels.deferClose(event);
    const file = element<HTMLInputElement>("file").files?.[0];
    if (file) void load(file).then(close).catch(fail);
    element<HTMLInputElement>("file").value = "";
  });
  listen("export", "click", () => {
    const song = player.getState().song;
    if (!song) return;
    if (options.host?.exportSong) {
      if (panels.isOpen) panels.close();
      void options.host.exportSong(song as SongDocument).catch(fail);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(song)], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${song.title.replace(/[^\p{L}\p{N}_ -]/gu, "") || "score"}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return {
    load,
    loadSample: chooseSample,
    newScore,
    start: () => {
      if (options.host?.initialSong) return load(options.host.initialSong);
      if (options.initialFile) return load(options.initialFile);
      if (options.host?.deferInitialLoad) return Promise.resolve();
      const requested = new URL(window.location.href).searchParams.get(
        "sample",
      );
      if (requested === "blank") return newScore();
      return chooseSample(sample.id);
    },
    destroy: () => {
      importRequest?.abort();
      offTitle();
      offLanguage();
      disposed = true;
      sequence++;
    },
  };
}

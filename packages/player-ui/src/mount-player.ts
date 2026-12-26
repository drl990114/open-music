import {
  createScorePlayer,
  type PlayerAssets,
  type ScorePlayer,
  type ScoreTheme,
  type ScorePlayerConfiguration,
} from "@local-score/engine";
import { defaultSoundfont } from "./soundfonts";
import { bindInput } from "./ui/input-controls";
import { bindPlayback } from "./ui/playback-controls";
import { createShell } from "./ui/shell";
import { bindTracks } from "./ui/tracks";
import { createThemeController, type ThemePreference } from "./ui/theme";
import { setSelectValue } from "./ui/select";
import type { PlayerHost } from "./host";
export type { PlayerHost, PlayerHostControls, PlayerRecordingPlayback } from "./host";
import {
  bindDocumentLocale,
  createI18n,
  readBrowserLocale,
  type I18n,
} from "./i18n";

export interface MountPlayerOptions {
  /** Enable selecting score fragments as context; previews can disable it. */
  contextSelection?: boolean;
  /** Select one complete engine for this mount. Failures never switch engines. */
  createPlayer?: (
    configuration: ScorePlayerConfiguration,
  ) => ScorePlayer | Promise<ScorePlayer>;
  assets: PlayerAssets;
  initialFile?: File;
  i18n?: I18n;
  host?: PlayerHost;
}

/** Framework adapter. Cleanup works even while the asynchronous SDK is starting. */
export function mountPlayer(root: HTMLElement, options: MountPlayerOptions) {
  const i18n = options.i18n ?? createI18n(readBrowserLocale(window));
  const offLanguage = options.i18n
    ? undefined
    : bindDocumentLocale(i18n, document);
  const shell = createShell(root, { ...options, i18n });
  options.host?.mountRecordingView?.(shell.element("recording-viewport"));
  let sdk: ScorePlayer | undefined;
  let disposed = false;
  let cleanup: (() => void) | undefined;
  let applyTheme: ((theme: ScoreTheme) => void) | undefined;
  const theme = createThemeController((value) => applyTheme?.(value));
  setSelectValue(shell.element<HTMLSelectElement>("theme"), theme.preference);
  shell.listen("theme", "change", () =>
    theme.set(
      shell.element<HTMLSelectElement>("theme").value as ThemePreference,
    ),
  );
  const destroy = () => {
    if (disposed) return;
    disposed = true;
    applyTheme = undefined;
    cleanup?.();
    offLanguage?.();
    theme.destroy();
    shell.destroy();
    void sdk?.destroy();
    root.replaceChildren();
  };
  const ready = (async () => {
    const instance = await (options.createPlayer ?? createScorePlayer)({
      theme: theme.theme,
      contextSelection: options.contextSelection,
      container: shell.element("score"),
      scrollContainer: shell.element("viewport"),
      assets: { ...options.assets, soundfont: { ...defaultSoundfont } },
    });
    if (disposed) {
      await instance.destroy();
      return;
    }
    sdk = instance;
    applyTheme = (value) => {
      void instance.configure({ theme: value }).catch(shell.fail);
    };
    if (instance.getState().theme !== theme.theme) applyTheme(theme.theme);
    const offError = instance.on("error", shell.fail);
    const offTracks = bindTracks(shell, instance, options.host?.trackPreferences);
    const playback = bindPlayback(shell, instance, options.host);
    const input = bindInput(shell, instance, playback.reset, options);
    const debug = {
      ...instance,
      load: input.load,
      destroy,
      player: {
        get status() {
          return instance.getState().status;
        },
        get playing() {
          return instance.getState().playing;
        },
        get song() {
          return instance.getState().song;
        },
        get cursor() {
          return instance.getState().cursor;
        },
        get duration() {
          return instance.getState().duration;
        },
        get speed() {
          return instance.getState().speed;
        },
        get mix() {
          return instance.getState().mix;
        },
        get position() {
          return instance.getState().position;
        },
        get outputLevel() {
          return instance.getState().outputLevel;
        },
        get metronome() {
          return instance.getState().metronome;
        },
        get countIn() {
          return instance.getState().countIn;
        },
        play: instance.play,
        pause: instance.pause,
        seek: instance.seek,
        selectTrack: instance.selectTrack,
        configure: instance.configure,
      },
    };
    const target = window as Window & { openMusicPlayer?: typeof debug };
    cleanup = () => {
      input.destroy();
      playback.destroy();
      offTracks();
      offError();
      if (target.openMusicPlayer === debug) delete target.openMusicPlayer;
    };
    // Register teardown before handing control to the host. It may reject
    // the player or unmount it synchronously during initialization.
    try {
      options.host?.onReady?.(instance, {
        load: input.load,
        loadSample: input.loadSample,
        newScore: input.newScore,
      });
    } catch (cause) {
      destroy();
      options.host?.onError?.(cause);
      return;
    }
    if (disposed) return;
    target.openMusicPlayer = debug;
    window.addEventListener(
      "pagehide",
      (event) => {
        if (event.persisted) instance.pause();
        else destroy();
      },
      { signal: shell.signal },
    );
    await input.start();
    if (
      !disposed &&
      !options.initialFile &&
      !options.host?.deferInitialLoad &&
      new URL(window.location.href).searchParams.has("import")
    )
      shell.panels.open("source-dialog", shell.element("open-sources"));
  })().catch((error) => {
    if (disposed) return;
    shell.fail(error);
    options.host?.onError?.(error);
  });
  return { destroy, ready };
}

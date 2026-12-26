import type {
  PlayerEvents,
  PlayerState,
  ScorePlayer,
} from "@local-score/engine";
import type { PlayerHost } from "../host";
import { nextPracticeSpeed, practiceSpeedStep, type PracticeSettings } from "../practice";
import { paintRange, updateButton } from "./components";
import { time, type PlayerShell } from "./shell";
import { setSelectValue } from "./select";
import { translateDiagnostic } from "../i18n";

export function bindPlayback(
  shell: PlayerShell,
  player: ScorePlayer,
  host?: PlayerHost,
) {
  const { element, listen, fail, signal, i18n } = shell;
  const { recording, trackPreferences } = host ?? {};
  const { t } = i18n;
  let loopA: number | null = null;
  let scrubbing = false;
  let pointerFrame: number | undefined;
  let inRecordingMode = false;
  const seek = element<HTMLInputElement>("seek");
  const meter = element<HTMLMeterElement>("output-level");
  const timeLabel = element("time");
  let meterAt = -Infinity;
  let meterLabelKey = "";
  let timeLabelKey = "";
  const sourceSelect = recording && element<HTMLSelectElement>("recording-source");
  const recordingPane = host?.mountRecordingView ? element("recording-pane") : undefined;
  const activeRecording = () => {
    const state = recording?.getState();
    return state?.available && state.mode === "recording" ? state : undefined;
  };
  const canPlay = (state = player.getState(), original = activeRecording()) =>
    original ? original.playing || !original.loading : !!state.song && state.phase !== "loading";
  const canSeek = (state = player.getState(), original = activeRecording()) =>
    original ? original.duration > 0 : !!state.song;
  const seekPlayback = (value: number) =>
    recording && activeRecording() ? recording.seek(value) : player.seek(value);
  const refreshPosition = (position?: PlayerEvents["position"]) => {
    const forced = !position;
    const original = activeRecording();
    if (original) {
      position = { milliseconds: original.position, duration: original.duration, outputLevel: 0 };
    } else if (!position) {
      const state = player.getState();
      position = {
        milliseconds: state.cursor,
        duration: state.duration,
        outputLevel: state.outputLevel,
      };
    }
    const now = performance.now();
    if (forced || now - meterAt >= 50) {
      meterAt = now;
      meter.value =
        position.outputLevel > 0
          ? Math.max(
              -60,
              Math.min(0, 20 * Math.log10(position.outputLevel)),
            )
          : -60;
      const key = `${i18n.locale}:${meter.value <= -60 ? "silent" : Math.round(meter.value)}`;
      if (key !== meterLabelKey) {
        meterLabelKey = key;
        const level =
          meter.value <= -60
            ? t("静音")
            : Math.round(meter.value) + " dBFS";
        meter.setAttribute("aria-valuetext", level);
        meter.title = t("播放输出：{{level}}", { level });
      }
    }
    if (!scrubbing) seek.value = String(position.milliseconds);
    const cursor = scrubbing ? Number(seek.value) : position.milliseconds;
    const currentTime = time(cursor),
      duration = time(position.duration);
    const key = `${i18n.locale}:${currentTime}:${duration}`;
    if (key !== timeLabelKey) {
      timeLabelKey = key;
      timeLabel.textContent = currentTime + " / " + duration;
      seek.setAttribute(
        "aria-valuetext",
        t("{{position}}，共 {{duration}}", {
          position: currentTime,
          duration,
        }),
      );
    }
    paintRange(seek);
  };
  const refreshTransport = (state = player.getState()) => {
    const source = recording?.getState();
    const original = source?.available && source.mode === "recording" ? source : undefined;
    const recordingMode = !!original;
    if (sourceSelect) {
      sourceSelect.disabled = !source?.available;
      element("recording-source-field").hidden = sourceSelect.disabled;
      setSelectValue(sourceSelect, recordingMode ? "recording" : "score");
      if (recordingMode !== inRecordingMode) {
        inRecordingMode = recordingMode;
        scrubbing = false;
        if (recordingPane) {
          recordingPane.hidden = !recordingMode;
          element("viewport").inert = recordingMode;
        }
        for (const id of ["speed-field", "open-practice", "open-loop", "practice-quick-dock", "track-solo", "track-mute", "open-tracks"])
          element(id).hidden = recordingMode;
        if (recordingMode) {
          if (element<HTMLDialogElement>("practice-dialog").open || element<HTMLDialogElement>("tracks-dialog").open) shell.panels.close();
          player.pause();
        }
      }
    }
    const playing = original?.playing ?? state.playing;
    const loading = original?.loading ?? state.phase === "loading";
    const action = t(playing ? "暂停" : "播放");
    const play = element<HTMLButtonElement>("play");
    updateButton(play, action, playing ? "pause" : "play");
    play.setAttribute("aria-busy", String(loading));
    play.setAttribute("aria-keyshortcuts", "Space");
    play.dataset.tooltip = t("{{action}}（Space）", { action });
    play.disabled = !canPlay(state, original);
    seek.disabled = !canSeek(state, original);
    element<HTMLButtonElement>("rewind").disabled = seek.disabled;
    seek.max = String((original?.duration ?? state.duration) || 1);
    refreshPosition();
  };
  const refreshLoop = (state = player.getState()) => {
    const loop = state.position.loopEnd > state.position.loopStart;
    element("loop-times").textContent = loop
      ? time(state.position.loopStart) +
        " — " +
        time(state.position.loopEnd)
      : loopA !== null
        ? "A " + time(loopA)
        : t("未设置循环");
    element("loop-a").setAttribute(
      "aria-pressed",
      String(loopA !== null || loop),
    );
    element("loop-b").setAttribute("aria-pressed", String(loop));
    element("open-loop").setAttribute(
      "data-selected",
      String(loop || loopA !== null),
    );
    element("open-loop").dataset.tooltip = [
      t("循环"),
      element("loop-times").textContent,
    ].join(" · ");
    const practice = [
      state.metronome && t("节拍器"),
      state.countIn && t("预备拍"),
      (loop || loopA !== null) && element("loop-times").textContent,
    ].filter(Boolean);
    element("open-practice").setAttribute(
      "data-selected",
      String(!!practice.length),
    );
    element("open-practice").dataset.tooltip = [
      t("练习设置"),
      ...practice,
    ].join(" · ");
  };
  const refreshState = (state: PlayerState) => {
    element("score-placeholder").hidden = !!state.song;
    if (!state.song && state.phase === "loading") {
      element("score-placeholder").querySelector(
        ".empty-title",
      )!.textContent = t("正在铺开谱面");
      element("score-placeholder").querySelector(
        ".empty-description",
      )!.textContent = t("稍等片刻，让音乐准备就绪。");
    }
    element<HTMLButtonElement>("export").disabled = !state.song;
    for (const id of [
      "open-loop",
      "loop-a",
      "loop-b",
      "loop-clear",
    ])
      element<HTMLButtonElement>(id).disabled = !state.song;
    refreshLoop(state);
    // The select observes label changes and rebuilds its listbox. Keep an open
    // menu intact when only the passage or transport state changes.
    const speed = element("speed");
    const speedLabel = t(state.speedIsLoopOnly ? "本次循环速度" : "播放速度");
    if (speed.getAttribute("aria-label") !== speedLabel)
      speed.setAttribute("aria-label", speedLabel);
    element("speed-field").toggleAttribute("data-loop-speed", !!state.speedIsLoopOnly);
    for (const [id, value] of [
      ["speed", state.speed],
      ["zoom", state.scale],
      ["notation", state.scoreView === "full" ? "std" : state.notation],
    ] as const)
      setSelectValue(element<HTMLSelectElement>(id), String(value));
    const notationDisabled = state.scoreView === "full";
    element<HTMLSelectElement>("notation").disabled = notationDisabled;
    element<HTMLButtonElement>("notation-trigger").disabled = notationDisabled;
    for (const [id, value] of [
      ["metronome", state.metronome],
      ["count-in", state.countIn],
      ["follow", state.follow],
    ] as const)
      element<HTMLInputElement>(id).checked = value;
    const status =
      state.phase === "loading"
        ? t("正在准备谱面…")
        : translateDiagnostic(i18n, state.status);
    element("status").textContent = status;
    element("practice-status").textContent = status;
    refreshTransport(state);
  };
  const offLanguage = i18n.subscribe(() => refreshState(player.getState()));
  const offState = player.on("state", refreshState);
  const offPosition = player.on("position", (position) => {
    if (!inRecordingMode) refreshPosition(position);
  });
  const offRecording = recording?.subscribe(() => refreshTransport());
  if (sourceSelect && recording) {
    listen("recording-source", "change", () => {
      const source = sourceSelect.value;
      if (source === "recording" || source === "score") recording.select(source);
    });
  }
  const playPause = () => {
    shell.clearError();
    const original = activeRecording();
    if (recording && original) {
      if (original.playing) recording.pause();
      else void recording.play().catch(fail);
    } else if (player.getState().playing) player.pause();
    else void player.play().catch(fail);
  };
  listen("play", "click", playPause);
  listen("rewind", "click", () => {
    void seekPlayback(0).catch(fail);
  });
  listen("seek", "pointerdown", () => {
    scrubbing = true;
  });
  listen("seek", "input", () => {
    scrubbing = true;
    refreshPosition();
  });
  listen("seek", "change", () => {
    const value = Number(seek.value);
    scrubbing = false;
    void seekPlayback(value).catch(fail).finally(refreshPosition);
  });
  const stopPreview = () => {
    scrubbing = false;
    refreshPosition();
  };
  listen("seek", "blur", stopPreview);
  listen("seek", "pointercancel", stopPreview);
  window.addEventListener(
    "pointerup",
    () => {
      if (scrubbing)
        pointerFrame = window.requestAnimationFrame(stopPreview);
    },
    { signal },
  );
  // Like the mixer, the SDK applies these choices before awaiting audio startup.
  const changePractice = (change: PracticeSettings) => {
    const localSpeed = change.speed !== undefined && player.getState().speedIsLoopOnly;
    void player.configure(change).catch(fail);
    if (!localSpeed) trackPreferences?.rememberPractice(change);
  };
  element("speed-trigger").setAttribute("aria-keyshortcuts", "[ ] 0");
  listen("speed", "change", () => {
    changePractice({ speed: Number(element<HTMLSelectElement>("speed").value) });
  });
  for (const [id, option] of [
    ["metronome", "metronome"],
    ["count-in", "countIn"],
  ] as const)
    listen(id, "change", () => {
      changePractice({ [option]: element<HTMLInputElement>(id).checked });
    });
  listen("follow", "change", () => {
    void player.configure({ follow: element<HTMLInputElement>("follow").checked }).catch(fail);
  });
  listen("notation", "change", () => {
    if (player.getState().scoreView === "full") {
      refreshState(player.getState());
      return;
    }
    void player
      .configure({
        notation: element<HTMLSelectElement>("notation").value as
          "tab" | "std",
      })
      .catch(fail);
  });
  listen("zoom", "change", () => {
    void player
      .configure({
        scale: Number(element<HTMLSelectElement>("zoom").value),
      })
      .catch(fail);
  });
  listen("loop-a", "click", () => {
    loopA = player.getState().cursor;
    // Selecting a new A starts a new range, even if a previous loop was active.
    void player
      .configure({ loop: null })
      .then(() => refreshLoop())
      .catch(fail);
    refreshLoop({
      ...player.getState(),
      position: { ...player.getState().position, loopEnd: 0 },
    });
  });
  listen("loop-b", "click", () => {
    const { cursor: end, position } = player.getState();
    const start = position.loopEnd > position.loopStart ? position.loopStart : loopA ?? 0;
    if (end <= start) {
      fail(
        new Error("循环终点需要晚于起点。先定位到后面的音符，再设 B。"),
      );
      return;
    }
    shell.clearError();
    void player.configure({ loop: [start, end] }).catch(fail);
  });
  listen("loop-clear", "click", () => {
    loopA = null;
    shell.clearError();
    void player.configure({ loop: null }).catch(fail);
  });
  const offKeys = shell.keyboard.registerPlayback({
    canPlay,
    canSeek,
    toggle: playPause,
    scoreShortcut: key => {
      const state = player.getState();
      if (activeRecording() || !state.song || (state.phase !== "ready" && state.phase !== "playing")) return false;
      const step = practiceSpeedStep(key);
      if (step === undefined) return !!state.contextSelection && !!host?.onScoreShortcut?.(key);
      const speed = nextPracticeSpeed(state.speed, step);
      if (speed === undefined || speed === state.speed) return false;
      changePractice({ speed });
      return true;
    },
    seek: (delta) => {
      const cursor = activeRecording()?.position ?? player.getState().cursor;
      void seekPlayback(cursor + delta).catch(fail);
    },
  });
  refreshState(player.getState());
  return {
    reset: () => {
      loopA = null;
      scrubbing = false;
    },
    destroy: () => {
      offKeys();
      offLanguage();
      offState();
      offPosition();
      offRecording?.();
      if (pointerFrame !== undefined)
        window.cancelAnimationFrame(pointerFrame);
    },
  };
}

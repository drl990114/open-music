<p align="center"><img src="./public/branding/openmusic.png" alt="" width="96" height="96"></p>
<h1 align="center">OpenMusic</h1>
<p align="center"><strong>English</strong> · <a href="./README_CN.md">简体中文</a></p>

OpenMusic is a local-first music workspace for macOS, Windows, and Linux. Write multitrack scores with a model you choose, revise a few bars at a time, and practice with playback. Scores, conversations, and version history are saved on your device.

[Website and audio demo](https://www.open-music.art/en) · [Changelog (Chinese)](./CHANGELOG.md)

## Features

- **Compose and revise.** Use Ollama, LM Studio, or a compatible cloud API to write a score or revise selected bars. Preview and compare a revision before applying it.
- **Play and practice.** Mix individual tracks, slow down playback, and loop selected bars with a metronome and count-in. Existing scores play without an AI service.
- **Import and export.** Open Guitar Pro or OpenMusic JSON scores. Export Guitar Pro, JSON, MIDI, or instrumental WAV. WAV exports include soundfont credits.
- **Turn lyrics into songs.** Connect your own YuE2-Turbo service to generate vocals and accompaniment. Takes with ABC can be converted to editable scores.

## Get started

Run from the repository root with Node.js 24 and npm. Installation also prepares the bundled soundfonts.

```sh
npm ci
npm run dev
```

1. From the home screen, choose **Open the example** to explore and play **Daybreak** without configuring a model.
2. For AI composition, choose a provider and model in **Settings → Models & keys**.
3. Create a project, then open **Music assistant → Skills → Compose a multitrack score**. Try asking for eight bars of beginner electric guitar in 4/4 at 72 BPM.

## Docs and resources

- [Architecture and local storage](./docs/ARCHITECTURE.md) · [YuE2 setup](./docs/YUE2.md) · [Daybreak](./docs/WELCOME_SCORE.md) (Chinese)
- [Packaging and releases](./docs/RELEASE.md) (Chinese) · [Third-party attributions and licenses](./THIRD_PARTY.md)
- The [OpenMusic agent skill](./skills/open-music/SKILL.md) covers composition, passage revision, vocal song generation, and score export. Install it from the repository root with `npx skills add . --skill open-music`. In prompts or scripts that name `generate-music`, `edit-score`, `generate-song`, or `export-score` explicitly, use `open-music` and describe the task.

To run the website locally, use `npm run dev:website`. To run the project's checks, use `npm run check`.

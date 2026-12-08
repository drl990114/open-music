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

## Use OpenMusic from an agent

The desktop app includes the `openmusic` CLI and one [OpenMusic skill](./skills/open-music/SKILL.md) for composing, revising, generating vocal songs, and exporting. Open the installed app once to set up the CLI launcher. Install the matching skill for your agent with the [Skills CLI](https://github.com/vercel-labs/skills).

```sh
openmusic doctor --json
npx skills add "$(openmusic skill-path)" --skill open-music -g
```

If `openmusic` is outside your PATH, use `~/.local/bin/openmusic` on macOS and Linux. In Windows PowerShell, run `$cli = "$env:LOCALAPPDATA\OpenMusic\bin\openmusic.cmd"` and then `npx skills add "$(& $cli skill-path)" --skill open-music -g`. You can also copy the directory printed by `skill-path` into your agent’s skills directory. Rerun the install command after an app update to refresh the skill. From a source checkout, run `npx skills add . --skill open-music -g`. Once the unified skill is on the default branch, you can also install directly from GitHub.

```sh
npx skills add drl990114/open-music --skill open-music -g
```

Try asking your agent to “use `$open-music` to export this song.json to MIDI.” It checks the installed CLI’s capabilities first. You can also run `openmusic export --input song.json --format midi --output arrangement.mid` directly. Playback, project revisions, and vocal generation use the desktop app. If your prompts name one of the four previous skills, change the name to `open-music` and keep the task description.

## Docs and resources

- [Architecture and local storage](./docs/ARCHITECTURE.md) · [YuE2 setup](./docs/YUE2.md) · [Daybreak](./docs/WELCOME_SCORE.md) (Chinese)
- [Packaging and releases](./docs/RELEASE.md) (Chinese) · [Third-party attributions and licenses](./THIRD_PARTY.md)

To run the website locally, use `npm run dev:website`. To run the project's checks, use `npm run check`.

## License

OpenMusic's own source code is licensed under the [Apache License, Version 2.0](./LICENSE). Licenses for third-party code, fonts, and soundfonts are listed in [THIRD_PARTY.md](./THIRD_PARTY.md). Use of the OpenMusic name and logo, demo scores, recordings, and cover artwork is subject to the applicable trademark and copyright terms.

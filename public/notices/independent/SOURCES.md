# OpenMusic: third-party sources

The following components retain their own licenses. These notices do not
assign a license to OpenMusic application code or grant rights to third-party
scores. Only reviewed independent runtime assets are included in this project.

- **alphaTab 1.8.4**, MPL-2.0, unmodified runtime code. Package metadata is
  patched to expose the upstream `alphaTab.core.mjs` entry as `./core`, with
  types and ESM/CommonJS conditions (this application requires Node 24).
  This avoids the default entry's automatic Worker protocol initialization.
  The complete metadata patch is included as `alphatab-core-export.patch`;
  `scripts/patch-alphatab.mjs` applies the same reviewed metadata change after
  installation, checks the pinned package/version and refuses an unexpected
  existing core export. The npm release's
  `gitHead` is `022a45c8e42370f9e12e68949d11eada370da83d`. Corresponding preferred
  source and upstream build instructions are available at
  https://github.com/CoderLine/alphaTab/tree/022a45c8e42370f9e12e68949d11eada370da83d
  or as the source archive
  https://github.com/CoderLine/alphaTab/archive/022a45c8e42370f9e12e68949d11eada370da83d.tar.gz .
  The compiled npm package is
  https://registry.npmjs.org/@coderline/alphatab/-/alphatab-1.8.4.tgz
  (integrity `sha512-VN5rfTZZWgA63Ny1aDKCp02k3Qm9CHhg4Q9AnK0kHm7G+fNDNZo36TeToPDFoJ6VpB9+AHcCrHwHFUP1tKqdsw==`).
  `alphaTab-MPL-2.0.txt` contains the full license. `percussion.ts` contains the
  project's complete modified drum-position source file, also under MPL-2.0.
- **SpessaSynth Core 4.3.22**, Apache-2.0. Source:
  https://github.com/spessasus/spessasynth_core ; locked package:
  https://registry.npmjs.org/spessasynth_core/-/spessasynth_core-4.3.22.tgz .
  See `SpessaSynth-Apache-2.0.txt`.
- **stb-vorbis 0.0.6**, decoder bundled by SpessaSynth. Its full upstream
  license notices are retained in `stb-vorbis-LICENSE.txt`.
- **Immer 11.2.6**, MIT. Source: https://github.com/immerjs/immer ;
  see `Immer-MIT.txt`.
- **Bravura**, unmodified font distributed by alphaTab. Font and full SIL OFL
  license are in `assets/Bravura.woff2` and `assets/Bravura-OFL.txt`.
- **CMU Flite 2.2 / kal**: count-in generation sources, modifications, command,
  hashes, attribution and licenses are in `audio/count-in/`.

SoundFont attribution, sample-source lists and exact asset receipts remain in
their own `soundfont/` directories. Only the assets actually present in this repository are covered by
this notice.

# eSpeak NG in the Tiny Vanya browser demo

The demo turns Russian text into phonemes with **eSpeak NG 1.52.0**, compiled to WebAssembly.
eSpeak NG is free software under the **GNU General Public License, version 3 or later** (see `COPYING`).
These three files are that program, built from unmodified eSpeak NG sources plus our small wrapper:

| File | What it is |
|---|---|
| `tv-espeak.wasm`, `tv-espeak.mjs` | eSpeak NG 1.52.0 library + `tv_espeak.c`, compiled by Emscripten |
| `tv-espeak.data` | eSpeak NG data compiled from the same tag: phonemes, intonations, `ru_dict` (with the extra `ru_listx`), `en_dict`, language files `ru` and `en` |

## Corresponding source

- eSpeak NG 1.52.0, unmodified: https://github.com/espeak-ng/espeak-ng/archive/refs/tags/1.52.0.tar.gz
  (SHA-256 `bb4338102ff3b49a81423da8a1a158b420124b055b60fa76cfb4b18677130a23`)
- `tv_espeak.c`: the wrapper that calls `espeak_TextToPhonemes` (GPL-3.0-or-later as part of this build).
- `build.sh`: the complete build (data step, library, link flags). With cmake and Emscripten 7.0.1,
  `bash build.sh` reproduces these three files byte for byte.

If a link above stops working, ask for the source at https://makeitbeta.ru and we will send it.

The JavaScript that calls this module (`tinyvanya-*.mjs` next to it) is Apache-2.0, which is compatible with
GPLv3, and is served as readable source. The voice models are data loaded at run time, under their own
license (OpenRAIL).

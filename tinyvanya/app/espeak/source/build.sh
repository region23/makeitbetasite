#!/usr/bin/env bash
# Build eSpeak NG 1.52.0 for the browser: tv-espeak.mjs + tv-espeak.wasm + tv-espeak.data (ru and en data only).
#   bash web/espeak/build.sh [WORKDIR]      (needs cmake, a C compiler and Emscripten; tested with emscripten 7.0.1)
# The data step builds eSpeak natively from the same tag and compiles its dictionaries (ru with the extra ru_listx);
# the result is byte-identical to the espeak-ng-data of espeakng-loader 0.2.4 that the Python package uses.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${1:-$(mktemp -d)}
TAG=1.52.0
SHA256=bb4338102ff3b49a81423da8a1a158b420124b055b60fa76cfb4b18677130a23
SRC=$WORK/espeak-ng-$TAG
OPTS=(-DUSE_MBROLA=OFF -DUSE_LIBSONIC=OFF -DUSE_LIBPCAUDIO=OFF -DUSE_ASYNC=OFF -DESPEAK_BUILD_MANPAGES=OFF)
mkdir -p "$WORK" && cd "$WORK"

# 1. Sources of the release tag
[ -f espeak-ng-$TAG.tar.gz ] || curl -sSL -o espeak-ng-$TAG.tar.gz https://github.com/espeak-ng/espeak-ng/archive/refs/tags/$TAG.tar.gz
echo "$SHA256  espeak-ng-$TAG.tar.gz" | shasum -a 256 -c -
rm -rf "$SRC" && tar xzf espeak-ng-$TAG.tar.gz

# 2. Data: native build, compiled phonemes and dictionaries; keep what the site needs (ru, en)
cmake -S "$SRC" -B native "${OPTS[@]}" >/dev/null
cmake --build native -j8 --target data >/dev/null
rm -rf data && mkdir -p data/lang/gmw data/lang/zle
cp native/espeak-ng-data/{en_dict,ru_dict,phondata,phonindex,phontab,intonations} data/
cp "$SRC"/espeak-ng-data/lang/gmw/en data/lang/gmw/
cp "$SRC"/espeak-ng-data/lang/zle/ru data/lang/zle/

# 3. Library in WebAssembly. Emscripten's wchar.h declares iswalnum() etc., which eSpeak's compat wctype.h
#    renames to ucd_*; including wchar.h first keeps the declarations apart. eSpeak's sources are not changed.
emcmake cmake -S "$SRC" -B wasm -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS="-include wchar.h" \
  "${OPTS[@]}" -DUSE_KLATT=OFF -DUSE_SPEECHPLAYER=OFF >/dev/null
cmake --build wasm -j8 --target espeak-ng >/dev/null

# 4. Module: our wrapper tv_espeak.c + the library + the data, preloaded at /espeak-ng-data
rm -rf out && mkdir out
emcc -O3 "$HERE/tv_espeak.c" -I"$SRC/src/include" wasm/src/libespeak-ng/libespeak-ng.a wasm/src/ucd-tools/libucd.a \
  -o out/tv-espeak.mjs -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=TinyVanyaEspeak -sALLOW_MEMORY_GROWTH=1 \
  -sENVIRONMENT=web,worker,node -sEXPORTED_FUNCTIONS=_tv_init,_tv_phonemize,_tv_version \
  -sEXPORTED_RUNTIME_METHODS=ccall,cwrap --preload-file data@/espeak-ng-data
cp out/tv-espeak.{mjs,wasm,data} "$HERE/"
echo "built in $WORK -> $HERE"

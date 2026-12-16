#!/bin/sh
# Builds batari Basic's compiler for the browser: its C (and the two flex
# scanners) to WebAssembly with clang and wasi-libc, then to plain
# JavaScript with binaryen's wasm2js, so a page runs it with no WebAssembly
# and no 'wasm-unsafe-eval' in its CSP. Writes out/batari-basic-web.zip.
# Every download is held to its SHA-256.
#
#   web/build.sh        (needs clang, wasm-ld, flex, gcc, curl, node, zip)
set -eu
cd "$(dirname "$0")/.."
OUT=out; DL=out/dl; mkdir -p "$DL" "$OUT/web" "$OUT/wasm" "$OUT/native"

get() { # url sha256 file
  [ -f "$DL/$3" ] && echo "$2  $DL/$3" | sha256sum -c --quiet 2>/dev/null && return 0
  curl -fsSL --max-time 300 -o "$DL/$3" "$1"
  echo "$2  $DL/$3" | sha256sum -c --quiet || { rm -f "$DL/$3"; echo "### $1 is not the file pinned in web/build.sh" >&2; exit 1; }
}
WASI=25
get https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-$WASI/wasi-sysroot-$WASI.0.tar.gz \
    d09c62c18efcddffe4b2fdd8c5830109cc8e36130cdbc9acdc0bd1b204c942bb sysroot.tgz
get https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-$WASI/libclang_rt.builtins-wasm32-wasi-$WASI.0.tar.gz \
    13aca55665321200b9659b292615adf5110ace9e891ab94511badd970553ca18 rt.tgz
BINARYEN=123
get https://github.com/WebAssembly/binaryen/releases/download/version_$BINARYEN/binaryen-version_$BINARYEN-x86_64-linux.tar.gz \
    e959f2170af4c20c552e9de3a0253704d6a9d2766e8fdb88e4d6ac4bae9388fe binaryen.tgz
tar xzf "$DL/sysroot.tgz" -C "$DL"; tar xzf "$DL/rt.tgz" -C "$DL"; tar xzf "$DL/binaryen.tgz" -C "$DL"
SYSROOT=$PWD/$DL/wasi-sysroot-$WASI.0
RES=$PWD/$DL/resource; mkdir -p "$RES/lib/wasi"
cp "$DL/libclang_rt.builtins-wasm32-wasi-$WASI.0/libclang_rt.builtins-wasm32.a" "$RES/lib/wasi/"
cp -r "$(clang -print-resource-dir)/include" "$RES/"
WASM2JS=$DL/binaryen-version_$BINARYEN/bin/wasm2js

flex -t <preprocess.lex >"$OUT/preprocess.c"
flex -t -i <optimize.lex >"$OUT/optimize.c"
CC="clang --target=wasm32-wasi --sysroot=$SYSROOT -resource-dir=$RES -O2"
$CC -o "$OUT/wasm/2600basic.wasm" 2600bas.c statements.c keywords.c
$CC -o "$OUT/wasm/postprocess.wasm" postprocess.c
$CC -o "$OUT/wasm/preprocess.wasm" "$OUT/preprocess.c"
$CC -o "$OUT/wasm/optimize.wasm" "$OUT/optimize.c"
for t in preprocess 2600basic postprocess optimize; do
  "$WASM2JS" "$OUT/wasm/$t.wasm" -O2 --enable-bulk-memory --enable-nontrapping-float-to-int \
    --enable-sign-ext --enable-mutable-globals -o "$OUT/$t.raw.mjs"
  node web/webify.mjs "$OUT/$t.raw.mjs" "$OUT/web/$t.mjs"
done

# The same programs built natively, for web/compare.mjs to hold the two together.
gcc -O2 -o "$OUT/native/2600basic" 2600bas.c statements.c keywords.c
gcc -O2 -o "$OUT/native/postprocess" postprocess.c
gcc -O2 -o "$OUT/native/preprocess" "$OUT/preprocess.c"
gcc -O2 -o "$OUT/native/optimize" "$OUT/optimize.c"

# bB's includes, which every compiled program assembles with, as one file.
node -e '
const fs = require("fs"); const out = {};
for (const f of fs.readdirSync("includes", { withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name).sort()) {
  const bytes = fs.readFileSync("includes/" + f);
  if (bytes.some((b) => b > 126 || (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12))) continue; // the ARM binaries, for DPC+ and PXE carts
  if (f === "vcs.h" || f === "macro.h") continue; // the companion files of dasm, which ask not to be redistributed: the page gives its own
  out[f] = bytes.toString("ascii");
}
fs.writeFileSync(process.argv[1], JSON.stringify(out));' "$OUT/web/includes.json"

cp LICENSE.txt "$OUT/web/LICENSE.txt"
TAG=${GITHUB_REF_NAME:-local}
COMMIT=$(git rev-parse HEAD)
cat >"$OUT/web/SOURCE.txt" <<SRC
batari Basic's compiler (GPL-2.0), built for the browser from
https://github.com/ErickWa/batari-Basic at $COMMIT ($TAG),
a fork of https://github.com/batari-Basic/batari-Basic.

The complete corresponding source, with the scripts that built these files
(web/build.sh, web/webify.mjs), is that commit:
https://github.com/ErickWa/batari-Basic/archive/$COMMIT.zip

Built with clang $(clang --version | head -1 | sed 's/.*version //'), wasi-libc from wasi-sdk $WASI, flex $(flex --version | cut -d' ' -f2),
and binaryen's wasm2js version $BINARYEN.
SRC
(cd "$OUT/web" && sha256sum *.mjs includes.json LICENSE.txt SOURCE.txt >SHA256SUMS)
(cd "$OUT/web" && rm -f ../batari-basic-web.zip && zip -qX ../batari-basic-web.zip *)
echo "built $OUT/batari-basic-web.zip"

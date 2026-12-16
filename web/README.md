# batari Basic for the browser

This branch (`web`) adds a build of batari Basic 1.9's compiler that runs
in a web page, for the editor at https://2600.games/make/. It changes none
of batari Basic's own files.

- `web/build.sh` builds `preprocess`, `2600basic`, `postprocess` and
  `optimize` to WebAssembly with clang and wasi-libc (wasi-sdk), then to
  plain JavaScript with binaryen's `wasm2js`, so a page can run them without
  WebAssembly. Every download is pinned by its SHA-256.
- `web/webify.mjs` makes each program a module that can run many times
  (`instantiate(wasi)`), and lets its memory grow in place.
- `web/wasi.mjs` answers the WASI calls the programs make, with files kept
  in memory.
- `web/compare.mjs` compiles batari Basic's samples with these files and
  with a native build of the same source, and fails unless the assembly is
  identical, byte for byte.

A release `web-vN` made from this branch gets `batari-basic-web.zip` attached by the workflow: the four
modules, batari Basic's include files as `includes.json` (leaving out dasm's
`vcs.h` and `macro.h`, which ask not to be redistributed), its licence,
`SOURCE.txt` and `SHA256SUMS`.

batari Basic is GPL-2.0 (see `LICENSE.txt`); the code it adds to a game is
CC0. This branch's own files are under the same GPL-2.0.

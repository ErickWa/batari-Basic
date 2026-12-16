// Turns wasm2js's output for one of batari Basic's programs into a module
// the browser can run any number of times, under a CSP with no
// 'wasm-unsafe-eval': each change below is counted, so a new wasm2js that
// writes something else stops the build instead of slipping by.
//
//   node webify.mjs <in.mjs> <out.mjs>
import { readFileSync, writeFileSync } from "node:fs";

const [from, to] = process.argv.slice(2);
let js = readFileSync(from, "utf8");
const once = (what, find, replace) => {
  const n = js.split(find).length - 1;
  if (n !== 1) throw new Error(`${from}: ${what}: found ${n} times, expected 1`);
  js = js.replace(find, replace);
};
// 1. No import of WASI by name: the caller hands it in, a fresh one each run.
once("the WASI import", "import * as wasi_snapshot_preview1 from 'wasi_snapshot_preview1';", "");
const start = js.indexOf("var retasmFunc = asmFunc(");
if (start < 0) throw new Error(`${from}: no retasmFunc`);
js = `${js.slice(0, start)}/** A fresh instance of the program, its WASI calls answered by \`wasi\`. */\nexport function instantiate(wasi) {\n  return asmFunc({ wasi_snapshot_preview1: wasi });\n}\n`;
// 2. Memory that grows in place: wasm2js copies the whole heap into a new
// buffer at every grow, a page at a time, which took 13 s on a 500-line
// program. A resizable ArrayBuffer grows without a copy, and the views made
// on it without a length follow it.
once("the memory", /var buffer = new ArrayBuffer\((\d+)\);/.exec(js)?.[0] ?? "(no buffer)", `var buffer = new ArrayBuffer(${/var buffer = new ArrayBuffer\((\d+)\);/.exec(js)?.[1]}, { maxByteLength: 1073741824 });`);
const grow = /  if \(\(oldPages < newPages\) && \(newPages < 65536\)\) \{[\s\S]*?\n  \}\n  return oldPages;/.exec(js)?.[0];
if (!grow) throw new Error(`${from}: no __wasm_memory_grow body`);
once("the grow", grow, "  if ((oldPages < newPages) && (newPages <= 16384)) {\n   buffer.resize(newPages * 65536);\n  } else if (oldPages < newPages) return -1;\n  return oldPages;");
writeFileSync(to, js);

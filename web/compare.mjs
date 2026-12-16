// Holds the browser build to batari Basic itself: every program in samples/
// that fits the 2600's plain 4K cartridge is compiled by the native
// programs out/native/ and by the JavaScript in out/web/ (under web/wasi.mjs),
// and the two assemblies must be the same, byte for byte.
//
//   node web/compare.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "./wasi.mjs";

const root = resolve(new URL("..", import.meta.url).pathname);
const tools = {};
for (const t of ["preprocess", "2600basic", "postprocess"]) tools[t] = (await import(join(root, "out/web", `${t}.mjs`))).instantiate;
const includes = JSON.parse(readFileSync(join(root, "out/web/includes.json"), "utf8"));
const enc = new TextEncoder();

function web(source) {
  const files = new Map(Object.entries(includes).map(([n, t]) => [`/bb/includes/${n}`, enc.encode(t)]));
  const pre = run(tools.preprocess, { args: ["preprocess"], stdin: source, files });
  const main = run(tools["2600basic"], { args: ["2600basic", "-i", "/bb"], stdin: pre.stdout, files });
  files.set("./bB.asm", enc.encode(main.stdout));
  return run(tools.postprocess, { args: ["postprocess", "-i", "/bb"], files }).stdout;
}
function native(source) {
  const dir = mkdtempSync(join(tmpdir(), "bb-"));
  const n = (p) => join(root, "out/native", p);
  const pre = execFileSync(n("preprocess"), { input: source, cwd: dir });
  execFileSync("sh", ["-c", `"${n("2600basic")}" -i "${root}" > bB.asm`], { input: pre, cwd: dir });
  return execFileSync(n("postprocess"), ["-i", root], { cwd: dir }).toString();
}

let checked = 0;
for (const f of readdirSync(join(root, "samples")).filter((f) => f.endsWith(".bas"))) {
  const source = readFileSync(join(root, "samples", f), "utf8");
  if (/^\s*set\s+(romsize|kernel\s+DPC|kernel\s+PXE)/im.test(source)) continue; // bank-switched or ARM carts: not what the site builds
  const [a, b] = [web(source), native(source)];
  if (a !== b) { console.error(`✗ ${f}: the browser build's assembly differs from the native build's`); process.exit(1); }
  console.log(`✓ ${f}: ${a.length} bytes of assembly, the same from both`);
  checked++;
}
if (checked < 3) { console.error(`✗ only ${checked} samples compared`); process.exit(1); }

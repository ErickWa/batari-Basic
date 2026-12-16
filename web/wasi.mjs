// Just enough of WASI (preview 1) to run batari Basic's compiler, built to
// JavaScript by wasm2js, in the browser and in Node, with no real files:
// standard input is a string, standard output and error are collected, and
// the program's files are a Map of path to bytes that the caller fills and
// reads back. Two folders are open to the program: "/bb", batari Basic's
// own (its includes/), and ".", where it writes what it makes. It imports
// nothing, so the editor can serve it as it is.

const ERRNO = { SUCCESS: 0, BADF: 8, INVAL: 28, NOENT: 44, NOSYS: 52, ISDIR: 31 };
const PREOPENS = ["/bb", "."];

/** Thrown by proc_exit, to stop the program where it stopped. */
export class Exit {
  constructor(code) { this.code = code; }
}

/**
 * Runs `instantiate` (a wasm2js module's factory) as a program with these
 * `args` (args[0] is its name), `stdin` (a string) and `files` (a Map of
 * "/bb/includes/x.asm" or "./name" to Uint8Array, which it may change).
 * Returns { code, stdout, stderr } as strings.
 */
export function run(instantiate, { args = [], stdin = "", files = new Map() }) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const argBytes = args.map((a) => enc.encode(`${a}\0`));
  const input = enc.encode(stdin);
  let inputAt = 0;
  const out = [], err = [];
  // fd 0-2 are the standard streams, 3 and 4 the open folders, then files.
  const fds = new Map([[3, { dir: PREOPENS[0] }], [4, { dir: PREOPENS[1] }]]);
  let next = 5;
  let program;
  const mem = () => new DataView(program.memory.buffer);
  // A view of the program's memory. wasm2js's memory grows in place (a resizable ArrayBuffer), which
  // TextDecoder refuses to read, so text read from it is copied out first (.slice()).
  const bytes = (ptr, len) => new Uint8Array(program.memory.buffer, ptr, len);
  const iovecs = (iovs, n) => Array.from({ length: n }, (_, i) => ({ ptr: mem().getUint32(iovs + i * 8, true), len: mem().getUint32(iovs + i * 8 + 4, true) }));
  const join = (dir, path) => (path.startsWith("/") ? path : `${dir}/${path}`).replace(/\/\.\//g, "/").replace(/^\.\/\.\//, "./");

  const wasi = {
    args_sizes_get(countPtr, sizePtr) {
      mem().setUint32(countPtr, argBytes.length, true);
      mem().setUint32(sizePtr, argBytes.reduce((n, a) => n + a.length, 0), true);
      return ERRNO.SUCCESS;
    },
    args_get(argv, buf) {
      for (const a of argBytes) {
        mem().setUint32(argv, buf, true);
        bytes(buf, a.length).set(a);
        argv += 4;
        buf += a.length;
      }
      return ERRNO.SUCCESS;
    },
    fd_prestat_get(fd, ptr) {
      const f = fds.get(fd);
      if (!f?.dir || fd > 4) return ERRNO.BADF;
      mem().setUint8(ptr, 0); // a directory
      mem().setUint32(ptr + 4, enc.encode(f.dir).length, true);
      return ERRNO.SUCCESS;
    },
    fd_prestat_dir_name(fd, ptr, len) {
      const f = fds.get(fd);
      if (!f?.dir) return ERRNO.BADF;
      bytes(ptr, len).set(enc.encode(f.dir).subarray(0, len));
      return ERRNO.SUCCESS;
    },
    fd_fdstat_get(fd, ptr) {
      if (fd > 2 && !fds.has(fd)) return ERRNO.BADF;
      const view = mem();
      view.setUint8(ptr, fds.get(fd)?.dir ? 3 : fd <= 2 ? 2 : 4); // directory, character device, regular file
      view.setUint16(ptr + 2, 0, true);
      view.setBigUint64(ptr + 8, 0xffffffffn, true);
      view.setBigUint64(ptr + 16, 0xffffffffn, true);
      return ERRNO.SUCCESS;
    },
    fd_fdstat_set_flags: () => ERRNO.SUCCESS,
    // wasm2js passes each 64-bit argument as two 32-bit halves, low then high:
    // here the two sets of rights, and fd_seek's offset.
    path_open(dirfd, _dirflags, pathPtr, pathLen, oflags, _baseLo, _baseHi, _inheritLo, _inheritHi, _fdflags, fdPtr) {
      const dir = fds.get(dirfd)?.dir;
      if (!dir) return ERRNO.BADF;
      const path = join(dir, dec.decode(bytes(pathPtr, pathLen).slice()));
      const create = oflags & 1, trunc = oflags & 8;
      if (!files.has(path)) {
        if (!create) return ERRNO.NOENT;
        files.set(path, new Uint8Array(0));
      } else if (trunc) files.set(path, new Uint8Array(0));
      fds.set(next, { path, at: 0 });
      mem().setUint32(fdPtr, next++, true);
      return ERRNO.SUCCESS;
    },
    fd_read(fd, iovs, n, readPtr) {
      let total = 0;
      for (const { ptr, len } of iovecs(iovs, n)) {
        let chunk;
        if (fd === 0) {
          chunk = input.subarray(inputAt, inputAt + len);
          inputAt += chunk.length;
        } else {
          const f = fds.get(fd);
          if (!f?.path) return ERRNO.BADF;
          chunk = files.get(f.path).subarray(f.at, f.at + len);
          f.at += chunk.length;
        }
        bytes(ptr, chunk.length).set(chunk);
        total += chunk.length;
        if (chunk.length < len) break;
      }
      mem().setUint32(readPtr, total, true);
      return ERRNO.SUCCESS;
    },
    fd_write(fd, iovs, n, writtenPtr) {
      let total = 0;
      for (const { ptr, len } of iovecs(iovs, n)) {
        const chunk = bytes(ptr, len).slice();
        if (fd === 1) out.push(chunk);
        else if (fd === 2) err.push(chunk);
        else {
          const f = fds.get(fd);
          if (!f?.path) return ERRNO.BADF;
          const old = files.get(f.path);
          const grown = new Uint8Array(Math.max(old.length, f.at + len));
          grown.set(old);
          grown.set(chunk, f.at);
          files.set(f.path, grown);
          f.at += len;
        }
        total += len;
      }
      mem().setUint32(writtenPtr, total, true);
      return ERRNO.SUCCESS;
    },
    fd_seek(fd, lo, hi, whence, newPtr) {
      const f = fds.get(fd);
      if (!f?.path) return fd <= 2 ? ERRNO.INVAL : ERRNO.BADF;
      const off = hi * 2 ** 32 + (lo >>> 0);
      const size = files.get(f.path).length;
      f.at = whence === 0 ? off : whence === 1 ? f.at + off : size + off;
      mem().setBigUint64(newPtr, BigInt(f.at), true);
      return ERRNO.SUCCESS;
    },
    fd_close(fd) {
      if (!fds.delete(fd) && fd > 2) return ERRNO.BADF;
      return ERRNO.SUCCESS;
    },
    proc_exit(code) { throw new Exit(code); },
  };

  let code = 0;
  try {
    program = instantiate(wasi);
    program._start();
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    code = e.code;
  }
  const text = (chunks) => dec.decode(chunks.reduce((a, c) => { const b = new Uint8Array(a.length + c.length); b.set(a); b.set(c, a.length); return b; }, new Uint8Array(0)));
  return { code, stdout: text(out), stderr: text(err) };
}

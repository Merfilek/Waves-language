// Waves wasm32 loader -- written next to the program's .wasm by `wavecore -Target wasm32`.
//   node <program>.js [args]        (Node.js 25+)
//   deno run -A <program>.js [args] (Deno 2.4+)
//   or open <program>.html          (Chrome/Edge 137+, Firefox 131+, Safari 18.4+)
// Runs the program on a small WASI layer of its own (the same on every host), and answers the
// calls of JS-backed libraries (their web.js, inlined below).
"use strict";
(function () {
  const WASM_FILE = "__WAVES_WASM_FILE__";
  const WASM_INLINE = "__WAVES_WASM_BASE64__"; // the .html page has the module inlined here
  const isDeno = typeof Deno !== "undefined";
  const isNode = !isDeno && typeof process !== "undefined" && !!(process.versions && process.versions.node);
  const isBrowser = !isNode && !isDeno && typeof document !== "undefined";
  const NODE_STACK_MB = 1024; // node: the program runs in a worker with this much stack (deep recursion)

  // ── node: run in a worker thread with a big stack ────────────────────────────────────────
  // A wasm function's frames live on the host's own stack, and node's main thread has ~1 MB of
  // it: recursion a few thousand calls deep would fail there. Output and input don't go through
  // the worker's streams (the WASI layer below writes fd 1/2 and reads fd 0 directly), so the
  // order is the same as a native build's.
  if (isNode) {
    const wt = require("node:worker_threads");
    if (wt.isMainThread && !process.env.WAVES_NO_WORKER) {
      const w = new wt.Worker(__filename, {
        argv: process.argv.slice(2),
        resourceLimits: { stackSizeMb: NODE_STACK_MB },
      });
      w.on("exit", (code) => { process.exitCode = code; });
      w.on("error", (e) => {
        require("node:fs").writeSync(2, "[waves] loader error: " + String((e && e.stack) || e) + "\n");
        process.exitCode = 1;
      });
      return;
    }
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  // ── the host: output, input, time, randomness, sleeping, exit ─────────────────────────────
  const host = (function () {
    if (isNode) {
      const fs = require("node:fs");
      const tty = require("node:tty");
      const crypto = require("node:crypto");
      return {
        args: [WASM_FILE].concat(process.argv.slice(2)),
        env: Object.entries(process.env).map(([k, v]) => k + "=" + v),
        write(fd, b) { let off = 0; while (off < b.length) off += fs.writeSync(fd, b, off, b.length - off); },
        read(n) {
          const buf = Buffer.alloc(n);
          for (;;) {
            try { return buf.subarray(0, fs.readSync(0, buf, 0, n, null)); }
            catch (e) { if (e.code === "EAGAIN") { sleepMs(1); continue; } if (e.code === "EOF") return buf.subarray(0, 0); throw e; }
          }
        },
        fileType(fd) {
          if (tty.isatty(fd)) return 2; // character device
          try { const st = fs.fstatSync(fd); return st.isFile() ? 4 : st.isCharacterDevice() ? 2 : 0; } catch (e) { return 0; }
        },
        isTty(fd) { return tty.isatty(fd); },
        random(b) { crypto.randomFillSync(b); },
        canSleep: true,
        exit(code) { process.exit(code); },
      };
    }
    if (isDeno) {
      const env = (() => { try { return Object.entries(Deno.env.toObject()).map(([k, v]) => k + "=" + v); } catch (e) { return []; } })();
      const out = (fd) => (fd === 2 ? Deno.stderr : Deno.stdout);
      return {
        args: [WASM_FILE].concat(Deno.args),
        env,
        write(fd, b) { let off = 0; while (off < b.length) off += out(fd).writeSync(b.subarray(off)); },
        read(n) { const buf = new Uint8Array(n); const got = Deno.stdin.readSync(buf); return buf.subarray(0, got === null ? 0 : got); },
        fileType(fd) { return this.isTty(fd) ? 2 : 0; },
        isTty(fd) { try { return (fd === 0 ? Deno.stdin : out(fd)).isTerminal(); } catch (e) { return false; } },
        random(b) { for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(b.length, i + 65536))); },
        canSleep: true,
        exit(code) { Deno.exit(code); },
      };
    }
    // Browser: output goes to the page (and the console); input is a prompt() per line.
    const pending = ["", "", ""];
    const consoleEl = () => document.getElementById("waves-console");
    let stdinBuf = new Uint8Array(0), stdinEof = false;
    return {
      args: [WASM_FILE],
      env: [],
      write(fd, b) {
        const text = dec.decode(b);
        const el = consoleEl();
        if (el) el.textContent += text;
        let p = pending[fd] + text, nl;
        while ((nl = p.indexOf("\n")) >= 0) { (fd === 2 ? console.error : console.log)(p.slice(0, nl)); p = p.slice(nl + 1); }
        pending[fd] = p;
      },
      read(n) {
        if (!stdinBuf.length && !stdinEof) {
          const line = window.prompt("Input for the program:");
          if (line === null) stdinEof = true;
          else { stdinBuf = enc.encode(line + "\n"); const el = consoleEl(); if (el) el.textContent += line + "\n"; }
        }
        const k = Math.min(n, stdinBuf.length), r = stdinBuf.slice(0, k);
        stdinBuf = stdinBuf.subarray(k);
        return r;
      },
      fileType(fd) { return 2; },
      isTty(fd) { return true; },
      random(b) { for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(b.length, i + 65536))); },
      canSleep: false, // blocking would freeze the page
      exit(code) {},
    };
  })();

  function sleepMs(ms) {
    if (!host.canSleep) return false;
    if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    return true;
  }
  const nowNs = isNode ? () => process.hrtime.bigint() : () => BigInt(Math.round((performance.timeOrigin + performance.now()) * 1e6));
  const monoNs = isNode ? () => process.hrtime.bigint() : () => BigInt(Math.round(performance.now() * 1e6));

  // ── the module's memory: views are rebuilt whenever it grew (growing detaches the old ones) ──
  let instance = null, ex = null, memory = null, lastBuf = null, U8 = null, DV = null;
  function mem() {
    const b = memory.buffer;
    if (b !== lastBuf) { lastBuf = b; U8 = new Uint8Array(b); DV = new DataView(b); }
    return DV;
  }
  function u8() { mem(); return U8; }
  function readStr(p) { const m = u8(); let e = p; while (m[e] !== 0) e++; return dec.decode(m.subarray(p, e)); }

  // ── WASI preview 1, as much as a Waves program uses ───────────────────────────────────────
  const E = { SUCCESS: 0, BADF: 8, INVAL: 28, NOSYS: 52, NOTSUP: 58, SPIPE: 70 };
  class WavesExit { constructor(code) { this.code = code; } }
  class WavesSuspend {} // main returned while JS still holds callbacks (a frame loop): keep running

  function strTable(list, ptrsAt, bufAt) {
    let off = bufAt;
    for (let i = 0; i < list.length; i++) {
      const b = enc.encode(list[i]);
      mem().setUint32(ptrsAt + 4 * i, off, true);
      u8().set(b, off); u8()[off + b.length] = 0;
      off += b.length + 1;
    }
    return E.SUCCESS;
  }
  function strSizes(list, countAt, sizeAt) {
    mem().setUint32(countAt, list.length, true);
    mem().setUint32(sizeAt, list.reduce((n, s) => n + enc.encode(s).length + 1, 0), true);
    return E.SUCCESS;
  }
  const wasi = {
    args_sizes_get: (c, s) => strSizes(host.args, c, s),
    args_get: (p, b) => strTable(host.args, p, b),
    environ_sizes_get: (c, s) => strSizes(host.env, c, s),
    environ_get: (p, b) => strTable(host.env, p, b),
    clock_res_get(id, at) { mem().setBigUint64(at, 1000n, true); return E.SUCCESS; },
    clock_time_get(id, precision, at) { mem().setBigUint64(at, id === 0 ? nowNs() : monoNs(), true); return E.SUCCESS; },
    fd_write(fd, iovs, n, nAt) {
      if (fd !== 1 && fd !== 2) return E.BADF;
      let total = 0;
      const parts = [];
      for (let i = 0; i < n; i++) {
        const p = mem().getUint32(iovs + 8 * i, true), len = mem().getUint32(iovs + 8 * i + 4, true);
        if (len) { parts.push(u8().slice(p, p + len)); total += len; }
      }
      if (total) { const all = new Uint8Array(total); let o = 0; for (const q of parts) { all.set(q, o); o += q.length; } host.write(fd, all); }
      mem().setUint32(nAt, total, true);
      return E.SUCCESS;
    },
    fd_read(fd, iovs, n, nAt) {
      if (fd !== 0) return E.BADF;
      let total = 0;
      for (let i = 0; i < n; i++) {
        const p = mem().getUint32(iovs + 8 * i, true), len = mem().getUint32(iovs + 8 * i + 4, true);
        if (!len) continue;
        const got = host.read(len);
        u8().set(got, p);
        total += got.length;
        if (got.length < len) break;
      }
      mem().setUint32(nAt, total, true);
      return E.SUCCESS;
    },
    fd_close: (fd) => E.SUCCESS,
    fd_seek: (fd) => (fd <= 2 ? E.SPIPE : E.BADF),
    fd_fdstat_get(fd, at) {
      if (fd > 2) return E.BADF;
      const d = mem();
      d.setUint8(at, host.fileType(fd));
      d.setUint16(at + 2, 0, true);
      // a terminal can't seek/tell: that's how libc's isatty() tells it from a file
      const rights = host.isTty(fd) ? 0xffffffffn & ~((1n << 2n) | (1n << 5n)) : 0xffffffffn;
      d.setBigUint64(at + 8, rights, true);
      d.setBigUint64(at + 16, 0n, true);
      return E.SUCCESS;
    },
    fd_prestat_get: () => E.BADF,
    fd_prestat_dir_name: () => E.BADF,
    random_get(p, n) { const b = new Uint8Array(n); host.random(b); u8().set(b, p); return E.SUCCESS; },
    sched_yield: () => E.SUCCESS,
    proc_exit(code) {
      if (inMain && holds > 0) { mainExitCode = code; throw new WavesSuspend(); }
      throw new WavesExit(code);
    },
    // Only clock subscriptions matter (sleeping); anything else is reported ready.
    poll_oneoff(inAt, outAt, nsub, nAt) {
      const d = mem();
      let wait = Infinity, nev = 0;
      for (let i = 0; i < nsub; i++) {
        const s = inAt + 48 * i;
        if (d.getUint8(s + 8) === 0) {
          let t = Number(d.getBigUint64(s + 24, true)) / 1e6;
          if (d.getUint16(s + 40, true) & 1) t -= Number(monoNs()) / 1e6; // absolute time
          wait = Math.min(wait, Math.max(0, t));
        }
      }
      if (wait !== Infinity && !sleepMs(wait)) return E.NOTSUP;
      for (let i = 0; i < nsub; i++) {
        const s = inAt + 48 * i, o = outAt + 32 * nev;
        const dd = mem();
        dd.setBigUint64(o, dd.getBigUint64(s, true), true);
        dd.setUint16(o + 8, 0, true);
        dd.setUint8(o + 10, dd.getUint8(s + 8));
        nev++;
      }
      mem().setUint32(nAt, nev, true);
      return E.SUCCESS;
    },
  };
  function wasiImports(module) {
    const imp = {};
    for (const i of WebAssembly.Module.imports(module)) {
      if (i.module !== "wasi_snapshot_preview1" || i.kind !== "function") continue;
      imp[i.name] = wasi[i.name] || (() => E.NOSYS);
    }
    return imp;
  }

  // ── JS-backed libraries: the bridge ───────────────────────────────────────────────────────
  // A WavesValue is 16 bytes: type (i32) at 0, the value at 8.
  const T = { NULL: 0, INT: 1, LONG: 2, DOUBLE: 3, BOOL: 4, STRING: 5, ERROR: 8, CHAR: 9, FLOAT: 10, CLOSURE: 11 };
  class Typed { constructor(t, v) { this.t = t; this.v = v; } }
  // A Waves closure JS was given. As a library-call argument it is valid during that call only,
  // unless the library keeps it (waves.keep). A kept one stays until waves.release -- or until JS
  // garbage-collects the Callback, the backstop for a library that just drops it.
  class Callback { constructor(h) { this.handle = h; } }
  const dropped = typeof FinalizationRegistry === "function"
    ? new FinalizationRegistry((h) => { if (ex && !finished) ex.wc_js_unpin(h); }) : null;
  function keepCallback(cb) { if (dropped) dropped.register(cb, cb.handle, cb); }
  class WavesError extends Error {}
  const libFns = new Map();
  const stopHooks = [];
  let holds = 0, inMain = false, mainExitCode = 0, finished = false;

  function decodeVal(at) {
    const d = mem();
    switch (d.getInt32(at, true)) {
      case T.INT: return d.getInt32(at + 8, true);
      case T.LONG: { const v = d.getBigInt64(at + 8, true); return Number.isSafeInteger(Number(v)) ? Number(v) : v; }
      case T.DOUBLE: return d.getFloat64(at + 8, true);
      case T.FLOAT: return d.getFloat32(at + 8, true);
      case T.BOOL: return d.getInt32(at + 8, true) !== 0;
      case T.CHAR: return String.fromCharCode(d.getUint8(at + 8));
      case T.STRING: case T.ERROR: { const p = d.getUint32(at + 8, true); return p ? readStr(p) : ""; }
      case T.CLOSURE: return new Callback(d.getInt32(at + 8, true));
      default: return null;
    }
  }
  // A JS value as a WavesValue at `at`. A string becomes a malloc'd copy (the receiver copies it
  // into a GC string and, for a result, frees it). Memory may grow inside wc_js_malloc: every
  // access goes through mem() afterwards.
  function encodeVal(at, v) {
    let t, x = v;
    if (v instanceof Typed) { t = v.t; x = v.v; }
    else if (v === null || v === undefined) t = T.NULL;
    else if (typeof v === "boolean") t = T.BOOL;
    else if (typeof v === "bigint") t = T.LONG;
    else if (typeof v === "number") t = Number.isInteger(v) && v >= -2147483648 && v <= 2147483647 ? T.INT : T.DOUBLE;
    else if (v instanceof Callback) t = T.CLOSURE;
    else { t = T.STRING; x = String(v); }
    let p = 0;
    if (t === T.STRING || t === T.ERROR) {
      const b = enc.encode(String(x));
      p = ex.wc_js_malloc(b.length + 1);
      u8().set(b, p); u8()[p + b.length] = 0;
    }
    const d = mem();
    d.setInt32(at, t, true);
    d.setBigInt64(at + 8, 0n, true);
    switch (t) {
      case T.INT: d.setInt32(at + 8, x | 0, true); break;
      case T.LONG: d.setBigInt64(at + 8, BigInt.asIntN(64, BigInt(typeof x === "number" ? Math.trunc(x) : x)), true); break;
      case T.DOUBLE: d.setFloat64(at + 8, Number(x), true); break;
      case T.FLOAT: d.setFloat32(at + 8, Number(x), true); break;
      case T.BOOL: d.setInt32(at + 8, x ? 1 : 0, true); break;
      case T.STRING: case T.ERROR: d.setUint32(at + 8, p, true); break;
      case T.CLOSURE: d.setInt32(at + 8, x.handle, true); break;
    }
  }

  // wasm -> JS: waves_js.bridge_call(name, argc, argv, ret) -> 0 ok / 1 error. A JS exception
  // never goes back into wasm: it becomes status 1 + message, raised as a catchable exception.
  function bridgeCall(nameAt, argc, argv, ret) {
    const name = readStr(nameAt);
    const args = [];
    for (let i = 0; i < argc; i++) args.push(decodeVal(argv + 16 * i)); // all decoded before any call
    try {
      const f = libFns.get(name);
      if (!f) throw new Error("bridge fn not found: " + name + " (no web.js defines it)");
      encodeVal(ret, f.apply(null, args));
      return 0;
    } catch (e) {
      encodeVal(ret, new Typed(T.ERROR, e instanceof WavesError ? e.message : String((e && e.message) || e)));
      return 1;
    }
  }

  // JS -> wasm: calls a Waves closure. The scope's mark is taken BEFORE the arguments exist, and
  // released (with everything the call pinned for us) after the result is decoded. `top`: nothing
  // on the wasm side waits for this call (a frame, an event): an exception the closure doesn't
  // catch is printed like an uncaught one and ends the program.
  function callIntoWasm(cb, args, top) {
    if (finished) return null;
    const m = ex.wc_js_mark();
    let argv = 0, ret = 0, st;
    try {
      ret = ex.wc_js_malloc(16);
      argv = args.length ? ex.wc_js_malloc(16 * args.length) : 0;
      for (let i = 0; i < args.length; i++) encodeVal(argv + 16 * i, args[i]);
      const sp0 = ex.__stack_pointer ? ex.__stack_pointer.value : 0;
      st = ex.wc_js_call_closure(cb.handle, args.length, argv, m, ret, top ? 1 : 0);
      // WC_WASM_SP_CHECK=1 builds export the shadow-stack pointer: a call must leave it where it
      // was, a closure that threw (caught inside wc_js_call_closure) included.
      if (ex.__stack_pointer && ex.__stack_pointer.value !== sp0) {
        errWrite("\n[WaveCore AOT] Fatal error: a call from JS didn't restore the stack pointer (0x" +
          (sp0 >>> 0).toString(16) + " before, 0x" + (ex.__stack_pointer.value >>> 0).toString(16) +
          " after; WC_WASM_SP_CHECK)\n");
        terminate(134); return null;
      }
      const v = st === 0 || st === 1 ? decodeVal(ret) : null;
      if (st === 0) { if (v instanceof Callback) keepCallback(v); if (top) ex.wc_wasm_flush(); return v; }
      if (st === 2) throw new WavesError("this callback was already released (a library that calls a callback " +
        "after the call that passed it returned must waves.keep(cb) it)");
      if (top) { terminate(1); return null; }
      throw new WavesError(String(v));
    } catch (e) {
      if (top && !(e instanceof WavesError)) { fatal(e); return null; }
      throw e;
    } finally {
      // the argument strings: copied into GC strings by the callee already
      if (argv && !finished) {
        for (let i = 0; i < args.length; i++)
          if (mem().getInt32(argv + 16 * i, true) === T.STRING) ex.wc_js_free(mem().getUint32(argv + 16 * i + 8, true));
        ex.wc_js_free(argv);
      }
      if (ret && !finished) ex.wc_js_free(ret);
      if (!finished) ex.wc_js_release(m);
    }
  }

  // What a library's web.js gets: `waves`.
  function libApi(libName) {
    return {
      name: libName,
      isNode, isDeno, isBrowser,
      fn(name, f) { libFns.set(name, f); },
      // typed results, where a plain JS number/value would be ambiguous
      int: (v) => new Typed(T.INT, v), long: (v) => new Typed(T.LONG, v),
      double: (v) => new Typed(T.DOUBLE, v), float: (v) => new Typed(T.FLOAT, v),
      bool: (v) => new Typed(T.BOOL, !!v), string: (v) => new Typed(T.STRING, String(v)),
      isCallback: (v) => v instanceof Callback,
      // a Waves closure the library was given, called now: from inside one of its own functions
      // (its error then propagates as a JS exception), or `callTop` from an event/frame/timer
      call: (cb, ...args) => callIntoWasm(cb, args, false),
      callTop: (cb, ...args) => callIntoWasm(cb, args, true),
      // the library is done with a closure it was given (replaced handler, stopped loop, ...)
      // a callback argument the library calls later (a frame loop, a handler, a timer): kept until
      // release(cb); otherwise it is released when the call that passed it returns
      keep(cb) { if (cb instanceof Callback && ex && !finished && ex.wc_js_keep(cb.handle)) keepCallback(cb); return cb; },
      release(cb) {
        if (!(cb instanceof Callback)) return;
        if (dropped) dropped.unregister(cb);
        if (ex && !finished) ex.wc_js_unpin(cb.handle);
      },
      // while held, the program keeps running after main() returns (a frame loop, a timer)
      hold() { holds++; },
      unhold() { if (holds > 0 && --holds === 0 && !inMain && !finished) setTimeout(() => { if (holds === 0) finish(mainExitCode); }, 0); },
      onStop(f) { stopHooks.push(f); },
      sleepMs,
      error(msg) { return new WavesError(msg); },
      exit(code) { terminate(code | 0); },
      // leak hunting: scoped pins in flight (0 between calls) and callbacks JS still holds
      stats() { return ex && !finished ? { pins: ex.wc_js_mark(), handles: ex.wc_js_handles_live() } : { pins: 0, handles: 0 }; },
    };
  }
  function __wavesLib(name, init) { init(libApi(name)); }
  /*__WAVES_WEB_LIBS__*/

  // ── running it ────────────────────────────────────────────────────────────────────────────
  function errWrite(s) { host.write(2, enc.encode(s)); }
  function stopAll() { for (const f of stopHooks.splice(0)) { try { f(); } catch (e) {} } }
  function finish(code) {
    if (finished) return;
    finished = true;
    stopAll();
    if (isBrowser) {
      const el = document.getElementById("waves-console");
      if (el && code !== 0) el.textContent += "\n[exited with code " + code + "]\n";
      return;
    }
    host.exit(code);
  }
  function terminate(code) { if (ex && !finished) { try { ex.wc_wasm_flush(); } catch (e) {} } finish(code); }
  // A trap or a host error: wasm can't continue. The program's buffered output first, then the
  // same report a native build's crash handler gives.
  function fatal(e) {
    if (e instanceof WavesExit) { finish(e.code); return; }
    if (finished) return;
    const msg = String((e && e.message) || e);
    const overflow = (e instanceof RangeError && /call stack/i.test(msg)) || /too much recursion/i.test(msg);
    if (overflow && ex) {
      try { ex.wc_stack_overflow_report(); } catch (e2) { if (e2 instanceof WavesExit) { finish(e2.code); return; } }
    }
    try { ex && ex.wc_wasm_flush(); } catch (e2) {}
    if (overflow) { errWrite("\n[WaveCore AOT] Fatal error: stack overflow (unbounded recursion?)\n"); finish(139); return; }
    if (e instanceof WebAssembly.RuntimeError) {
      errWrite("\n[WaveCore AOT] Fatal error: " + msg + "\n");
      if (host.env.some((v) => /^WC_GC_POISON=./.test(v) && v !== "WC_GC_POISON=0"))
        errWrite("  Hint: WC_GC_POISON is on -- probably a freed object still in use (a missed GC root)\n");
      try { ex && ex.wc_wasm_trace(); } catch (e2) {}
      finish(/out of bounds/.test(msg) ? 139 : /unreachable/.test(msg) ? 132 : /divi|overflow/.test(msg) ? 136 : 134);
      return;
    }
    errWrite("\n[waves] " + String((e && e.stack) || e) + "\n");
    finish(1);
  }

  // Standard wasm exception handling (try_table/exnref) is what every Waves wasm module needs and
  // the newest of what it uses: a tiny module with one try_table, to say so plainly instead of
  // failing with a CompileError.
  const EH_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0,
    10, 13, 1, 11, 0, 2, 64, 31, 64, 1, 2, 0, 11, 11, 11]);
  function tooOld() {
    const msg = "This browser/Node.js is too old to run Waves wasm programs: needs WebAssembly exception " +
      "handling (Chrome/Edge 137+, Firefox 131+, Safari 18.4+, Node.js 25+, Deno 2.4+)";
    if (isBrowser) { const el = document.getElementById("waves-console"); if (el) el.textContent = msg + "\n"; }
    errWrite(msg + "\n");
    finish(1);
  }

  function wasmBytes() {
    if (WASM_INLINE.indexOf("__WAVES_") !== 0) {
      const s = atob(WASM_INLINE), b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      return b;
    }
    if (isNode) return require("node:fs").readFileSync(require("node:path").join(__dirname, WASM_FILE));
    if (isDeno) return Deno.readFileSync(new URL(WASM_FILE, Deno.mainModule));
    throw new Error("no module to run (open the .html page)");
  }

  async function run() {
    let ok = false;
    try { ok = WebAssembly.validate(EH_PROBE); } catch (e) {}
    if (!ok) { tooOld(); return; }
    let module;
    try { module = await WebAssembly.compile(wasmBytes()); }
    catch (e) { errWrite("[waves] can't load " + WASM_FILE + ": " + String((e && e.message) || e) + "\n"); finish(1); return; }
    const imports = { wasi_snapshot_preview1: wasiImports(module) };
    if (WebAssembly.Module.imports(module).some((i) => i.module === "waves_js")) imports.waves_js = { bridge_call: bridgeCall };
    instance = await WebAssembly.instantiate(module, imports);
    ex = instance.exports;
    memory = ex.memory;
    inMain = true;
    // wasi-libc's _start returns normally for exit code 0 (proc_exit only for others)
    try { ex._start(); inMain = false; if (holds > 0) mainExitCode = 0; else finish(0); }
    catch (e) {
      inMain = false;
      if (e instanceof WavesSuspend) return; // the program goes on in its callbacks
      fatal(e);
    }
  }
  run().catch(fatal);
})();

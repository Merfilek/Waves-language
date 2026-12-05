// Canvas on wasm32: the JS side (see main.waves for the API). `waves` is the library API the
// JS loader hands every web.js (WaveCore's wasm/loader.js).
const NAMES = ["CanvasOpen", "CanvasWidth", "CanvasHeight", "CanvasClear", "CanvasSetColor",
    "CanvasFillRect", "CanvasStrokeRect", "CanvasFillCircle", "CanvasLine", "CanvasText",
    "CanvasKeyDown", "CanvasKeyPressed", "CanvasMouseX", "CanvasMouseY", "CanvasMouseDown",
    "CanvasMousePressed", "CanvasRun", "CanvasStop", "CanvasAfter"];

if (!waves.isBrowser) {
    for (const n of NAMES)
        waves.fn(n, () => { throw waves.error("Canvas needs a browser: open the program's .html page"); });
} else {
    let cv = null, ctx = null;
    const down = new Set(), pressed = new Set(), mDown = new Set(), mPressed = new Set();
    let mx = 0, my = 0;
    let frame = null, raf = 0, last = 0;
    const timers = new Map(); // setTimeout id -> callback

    const keyName = (k) => (k === " " ? "Space" : k.length === 1 ? k.toLowerCase() : k);
    const color = (r, g, b, a) => `rgba(${r | 0},${g | 0},${b | 0},${Math.max(0, Math.min(255, a)) / 255})`;

    function open(w, h, title) {
        if (!cv) {
            cv = document.createElement("canvas");
            cv.tabIndex = 0;
            const con = document.getElementById("waves-console");
            document.body.insertBefore(cv, con || null);
            window.addEventListener("keydown", (e) => {
                const k = keyName(e.key);
                if (!down.has(k)) pressed.add(k);
                down.add(k);
                if (k.startsWith("Arrow") || k === "Space") e.preventDefault(); // no page scrolling
            });
            window.addEventListener("keyup", (e) => down.delete(keyName(e.key)));
            window.addEventListener("blur", () => { down.clear(); mDown.clear(); });
            const pos = (e) => {
                const r = cv.getBoundingClientRect();
                mx = (e.clientX - r.left) * (cv.width / r.width);
                my = (e.clientY - r.top) * (cv.height / r.height);
            };
            cv.addEventListener("mousemove", pos);
            cv.addEventListener("mousedown", (e) => { pos(e); if (!mDown.has(e.button)) mPressed.add(e.button); mDown.add(e.button); cv.focus(); });
            window.addEventListener("mouseup", (e) => mDown.delete(e.button));
            cv.addEventListener("contextmenu", (e) => e.preventDefault());
        }
        cv.width = Math.max(1, w | 0);
        cv.height = Math.max(1, h | 0);
        if (title) document.title = title;
        ctx = cv.getContext("2d");
        ctx.fillStyle = ctx.strokeStyle = "rgb(255,255,255)";
        ctx.textBaseline = "top";
        cv.focus();
    }
    const c = () => { if (!ctx) open(640, 480, ""); return ctx; };

    function stop() {
        if (!frame) return;
        waves.release(frame);
        frame = null;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        waves.unhold();
    }
    function tick(t) {
        raf = 0;
        if (!frame) return;
        const dt = last ? Math.min(0.25, (t - last) / 1000) : 1 / 60;
        last = t;
        waves.callTop(frame, waves.double(dt)); // an uncaught exception ends the program (stop() runs)
        pressed.clear();
        mPressed.clear();
        if (frame && !raf) raf = requestAnimationFrame(tick);
    }

    waves.fn("CanvasOpen", (w, h, title) => { open(w, h, title); return null; });
    waves.fn("CanvasWidth", () => waves.int(c().canvas.width));
    waves.fn("CanvasHeight", () => waves.int(c().canvas.height));
    waves.fn("CanvasClear", (r, g, b) => {
        const x = c(), keep = x.fillStyle;
        x.fillStyle = color(r, g, b, 255);
        x.fillRect(0, 0, x.canvas.width, x.canvas.height);
        x.fillStyle = keep;
        return null;
    });
    waves.fn("CanvasSetColor", (r, g, b, a) => { const x = c(); x.fillStyle = x.strokeStyle = color(r, g, b, a); return null; });
    waves.fn("CanvasFillRect", (x0, y0, w, h) => { c().fillRect(x0, y0, w, h); return null; });
    waves.fn("CanvasStrokeRect", (x0, y0, w, h, lw) => { const x = c(); x.lineWidth = lw; x.strokeRect(x0, y0, w, h); return null; });
    waves.fn("CanvasFillCircle", (x0, y0, r) => {
        const x = c();
        x.beginPath();
        x.arc(x0, y0, Math.max(0, r), 0, 2 * Math.PI);
        x.fill();
        return null;
    });
    waves.fn("CanvasLine", (x1, y1, x2, y2, lw) => {
        const x = c();
        x.lineWidth = lw;
        x.beginPath();
        x.moveTo(x1, y1);
        x.lineTo(x2, y2);
        x.stroke();
        return null;
    });
    waves.fn("CanvasText", (s, x0, y0, size) => { const x = c(); x.font = `${size}px sans-serif`; x.fillText(String(s), x0, y0); return null; });

    waves.fn("CanvasKeyDown", (k) => waves.bool(down.has(keyName(String(k)))));
    waves.fn("CanvasKeyPressed", (k) => waves.bool(pressed.has(keyName(String(k)))));
    waves.fn("CanvasMouseX", () => waves.double(mx));
    waves.fn("CanvasMouseY", () => waves.double(my));
    waves.fn("CanvasMouseDown", (b) => waves.bool(mDown.has(b | 0)));
    waves.fn("CanvasMousePressed", (b) => waves.bool(mPressed.has(b | 0)));

    waves.fn("CanvasRun", (cb) => {
        if (!waves.isCallback(cb)) throw waves.error("Canvas.Run needs a function");
        c();
        if (frame) waves.release(frame); // replaced: the old closure is free to go
        else waves.hold();               // the program stays alive after main() for the loop
        frame = waves.keep(cb);          // called every frame from now on, not just during Run
        last = 0;
        if (!raf) raf = requestAnimationFrame(tick);
        return null;
    });
    waves.fn("CanvasStop", () => { stop(); return null; });
    waves.fn("CanvasAfter", (seconds, cb) => {
        if (!waves.isCallback(cb)) throw waves.error("Canvas.After needs a function");
        waves.keep(cb);
        waves.hold();
        const id = setTimeout(() => {
            timers.delete(id);
            waves.callTop(cb);
            waves.release(cb);
            waves.unhold();
        }, Math.max(0, Number(seconds) * 1000));
        timers.set(id, cb);
        return null;
    });
    waves.onStop(() => {
        stop();
        for (const [id, cb] of timers) { clearTimeout(id); waves.release(cb); }
        timers.clear();
    });
}

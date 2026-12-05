// Time on wasm32: what Helper.cpp does natively, for the JS loader's bridge (see WaveCore's
// wasm/loader.js -- `waves` is the library API it hands every web.js).

// Blocks for real under Node.js and Deno. A browser page can't block without freezing (no input,
// no drawing) until it returns, so there it's a catchable error pointing at the non-blocking way.
waves.fn("Wait", (seconds) => {
    if (!waves.sleepMs(Number(seconds) * 1000))
        throw waves.error("Time.wait can't block in a browser (the page would freeze); " +
                          "use Canvas.Run's dt, or Canvas.After(seconds, callback)");
    return null;
});

// Seconds since a fixed point of this run (never jumps; only differences matter).
waves.fn("Monotonic", () => waves.double(performance.now() / 1000));

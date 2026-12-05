// Random on wasm32: what Helper.cpp does natively, for the JS loader's bridge (see WaveCore's
// wasm/loader.js -- `waves` is the library API it hands every web.js).

// A uniform int in [min, max], both ends included (std::uniform_int_distribution's range).
waves.fn("RandomInt", (min, max) => {
    const lo = Math.ceil(Number(min)), hi = Math.floor(Number(max));
    if (hi < lo) return waves.int(lo);
    return waves.int(lo + Math.floor(Math.random() * (hi - lo + 1)));
});

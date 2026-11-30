#include "WavesBridge.h"
#include <cstdint>

extern "C" {
    // Defined by the host engine, not by this library: WaveCore's wc_runtime.c
    // (compiler/typed_array_infer.hpp's sibling file) and WaveVM's
    // bridge_exports.cpp each define these same names with the same signatures,
    // so the dynamic linker resolves whichever one actually loaded this library --
    // this file never needs to know which engine it's running under.
    uint64_t wc_gc_stat_collections(void);
    double   wc_gc_stat_time_ms(void);
    uint64_t wc_gc_stat_freed(void);
    int64_t  wc_gc_stat_live_objects(void);
    void     wc_gc_collect(void);

    WavesValue waves_GCLiveObjects(int argc, WavesValue* argv)
    {
        (void)argc; (void)argv;
        return waves_makeLong(wc_gc_stat_live_objects());
    }

    WavesValue waves_GCCollections(int argc, WavesValue* argv)
    {
        (void)argc; (void)argv;
        return waves_makeLong((int64_t)wc_gc_stat_collections());
    }

    WavesValue waves_GCTimeSpentMs(int argc, WavesValue* argv)
    {
        (void)argc; (void)argv;
        return waves_makeDouble(wc_gc_stat_time_ms());
    }

    WavesValue waves_GCFreed(int argc, WavesValue* argv)
    {
        (void)argc; (void)argv;
        return waves_makeLong((int64_t)wc_gc_stat_freed());
    }

    WavesValue waves_GCCollect(int argc, WavesValue* argv)
    {
        (void)argc; (void)argv;
        wc_gc_collect();
        return waves_makeNull();
    }
}

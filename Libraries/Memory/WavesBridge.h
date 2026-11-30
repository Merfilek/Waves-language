// WavesBridge.h - C-compatible bridge interface for Waves Language
// Copy this file to your library directory and include it in your C++ bridge code.
#ifndef WAVES_BRIDGE_H
#define WAVES_BRIDGE_H

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#ifdef __cplusplus
extern "C" {
#endif

#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>   /* malloc: waves_makeStringOwned */
#include <string.h>   /* strlen, memcpy */

// The engine (wavm, or a WaveCore-compiled program) DEFINES the host services declared below
// (waves_shared, waves_callbacks, waves_array_*, waves_object_*); a library only refers to them,
// and they are bound when the engine loads it. Weak references on ELF/Mach-O, so a library build
// that rejects undefined symbols (`waves lib build` links with -Wl,--no-undefined, to catch a
// missing -lfoo) still links -- it used to fail for every library that used them.
#if !defined(_WIN32) && (defined(__GNUC__) || defined(__clang__))
#define WAVES_HOST_SYMBOL __attribute__((weak))
#else
#define WAVES_HOST_SYMBOL
#endif

// Windows has no "symbol from whichever program loads me": an import library bakes in one exe's
// file name (wavm.exe), so a library failed to load -- or bound to a second copy of the VM --
// under any other host name, e.g. a `waves pack`ed program. Every host service is an exported
// variable of the host exe, so each one is looked up by name in the process's own main module,
// once per translation unit, the first time it's used. No import library needed.
#if defined(_WIN32)
#define WAVES_HOST_ACCESSOR(T, name)                                                    \
    static inline T* waves__host_##name(void) {                                         \
        static T* p = 0;                                                                \
        if (!p) p = (T*)(void*)GetProcAddress(GetModuleHandleW(NULL), #name);           \
        return p;                                                                       \
    }
#endif

// ── Value Type Enum ───────────────────────────────────────────────────────────
typedef enum {
    WAVES_NULL      = 0,
    WAVES_INT       = 1,
    WAVES_LONG      = 2,
    WAVES_DOUBLE    = 3,
    WAVES_BOOL      = 4,
    WAVES_STRING    = 5,
    WAVES_ARRAY     = 6,
    WAVES_OBJECT    = 7,
    WAVES_ERROR     = 8,
    WAVES_CHAR      = 9,
    WAVES_FLOAT     = 10,
} WavesValueType;

// ── Opaque handles for complex types ─────────────────────────────────────────
typedef struct WavesArrayHandle  WavesArrayHandle;
typedef struct WavesObjectHandle WavesObjectHandle;

// ── Value Structure ───────────────────────────────────────────────────────────
typedef struct {
    WavesValueType type;
    union {
        int32_t           intVal;
        int64_t           longVal;
        double            doubleVal;
        float             floatVal;
        int32_t           boolVal;
        char              charVal;
        const char*       stringVal;    // Points to VM-managed memory
        WavesArrayHandle* arrayVal;     // Opaque array handle
        WavesObjectHandle* objectVal;   // Opaque object handle
        const char*       errorMsg;     // Error message
    } data;
} WavesValue;

// ── Shared variable registry ──────────────────────────────────────────────────
// Allows C++ and Waves to share variables by name
typedef struct {
    void (*set)(const char* name, WavesValue value);
    WavesValue (*get)(const char* name);
    int (*has)(const char* name);
} WavesSharedVars;

#if defined(_WIN32)
WAVES_HOST_ACCESSOR(WavesSharedVars*, waves_shared)
#define waves_shared (*waves__host_waves_shared())
#else
extern WAVES_HOST_SYMBOL WavesSharedVars* waves_shared;
#endif

// ── Callback registry ─────────────────────────────────────────────────────────
// Call Waves functions from C++
typedef WavesValue (*WavesCallback)(int argc, WavesValue* argv);

typedef struct {
    void (*register_cb)(const char* name, WavesCallback cb);
    WavesValue (*invoke)(const char* name, int argc, WavesValue* argv);
    int (*has)(const char* name);
} WavesCallbacks;

#if defined(_WIN32)
WAVES_HOST_ACCESSOR(WavesCallbacks*, waves_callbacks)
#define waves_callbacks (*waves__host_waves_callbacks())
#else
extern WAVES_HOST_SYMBOL WavesCallbacks* waves_callbacks;
#endif

// ── Make functions ────────────────────────────────────────────────────────────

static inline WavesValue waves_makeNull() {
    WavesValue v = {};
    v.type = WAVES_NULL;
    return v;
}

static inline WavesValue waves_makeInt(int32_t val) {
    WavesValue v = {};
    v.type = WAVES_INT;
    v.data.intVal = val;
    return v;
}

static inline WavesValue waves_makeLong(int64_t val) {
    WavesValue v = {};
    v.type = WAVES_LONG;
    v.data.longVal = val;
    return v;
}

static inline WavesValue waves_makeDouble(double val) {
    WavesValue v = {};
    v.type = WAVES_DOUBLE;
    v.data.doubleVal = val;
    return v;
}

static inline WavesValue waves_makeFloat(float val) {
    WavesValue v = {};
    v.type = WAVES_FLOAT;
    v.data.floatVal = val;
    return v;
}

static inline WavesValue waves_makeBool(int val) {
    WavesValue v = {};
    v.type = WAVES_BOOL;
    v.data.boolVal = val ? 1 : 0;
    return v;
}

static inline WavesValue waves_makeChar(char val) {
    WavesValue v = {};
    v.type = WAVES_CHAR;
    v.data.charVal = val;
    return v;
}

// waves_makeString does NOT copy `val`: the pointer must stay valid until the VM has read the
// returned value. Fine for string literals; NOT for a local std::string's .c_str() (it's freed as
// your function returns) -- use waves_makeStringOwned for that.
static inline WavesValue waves_makeString(const char* val) {
    WavesValue v = {};
    v.type = WAVES_STRING;
    v.data.stringVal = val;
    return v;
}

// Like waves_makeString, but takes its own heap copy (via strdup) first, so it's
// always safe regardless of what happens to `val` after this call returns — the
// one you need for `return waves_makeStringOwned(myString.c_str());` or any other
// locally-built string. The copy is intentionally never freed on your side: the
// VM interns its own copy when it reads the value, same trade-off Waves' own
// string handling already makes everywhere else (see WaveCore's wc_intern) —
// one small one-time allocation per call, not worth tracking down and freeing.
static inline WavesValue waves_makeStringOwned(const char* val) {
    WavesValue v = {};
    v.type = WAVES_STRING;
    if (val) {
        // Plain malloc+memcpy rather than strdup: strdup is POSIX, not ISO C, so
        // it isn't guaranteed to be declared under a strict -std=c11 build without
        // the consuming file defining its own feature-test macros first — this
        // avoids forcing that requirement on every file that includes this header.
        size_t len = strlen(val);
        char* copy = (char*)malloc(len + 1);
        if (copy) memcpy(copy, val, len + 1);
        v.data.stringVal = copy;
    } else {
        v.data.stringVal = NULL;
    }
    return v;
}

static inline WavesValue waves_makeError(const char* message) {
    WavesValue v = {};
    v.type = WAVES_ERROR;
    v.data.errorMsg = message;
    return v;
}

// ── Array functions ───────────────────────────────────────────────────────────

// These are implemented by the VM and set at startup
#if defined(_WIN32)
typedef WavesValue (*WavesArrayCreateFn)(int capacity);
WAVES_HOST_ACCESSOR(WavesArrayCreateFn, waves_array_create)
#define waves_array_create (*waves__host_waves_array_create())
#else
extern WAVES_HOST_SYMBOL WavesValue (*waves_array_create)(int capacity);
#endif
#if defined(_WIN32)
typedef void (*WavesArrayPushFn)(WavesValue arr, WavesValue element);
WAVES_HOST_ACCESSOR(WavesArrayPushFn, waves_array_push)
#define waves_array_push (*waves__host_waves_array_push())
#else
extern WAVES_HOST_SYMBOL void       (*waves_array_push)(WavesValue arr, WavesValue element);
#endif
#if defined(_WIN32)
typedef WavesValue (*WavesArrayGetFn)(WavesValue arr, int index);
WAVES_HOST_ACCESSOR(WavesArrayGetFn, waves_array_get)
#define waves_array_get (*waves__host_waves_array_get())
#else
extern WAVES_HOST_SYMBOL WavesValue (*waves_array_get)(WavesValue arr, int index);
#endif
#if defined(_WIN32)
typedef void (*WavesArraySetFn)(WavesValue arr, int index, WavesValue value);
WAVES_HOST_ACCESSOR(WavesArraySetFn, waves_array_set)
#define waves_array_set (*waves__host_waves_array_set())
#else
extern WAVES_HOST_SYMBOL void       (*waves_array_set)(WavesValue arr, int index, WavesValue value);
#endif
#if defined(_WIN32)
typedef int (*WavesArrayLengthFn)(WavesValue arr);
WAVES_HOST_ACCESSOR(WavesArrayLengthFn, waves_array_length)
#define waves_array_length (*waves__host_waves_array_length())
#else
extern WAVES_HOST_SYMBOL int        (*waves_array_length)(WavesValue arr);
#endif

// ── Object functions ──────────────────────────────────────────────────────────

// These are implemented by the VM and set at startup
#if defined(_WIN32)
typedef WavesValue (*WavesObjectCreateFn)(const char* className);
WAVES_HOST_ACCESSOR(WavesObjectCreateFn, waves_object_create)
#define waves_object_create (*waves__host_waves_object_create())
#else
extern WAVES_HOST_SYMBOL WavesValue (*waves_object_create)(const char* className);
#endif
#if defined(_WIN32)
typedef void (*WavesObjectSetFieldFn)(WavesValue obj, const char* field, WavesValue value);
WAVES_HOST_ACCESSOR(WavesObjectSetFieldFn, waves_object_set_field)
#define waves_object_set_field (*waves__host_waves_object_set_field())
#else
extern WAVES_HOST_SYMBOL void       (*waves_object_set_field)(WavesValue obj, const char* field, WavesValue value);
#endif
#if defined(_WIN32)
typedef WavesValue (*WavesObjectGetFieldFn)(WavesValue obj, const char* field);
WAVES_HOST_ACCESSOR(WavesObjectGetFieldFn, waves_object_get_field)
#define waves_object_get_field (*waves__host_waves_object_get_field())
#else
extern WAVES_HOST_SYMBOL WavesValue (*waves_object_get_field)(WavesValue obj, const char* field);
#endif
#if defined(_WIN32)
typedef int (*WavesObjectHasFieldFn)(WavesValue obj, const char* field);
WAVES_HOST_ACCESSOR(WavesObjectHasFieldFn, waves_object_has_field)
#define waves_object_has_field (*waves__host_waves_object_has_field())
#else
extern WAVES_HOST_SYMBOL int        (*waves_object_has_field)(WavesValue obj, const char* field);
#endif
#if defined(_WIN32)
typedef const char* (*WavesObjectClassNameFn)(WavesValue obj);
WAVES_HOST_ACCESSOR(WavesObjectClassNameFn, waves_object_class_name)
#define waves_object_class_name (*waves__host_waves_object_class_name())
#else
extern WAVES_HOST_SYMBOL const char* (*waves_object_class_name)(WavesValue obj);
#endif

// ── Keeping Wave arrays/objects alive in native memory ───────────────────────

// The garbage collector only sees Wave's own variables, never a library's memory. An array or
// object a library keeps AFTER the call returns -- in a std::vector, a map, a struct, a global --
// must be pinned while it's kept there and unpinned once it isn't; otherwise the collector frees
// it while the library still points at it. Call waves_keep(v) when storing a value and
// waves_release(v) when dropping it (removing, overwriting, clearing, destroying the container).
// Pins nest: a value stored twice needs two releases. Both are safe for ANY value -- scalars and
// strings need no pin and are ignored (strings handed to a library are never freed) -- and do
// nothing on an older host that doesn't have the pin API.
#if defined(_WIN32)
typedef void (*WavesPinFn)(WavesValue v);
WAVES_HOST_ACCESSOR(WavesPinFn, waves_pin)
WAVES_HOST_ACCESSOR(WavesPinFn, waves_unpin)
static inline void waves_keep(WavesValue v) {
    if (v.type != WAVES_ARRAY && v.type != WAVES_OBJECT) return;
    WavesPinFn* f = waves__host_waves_pin();
    if (f && *f) (*f)(v);
}
static inline void waves_release(WavesValue v) {
    if (v.type != WAVES_ARRAY && v.type != WAVES_OBJECT) return;
    WavesPinFn* f = waves__host_waves_unpin();
    if (f && *f) (*f)(v);
}
#else
// Weak even where WAVES_HOST_SYMBOL isn't (an older copy of this header): on a host without the
// pin API they are then simply NULL, and waves_keep/waves_release skip the call.
#if defined(__GNUC__) || defined(__clang__)
extern __attribute__((weak)) void (*waves_pin)(WavesValue v);
extern __attribute__((weak)) void (*waves_unpin)(WavesValue v);
#else
extern void (*waves_pin)(WavesValue v);
extern void (*waves_unpin)(WavesValue v);
#endif
static inline void waves_keep(WavesValue v) {
    if (v.type != WAVES_ARRAY && v.type != WAVES_OBJECT) return;
    if (&waves_pin && waves_pin) waves_pin(v);
}
static inline void waves_release(WavesValue v) {
    if (v.type != WAVES_ARRAY && v.type != WAVES_OBJECT) return;
    if (&waves_unpin && waves_unpin) waves_unpin(v);
}
#endif

// ── Get functions (with type checking) ───────────────────────────────────────

static inline int32_t waves_getInt(WavesValue v) {
    if (v.type == WAVES_INT)    return v.data.intVal;
    if (v.type == WAVES_DOUBLE) return (int32_t)v.data.doubleVal;
    if (v.type == WAVES_FLOAT)  return (int32_t)v.data.floatVal;
    if (v.type == WAVES_LONG)   return (int32_t)v.data.longVal;
    return 0;
}

static inline int64_t waves_getLong(WavesValue v) {
    if (v.type == WAVES_LONG)   return v.data.longVal;
    if (v.type == WAVES_INT)    return (int64_t)v.data.intVal;
    if (v.type == WAVES_DOUBLE) return (int64_t)v.data.doubleVal;
    return 0;
}

static inline double waves_getDouble(WavesValue v) {
    if (v.type == WAVES_DOUBLE) return v.data.doubleVal;
    if (v.type == WAVES_FLOAT)  return (double)v.data.floatVal;
    if (v.type == WAVES_INT)    return (double)v.data.intVal;
    if (v.type == WAVES_LONG)   return (double)v.data.longVal;
    return 0.0;
}

static inline float waves_getFloat(WavesValue v) {
    if (v.type == WAVES_FLOAT)  return v.data.floatVal;
    if (v.type == WAVES_DOUBLE) return (float)v.data.doubleVal;
    if (v.type == WAVES_INT)    return (float)v.data.intVal;
    return 0.0f;
}

static inline int waves_getBool(WavesValue v) {
    if (v.type == WAVES_BOOL) return v.data.boolVal;
    if (v.type == WAVES_INT)  return v.data.intVal != 0;
    if (v.type == WAVES_NULL) return 0;
    return 1;
}

static inline char waves_getChar(WavesValue v) {
    if (v.type == WAVES_CHAR)   return v.data.charVal;
    if (v.type == WAVES_STRING && v.data.stringVal) return v.data.stringVal[0];
    return '\0';
}

static inline const char* waves_getString(WavesValue v) {
    if (v.type == WAVES_STRING) return v.data.stringVal;
    if (v.type == WAVES_ERROR)  return v.data.errorMsg;
    return "";
}

// ── Type checking ─────────────────────────────────────────────────────────────

static inline int waves_isNull(WavesValue v)   { return v.type == WAVES_NULL; }
static inline int waves_isInt(WavesValue v)    { return v.type == WAVES_INT; }
static inline int waves_isLong(WavesValue v)   { return v.type == WAVES_LONG; }
static inline int waves_isDouble(WavesValue v) { return v.type == WAVES_DOUBLE; }
static inline int waves_isFloat(WavesValue v)  { return v.type == WAVES_FLOAT; }
static inline int waves_isBool(WavesValue v)   { return v.type == WAVES_BOOL; }
static inline int waves_isChar(WavesValue v)   { return v.type == WAVES_CHAR; }
static inline int waves_isString(WavesValue v) { return v.type == WAVES_STRING; }
static inline int waves_isArray(WavesValue v)  { return v.type == WAVES_ARRAY; }
static inline int waves_isObject(WavesValue v) { return v.type == WAVES_OBJECT; }
static inline int waves_isError(WavesValue v)  { return v.type == WAVES_ERROR; }
static inline int waves_isNumeric(WavesValue v) {
    return v.type == WAVES_INT || v.type == WAVES_LONG ||
           v.type == WAVES_DOUBLE || v.type == WAVES_FLOAT;
}

// ── Convenience macros ────────────────────────────────────────────────────────

// Check arg count and return null if not enough
#define WAVES_REQUIRE_ARGS(argc, n) \
    if ((argc) < (n)) return waves_makeError("Not enough arguments: expected " #n)

// Check arg type
#define WAVES_REQUIRE_TYPE(argv, i, t) \
    if ((argv)[i].type != (t)) return waves_makeError("Wrong argument type at index " #i)

// Safe array access
#define WAVES_ARG_INT(argv, i)    waves_getInt((argv)[i])
#define WAVES_ARG_DOUBLE(argv, i) waves_getDouble((argv)[i])
#define WAVES_ARG_FLOAT(argv, i)  waves_getFloat((argv)[i])
#define WAVES_ARG_BOOL(argv, i)   waves_getBool((argv)[i])
#define WAVES_ARG_STRING(argv, i) waves_getString((argv)[i])
#define WAVES_ARG_CHAR(argv, i)   waves_getChar((argv)[i])

#ifdef __cplusplus
}
#endif

#endif // WAVES_BRIDGE_H
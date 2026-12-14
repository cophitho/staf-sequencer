/* Test DLL for the C/C++ DLL adapter tests (ours). Mirrors NI's "Passing Structs to Code Modules - C" idea:
   copy a struct by reference and by value, packed on an 8-byte boundary. */
#ifndef SQ_STRUCTS_H
#define SQ_STRUCTS_H
#include <stdint.h>

#ifdef _WIN32
#define EXPORT __declspec(dllexport)
#else
#define EXPORT __attribute__((visibility("default")))
#endif

/* __cdecl is a Windows calling convention; elsewhere it is empty (the prototype keeps it for the adapter to parse). */
#if !defined(_WIN32) && !defined(__cdecl)
#define __cdecl
#endif

#define NAME_LEN 16

#ifdef __cplusplus
extern "C" {
#endif

#pragma pack(push, 8)
typedef struct {
    double d;
    int32_t i;
    uint8_t b;
    char name[NAME_LEN];
    int64_t big;
    float f;
    double xs[3];
} AllTypes;
#pragma pack(pop)

typedef struct Point { double x, y; } Point;

typedef enum { RANGE_LOW = 1, RANGE_MID = 10, RANGE_HIGH = 100 } Range;

EXPORT void CopyStructByRef(const AllTypes *in, AllTypes *out);
EXPORT AllTypes RoundTrip(AllTypes v);
EXPORT void __cdecl Bump(AllTypes *v);
EXPORT double Add(double a, double b);
EXPORT int32_t SumArray(const int32_t *xs, int32_t n);
EXPORT void FillArray(double *xs, int32_t n);
EXPORT void Scale(double *v, double k);
EXPORT int32_t Greet(const char *name, char *out, int32_t outLen);
EXPORT Point Midpoint(Point a, Point b);
EXPORT void *MakeCounter(void);
EXPORT int32_t CountUp(void *c);
EXPORT void FreeCounter(void *c);
EXPORT intptr_t PtrSized(intptr_t v);
EXPORT int32_t RangeValue(Range r);
EXPORT void Hang(void);
EXPORT void Crash(void);

#ifdef __cplusplus
}
#endif
#endif

#include "structs.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

void CopyStructByRef(const AllTypes *in, AllTypes *out) { *out = *in; }

AllTypes RoundTrip(AllTypes v) {
    v.d *= 2; v.i += 1; v.b = !v.b; v.big += 1; v.f *= 2;
    for (int k = 0; k < 3; k++) v.xs[k] += 1;
    strncat(v.name, "!", NAME_LEN - strlen(v.name) - 1);
    return v;
}

void Bump(AllTypes *v) { v->i += 100; v->d += 0.5; }
double Add(double a, double b) { return a + b; }
int32_t SumArray(const int32_t *xs, int32_t n) { int32_t s = 0; for (int k = 0; k < n; k++) s += xs[k]; return s; }
void FillArray(double *xs, int32_t n) { for (int k = 0; k < n; k++) xs[k] = k * 1.5; }
void Scale(double *v, double k) { *v *= k; }
int32_t Greet(const char *name, char *out, int32_t outLen) { return snprintf(out, outLen, "Hello, %s", name); }
Point Midpoint(Point a, Point b) { Point m = { (a.x + b.x) / 2, (a.y + b.y) / 2 }; return m; }
void *MakeCounter(void) { int32_t *c = calloc(1, sizeof(int32_t)); return c; }
int32_t CountUp(void *c) { return ++*(int32_t *)c; }
void FreeCounter(void *c) { free(c); }
intptr_t PtrSized(intptr_t v) { return v * 2; }
int32_t RangeValue(Range r) { return (int32_t)r; }
void Hang(void) { for (;;) usleep(50000); }
void Crash(void) { volatile int *p = (int *)0; *p = 1; }

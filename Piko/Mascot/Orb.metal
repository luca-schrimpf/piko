// Piko's orb body: a lit sphere with colour marbling inside it.
//
// Ported from the Orb component of Smooth UI by Eduardo Calvo.
// Copyright (c) 2024 Eduardo Calvo. Licensed under MIT: https://github.com/educlopez/smoothui/blob/main/LICENSE
// Contains the MurmurHash3 finalizer (Austin Appleby, public domain) and the
// OkLab transform matrices (Björn Ottosson, public domain).
//
// Differences from the WebGL original: runs as a SwiftUI colorEffect, so it is
// a [[stitchable]] function in point space with y pointing down; the edge
// feather comes from the caller (no fwidth here); no glow and no wobble,
// because the face sits on the silhouette.

#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

namespace orb {

constant float TAU = 6.28318530718;
constant float RAD = 0.86;   // sphere radius in uv units; matches the Swift side

inline uint hashU(uint x) {
    x ^= x >> 16; x *= 0x85EBCA6Bu;
    x ^= x >> 13; x *= 0xC2B2AE35u;
    x ^= x >> 16;
    return x;
}
inline uint hashU2(uint2 p) { return hashU(p.x * 0x9E3779B9u ^ hashU(p.y)); }
inline uint hashU3(uint3 p) { return hashU(p.x * 0x9E3779B9u ^ hashU(p.y) ^ hashU(p.z) * 0x27D4EB2Fu); }
inline float rand2(int2 p) { return float(hashU2(uint2(p + 4096)) >> 8) / 16777216.0; }
inline float rand3(int3 p) { return float(hashU3(uint3(p + 4096)) >> 8) / 16777216.0; }

inline float vnoise(float2 p) {
    int2 i = int2(floor(p));
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(rand2(i),             rand2(i + int2(1, 0)), u.x),
               mix(rand2(i + int2(0, 1)), rand2(i + int2(1, 1)), u.x), u.y);
}

inline float fbm(float2 p) {
    float s = 0.0, a = 0.5;
    for (int k = 0; k < 3; k++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
    return s / 0.875;
}

/// Each point walks its own circle, one full turn per loop, so the loop is seamless.
inline float2 flowField(float2 p, float phase) {
    float ang = TAU * vnoise(p + 11.3) + phase;
    float mag = 0.35 + 0.65 * vnoise(p + 27.9);
    return float2(cos(ang), sin(ang)) * mag;
}

inline float3 paletteLab(float t, float3 lab0, float3 lab1) {
    // balance 0.5 → exponent 1; contrast 1; chroma 1
    float x = clamp(0.5 + 0.5 * cos(TAU * t), 0.0, 1.0);
    float3 lab = mix(lab0, lab1, x);
    float ang = TAU * (t * 2.0 + 0.123);
    lab.yz += 0.17 * length(lab.yz) * float2(sin(ang), cos(ang * 1.37 + 1.1));
    float ch = length(lab.yz);
    if (ch > 0.33) { lab.yz *= 0.33 / ch; }
    return lab;
}

inline float3 oklabToLinear(float3 c) {
    float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
    float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
    float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
    float3 lms = float3(l_ * l_ * l_, m_ * m_ * m_, s_ * s_ * s_);
    return float3x3(float3( 4.0767416621, -1.2684380046, -0.0041960863),
                    float3(-3.3077115913,  2.6097574011, -0.7034186147),
                    float3( 0.2309699292, -0.3413193965,  1.7076147010)) * lms;
}

inline float3 linearToSrgb(float3 c) {
    c = clamp(c, 0.0, 1.0);
    float3 lo = c * 12.92;
    float3 hi = 1.055 * pow(max(c, 1e-5), float3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(0.0031308, c));
}

} // namespace orb

/// - size: the box in points. The sphere fills `RAD` of the half-extent.
/// - phase: 0…2π, one seamless loop.
/// - lab0/lab1: the two palette stops in OkLab.
/// - flow/turb: how far the two nested warps carry the field.
/// - feather: edge softness in uv units (≈1.5 device pixels).
/// - grain: film grain strength, 0 for small orbs.
[[ stitchable ]] half4 pikoOrb(float2 position, half4 color, float2 size, float phase,
                               float3 lab0, float3 lab1, float flow, float turb,
                               float feather, float grain) {
    using namespace orb;
    float2 uv = (position * 2.0 - size) / min(size.x, size.y);
    uv /= RAD;

    float r = length(uv);
    if (r > 1.0 + feather) { return half4(0); }

    float2 pd = uv / max(r, 1.0);
    float z = sqrt(max(1.0 - dot(pd, pd), 0.0));
    float3 n = float3(pd, z);

    // Domain warping: static fBm, all the motion comes from the looping flow field.
    const float refract = 0.25, scaleN = 1.45 / 3.0, shift = 0.23;
    float2 p0 = (pd - n.xy * refract) * scaleN;
    float2 p1 = p0 + flow * flowField(p0, phase);
    float2 p2 = p1 + turb * flowField(p1 * 1.7 + 5.2, phase);
    float t = mix(0.5, fbm(p2 + 3.7), 1.35) + shift;

    float3 lab = paletteLab(t, lab0, lab1);

    // Rim dispersion: the palette lookup shifts per channel toward the edge.
    float d = 0.8 * 0.05 * r * r;
    float3 base = float3(oklabToLinear(paletteLab(t - d, lab0, lab1)).r,
                         oklabToLinear(lab).g,
                         oklabToLinear(paletteLab(t + d, lab0, lab1)).b);
    base = max(base, 0.0);

    // Light from the upper left (y points down here).
    float3 L = normalize(float3(-0.6, -1.0, 0.65));
    float3 col = mix(base, float3(clamp(dot(n, L), 0.0, 1.0)), 0.05);

    // Internal scatter offset away from the highlight: a translucent body.
    float2 op = pd + L.xy * 0.45;
    col += 0.38 * exp(-dot(op, op) * 2.2) * base;

    float3 halfV = normalize(L + float3(0.0, 0.0, 1.0));
    col += pow(1.0 - n.z, 8.0) * 1.3
         + pow(max(dot(n, halfV), 0.0), 24.3) * 0.2;

    float3 outCol = linearToSrgb(col);
    float body = 1.0 - smoothstep(1.0 - feather, 1.0, r);

    int frame = int(phase / TAU * 24.0);
    outCol += (rand3(int3(int2(position * 2.0), frame)) - 0.5) * (grain * 0.1 + 1.0 / 255.0);
    outCol = clamp(outCol, 0.0, 1.0);

    return half4(half3(outCol * body), half(body));   // premultiplied
}

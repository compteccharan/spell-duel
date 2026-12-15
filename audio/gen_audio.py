#!/usr/bin/env python3
"""
Spell Duel - offline sound generator (procedural, no samples).

Synthesizes every sound with numpy (falls back to pure Python if numpy is
missing), writes WAV, then uses ffmpeg to encode OGG (Vorbis) and MP3.
Output: ./files/{wav,ogg,mp3}/<name>.<ext>

Usage: python3 gen_audio.py [--out files] [--sr 44100]
"""
import argparse
import math
import os
import random
import shutil
import struct
import subprocess
import wave

try:
    import numpy as np
    HAVE_NUMPY = True
except ImportError:  # pragma: no cover
    np = None
    HAVE_NUMPY = False

SR = 44100
random.seed(1337)
if HAVE_NUMPY:
    RNG = np.random.default_rng(1337)

# --------------------------------------------------------------------------
# minimal array helpers so the synthesis reads the same with or without numpy
# --------------------------------------------------------------------------

def zeros(n):
    return np.zeros(n) if HAVE_NUMPY else [0.0] * n

def tvec(n):
    return np.arange(n) / SR if HAVE_NUMPY else [i / SR for i in range(n)]

def midi(m):
    return 440.0 * 2 ** ((m - 69) / 12)

def white(n):
    if HAVE_NUMPY:
        return RNG.uniform(-1, 1, n)
    return [random.uniform(-1, 1) for _ in range(n)]

def pink(n):
    w = white(n)
    out = zeros(n)
    b = [0.0] * 7
    for i in range(n):
        x = w[i]
        b[0] = 0.99886 * b[0] + x * 0.0555179
        b[1] = 0.99332 * b[1] + x * 0.0750759
        b[2] = 0.96900 * b[2] + x * 0.1538520
        b[3] = 0.86650 * b[3] + x * 0.3104856
        b[4] = 0.55000 * b[4] + x * 0.5329522
        b[5] = -0.7616 * b[5] - x * 0.0168980
        out[i] = (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + x * 0.5362) * 0.11
        b[6] = x * 0.115926
    return out

def brown(n):
    w = white(n)
    out = zeros(n)
    last = 0.0
    for i in range(n):
        last = (last + 0.02 * w[i]) / 1.02
        out[i] = last * 3.5
    return out

NOISE = {"white": white, "pink": pink, "brown": brown}

# RBJ biquad, time-varying cutoff supported (coefficients recomputed per sample)
def biquad(x, kind, f0, f1=None, q=1.0):
    n = len(x)
    y = zeros(n)
    x1 = x2 = y1 = y2 = 0.0
    for i in range(n):
        f = f0 if f1 is None else f0 * (f1 / f0) ** (i / max(1, n - 1))
        f = min(max(f, 10.0), SR * 0.45)
        w0 = 2 * math.pi * f / SR
        cw, sw = math.cos(w0), math.sin(w0)
        alpha = sw / (2 * q)
        if kind == "lowpass":
            b0, b1, b2 = (1 - cw) / 2, 1 - cw, (1 - cw) / 2
        elif kind == "highpass":
            b0, b1, b2 = (1 + cw) / 2, -(1 + cw), (1 + cw) / 2
        else:  # bandpass (constant skirt)
            b0, b1, b2 = sw / 2, 0.0, -sw / 2
        a0, a1, a2 = 1 + alpha, -2 * cw, 1 - alpha
        xi = x[i]
        yi = (b0 / a0) * xi + (b1 / a0) * x1 + (b2 / a0) * x2 - (a1 / a0) * y1 - (a2 / a0) * y2
        x2, x1 = x1, xi
        y2, y1 = y1, yi
        y[i] = yi
    return y

def osc(n, f0, f1=None, kind="sine", detune_cents=0.0, phase0=0.0, fm=None):
    """Oscillator with exponential glide f0->f1. fm: optional per-sample freq multiplier."""
    out = zeros(n)
    ph = phase0
    det = 2 ** (detune_cents / 1200)
    for i in range(n):
        f = f0 if f1 is None else f0 * (f1 / f0) ** (i / max(1, n - 1))
        f *= det
        if fm is not None:
            f *= fm[i]
        ph += 2 * math.pi * f / SR
        if kind == "sine":
            v = math.sin(ph)
        elif kind == "sawtooth":
            v = 2 * ((ph / (2 * math.pi)) % 1.0) - 1
        elif kind == "square":
            v = 1.0 if (ph / (2 * math.pi)) % 1.0 < 0.5 else -1.0
        else:  # triangle
            p = (ph / (2 * math.pi)) % 1.0
            v = 4 * abs(p - 0.5) - 1
        out[i] = v
    return out

def env(n, attack, peak=1.0):
    """linear attack then exponential decay to ~0.0001 at the end (matches the Web Audio module)."""
    out = zeros(n)
    a = max(1, int(attack * SR))
    a = min(a, n - 1)
    end = math.log(0.0001 / max(peak, 1e-6))
    for i in range(n):
        if i < a:
            out[i] = peak * i / a
        else:
            k = (i - a) / max(1, n - a)
            out[i] = peak * math.exp(end * k)
    return out

def mul(a, b):
    if HAVE_NUMPY:
        return a * b
    return [x * y for x, y in zip(a, b)]

def scale(a, k):
    if HAVE_NUMPY:
        return a * k
    return [x * k for x in a]

def add_into(dst, src, at=0.0, gain=1.0, pan=0.0):
    """dst is stereo [L, R]; pan -1..1 equal-power."""
    start = int(at * SR)
    # equal-power pan; center keeps unity gain per channel
    gl = math.cos((pan + 1) * math.pi / 4) * gain * math.sqrt(2)
    gr = math.sin((pan + 1) * math.pi / 4) * gain * math.sqrt(2)
    for i in range(len(src)):
        j = start + i
        if j >= len(dst[0]):
            break
        if j < 0:
            continue
        dst[0][j] += src[i] * gl
        dst[1][j] += src[i] * gr

def stereo(seconds):
    n = int(seconds * SR)
    return [zeros(n), zeros(n)]

# --- building blocks -------------------------------------------------------

def tone(buf, at, dur, f, f1=None, kind="sine", gain=0.3, attack=0.005, detune=0.0, pan=0.0, fm=None):
    n = int(dur * SR)
    add_into(buf, mul(osc(n, f, f1, kind, detune, fm=fm), env(n, attack)), at, gain, pan)

def nz(buf, at, dur, color="white", filt=None, f=1000, f1=None, q=1.0, gain=0.3, attack=0.005, pan=0.0):
    n = int(dur * SR)
    x = NOISE[color](n)
    if filt:
        x = biquad(x, filt, f, f1, q)
    add_into(buf, mul(x, env(n, attack)), at, gain, pan)

def burst(buf, at, dur, f, q, gain, kind="bandpass"):
    nz(buf, at, dur, "white", kind, f, None, q, gain, 0.001)

def bell(buf, at, f, dur, gain, bright=1.0, pan=0.0):
    for ratio, amp, dec in [(1, 1, 1), (2.0, 0.35 * bright, 0.6), (2.76, 0.22 * bright, 0.45), (5.4, 0.1 * bright, 0.25)]:
        if f * ratio < SR / 2 - 100:
            tone(buf, at, dur * dec, f * ratio, gain=gain * amp, attack=0.003, pan=pan)

def pluck(freq, dur, damp=0.985, bright=0.35):
    n = int(dur * SR)
    period = max(2, round(SR / freq))
    line = [0.0] * period
    prev = 0.0
    for i in range(period - 1, -1, -1):
        w = random.uniform(-1, 1)
        prev = prev + bright * (w - prev)
        line[i] = prev
    out = zeros(n)
    idx = 0
    for i in range(n):
        cur = line[idx]
        nxt = line[(idx + 1) % period]
        out[i] = cur
        line[idx] = damp * 0.5 * (cur + nxt)
        idx = (idx + 1) % period
    fade = min(n, int(0.05 * SR))
    for i in range(fade):
        out[n - 1 - i] *= i / fade
    return out

# --- reverb ----------------------------------------------------------------

def impulse(seconds=2.6, decay=2.6):
    n = int(seconds * SR)
    ir = []
    for ch in range(2):
        d = zeros(n)
        lp = 0.0
        for i in range(n):
            t = i / n
            e = (1 - t) ** decay
            w = random.uniform(-1, 1)
            a = 0.55 - 0.45 * t
            lp += a * (w - lp)
            d[i] = lp * e
        fade = int(0.004 * SR)
        for i in range(fade):
            d[i] *= i / fade
        ir.append(d)
    for k, tap in enumerate([0.011, 0.019, 0.031, 0.043]):
        idx = int(tap * SR)
        ir[k % 2][idx] += 0.5 * 0.7 ** k
        j = idx + 7 if idx + 7 < n else idx
        ir[(k + 1) % 2][j] += 0.35 * 0.7 ** k
    # normalize=true in ConvolverNode: scale by ~1/sqrt(sum of squares)
    if HAVE_NUMPY:
        power = math.sqrt(float(np.sum(ir[0] ** 2) + np.sum(ir[1] ** 2)) / 2)
    else:
        power = math.sqrt(sum(v * v for v in ir[0]) + sum(v * v for v in ir[1])) / math.sqrt(2)
    gain = 1.0 / max(power, 1e-9) * 0.5
    return [scale(ir[0], gain), scale(ir[1], gain)]

IR = None

def fft_convolve(a, b):
    if HAVE_NUMPY:
        n = len(a) + len(b) - 1
        N = 1 << (n - 1).bit_length()
        c = np.fft.irfft(np.fft.rfft(a, N) * np.fft.rfft(b, N), N)[:n]
        return c
    # direct (slow) fallback
    out = [0.0] * (len(a) + len(b) - 1)
    for i, x in enumerate(a):
        if x == 0:
            continue
        for j, y in enumerate(b):
            out[i + j] += x * y
    return out

def reverb(sig, amount):
    global IR
    if IR is None:
        IR = impulse()
    L = fft_convolve(sig, IR[0])
    R = fft_convolve(sig, IR[1])
    L = biquad(L, "highpass", 180, None, 0.707)
    R = biquad(R, "highpass", 180, None, 0.707)
    return scale(L, amount), scale(R, amount)

# --- master bus: compressor + soft limiter ---------------------------------

def master(L, R, peak_target=0.8):
    n = len(L)
    # compressor: threshold -10 dB, ratio 8, knee 6, attack 3 ms, release 180 ms
    thr, ratio, knee = -10.0, 8.0, 6.0
    atk = math.exp(-1 / (0.003 * SR))
    rel = math.exp(-1 / (0.18 * SR))
    g_db = 0.0
    outL, outR = zeros(n), zeros(n)
    for i in range(n):
        lvl = max(abs(L[i]), abs(R[i]))
        db = 20 * math.log10(lvl) if lvl > 1e-9 else -180
        over = db - thr
        if over <= -knee / 2:
            red = 0.0
        elif over >= knee / 2:
            red = over * (1 - 1 / ratio)
        else:
            red = (1 - 1 / ratio) * (over + knee / 2) ** 2 / (2 * knee)
        target = -red
        coef = atk if target < g_db else rel
        g_db = coef * g_db + (1 - coef) * target
        g = 10 ** (g_db / 20)
        outL[i] = L[i] * g
        outR[i] = R[i] * g
    # soft limiter (same curve as the WaveShaper in sfx.ts)
    def lim(x):
        a = abs(x)
        if a <= 0.7:
            return x
        y = 0.7 + 0.28 * math.tanh((a - 0.7) / 0.28)
        return math.copysign(y, x)
    # normalize so the loudest peak hits peak_target (keeps files consistent)
    pk = max(max(abs(v) for v in outL), max(abs(v) for v in outR), 1e-9)
    k = peak_target / pk if pk > peak_target else 1.0
    for i in range(n):
        outL[i] = lim(outL[i] * k)
        outR[i] = lim(outR[i] * k)
    return outL, outR

LOUDNESS = {}  # per-sound RMS target in dBFS (filled below)

def loudness_normalize(L, R, peak_ceiling, rms_target):
    """Scale to an RMS target, then pull down if the peak would exceed the ceiling."""
    n = len(L)
    if HAVE_NUMPY:
        rms = math.sqrt(float(np.mean(L ** 2) + np.mean(R ** 2)) / 2)
        pk = max(float(np.max(np.abs(L))), float(np.max(np.abs(R))), 1e-9)
    else:
        rms = math.sqrt((sum(v * v for v in L) + sum(v * v for v in R)) / (2 * max(1, n)))
        pk = max(max(abs(v) for v in L), max(abs(v) for v in R), 1e-9)
    k = (10 ** (rms_target / 20)) / max(rms, 1e-9)
    if pk * k > peak_ceiling:
        k = peak_ceiling / pk
    return scale(L, k), scale(R, k)

def trim_tail(L, R, rel_db=-46, pad=0.03):
    if HAVE_NUMPY:
        pk = max(float(np.max(np.abs(L))), float(np.max(np.abs(R))), 1e-9)
    else:
        pk = max(max(abs(v) for v in L), max(abs(v) for v in R), 1e-9)
    thresh = pk * 10 ** (rel_db / 20)
    last = 0
    for i in range(len(L) - 1, -1, -1):
        if abs(L[i]) > thresh or abs(R[i]) > thresh:
            last = i
            break
    end = min(len(L), last + int(pad * SR))
    L, R = L[:end], R[:end]
    fade = min(len(L), int(0.01 * SR))
    for i in range(fade):
        L[len(L) - 1 - i] *= i / fade
        R[len(R) - 1 - i] *= i / fade
    return L, R

# --------------------------------------------------------------------------
# sounds (mirror of sfx.ts)
# --------------------------------------------------------------------------
SOUNDS = {}   # name -> (builder, reverb_amount, target_peak)

def sound(name, reverb, peak=0.8):
    def deco(fn):
        SOUNDS[name] = (fn, reverb, peak)
        return fn
    return deco

@sound("cast_fire", 0.15)
def _():
    b = stereo(1.0)
    nz(b, 0, 0.55, "pink", "bandpass", 350, 2600, 1.2, 0.55, 0.08)
    nz(b, 0.3, 0.45, "pink", "bandpass", 2200, 500, 1.0, 0.35, 0.02)
    nz(b, 0, 0.7, "brown", "lowpass", 400, None, 0.707, 0.35, 0.1)
    for _ in range(14):
        burst(b, 0.05 + random.random() * 0.6, 0.008 + random.random() * 0.02, 1800 + random.random() * 4000, 2.5, 0.25 + random.random() * 0.3)
    return b

@sound("cast_ice", 0.45)
def _():
    b = stereo(1.1)
    for i, f in enumerate([2093, 2637, 3136, 3951, 4699]):
        tone(b, i * 0.035, 0.9 - i * 0.08, f, gain=0.12, attack=0.01, pan=(i - 2) * 0.25)
        tone(b, i * 0.035, 0.9 - i * 0.08, f * 1.004, gain=0.08, attack=0.01)
    burst(b, 0, 0.03, 6000, 3, 0.25, "highpass")
    nz(b, 0, 0.8, "white", "highpass", 7000, None, 0.707, 0.12, 0.05)
    return b

@sound("cast_lightning", 0.25)
def _():
    b = stereo(0.8)
    tone(b, 0, 0.16, 3200, 180, "sawtooth", 0.3, 0.001)
    n = int(0.35 * SR)
    fm = [2 ** ((25 * (1 if (i / SR * 38) % 1 < 0.5 else -1)) / 1200) for i in range(n)]
    add_into(b, mul(osc(n, 110, kind="square", fm=fm), env(n, 0.002)), 0, 0.12)
    burst(b, 0, 0.05, 3500, 0.8, 0.7, "highpass")
    burst(b, 0.07, 0.03, 2500, 1, 0.35, "highpass")
    burst(b, 0.13, 0.04, 2000, 1, 0.25, "highpass")
    nz(b, 0.05, 0.5, "brown", "lowpass", 500, 120, 0.707, 0.3, 0.01)
    return b

@sound("cast_earth", 0.2)
def _():
    b = stereo(1.2)
    nz(b, 0, 1.0, "brown", "lowpass", 220, 90, 0.707, 0.8, 0.12)
    tone(b, 0, 0.95, 48, 36, "sine", 0.45, 0.08)
    for _ in range(5):
        burst(b, 0.1 + random.random() * 0.6, 0.03, 700 + random.random() * 600, 3, 0.25)
    return b

@sound("cast_wind", 0.3)
def _():
    b = stereo(1.1)
    nz(b, 0, 0.6, "pink", "bandpass", 400, 3000, 3, 0.6, 0.15, -0.4)
    nz(b, 0.35, 0.65, "pink", "bandpass", 3200, 500, 3, 0.55, 0.1, 0.4)
    nz(b, 0.1, 0.8, "white", "highpass", 5000, None, 0.707, 0.2, 0.2)
    return b

@sound("cast_water", 0.3)
def _():
    b = stereo(1.0)
    nz(b, 0, 0.7, "pink", "bandpass", 1500, 600, 0.8, 0.3, 0.03)
    for _ in range(12):
        at = 0.03 + random.random() * 0.6
        f = 300 + random.random() * 700
        ln = 0.04 + random.random() * 0.06
        tone(b, at, ln, f, f * (1.6 + random.random() * 0.8), "sine", 0.18 + random.random() * 0.1, 0.004, pan=random.random() * 1.2 - 0.6)
    return b

@sound("cast_shadow", 0.5)
def _():
    b = stereo(1.3)
    raw = stereo(1.2)
    for det in [-18, -7, 6, 17]:
        tone(raw, 0, 1.05, 55, kind="sawtooth", gain=0.14, attack=0.15, detune=det)
    tone(raw, 0.05, 0.95, 55 * 1.4142, kind="sawtooth", gain=0.08, attack=0.2, detune=9)
    for ch in range(2):
        f = biquad(raw[ch], "lowpass", 900, 180, 4)
        for i in range(len(f)):
            b[ch][i] += f[i]
    nz(b, 0, 0.9, "pink", "bandpass", 1200, 400, 2, 0.18, 0.5)
    return b

@sound("cast_light", 0.6)
def _():
    b = stereo(1.6)
    for i, m in enumerate([74, 78, 81, 86, 88]):
        bell(b, i * 0.025, midi(m), 1.3, 0.13, 1.2)
    nz(b, 0, 0.9, "white", "highpass", 8000, None, 0.707, 0.06, 0.05)
    tone(b, 0, 0.8, midi(98), gain=0.04, attack=0.02)
    return b

@sound("cast_arcane", 0.5)
def _():
    b = stereo(1.3)
    for i, m in enumerate([72, 76, 78, 82, 84, 88, 90, 94]):
        at = i * 0.055
        tone(b, at, 0.35, midi(m), kind="triangle", gain=0.12, attack=0.003, pan=(0.3 if i % 2 else -0.3))
        tone(b, at, 0.12, midi(m) * 3.01, gain=0.03, attack=0.002)
    tone(b, 0, 0.6, midi(48), midi(60), "sine", 0.1, 0.05)
    return b

@sound("cast_nature", 0.3)
def _():
    b = stereo(1.2)
    for i, m in enumerate([62, 65, 67, 69, 72, 74]):
        add_into(b, pluck(midi(m), 0.6), i * 0.07, 0.35)
    nz(b, 0, 0.6, "pink", "highpass", 4000, None, 0.707, 0.08, 0.1)
    return b

TIERS = ["common", "uncommon", "rare", "epic", "legendary", "mythic"]
IMPACT_REVERB = []
REVEAL_REVERB = []

def make_impact(i, tier):
    def build():
        b = stereo(0.6 + i * 0.35)
        if i == 0:
            # deep body thud — distinct from mid woodblock common reveal
            tone(b, 0, 0.28, 95, 32, "sine", 0.62, 0.002)
            tone(b, 0, 0.12, 180, 70, "triangle", 0.22, 0.001)
            burst(b, 0, 0.055, 220, 0.9, 0.4, "lowpass")
            nz(b, 0, 0.16, "brown", "lowpass", 400, None, 0.707, 0.12, 0.002)
            return b
        tone(b, 0, 0.18 + i * 0.07, 150 - i * 12, 40 - i * 2, "sine", 0.55 + i * 0.05, 0.002)
        burst(b, 0, 0.03 + i * 0.005, 800 + i * 500, 0.7, 0.25 + i * 0.05, "highpass")
        nz(b, 0, 0.2 + i * 0.08, "pink", "lowpass", 1200 + i * 600, 300, 0.707, 0.15 + i * 0.03, 0.003)
        if i >= 2:
            chords = [[], [], [67, 74], [64, 67, 71, 76], [62, 69, 74, 78, 81], [60, 67, 72, 76, 79, 84]]
            for k, m in enumerate(chords[i]):
                bell(b, 0.02 + k * 0.015, midi(m + 12), 0.6 + i * 0.25, 0.06 + i * 0.01, 0.8 + i * 0.1)
        if i == 5:
            tone(b, 0, 1.2, 60, 28, "sine", 0.5, 0.005)
            nz(b, 0.05, 1.2, "white", "highpass", 6000, None, 0.707, 0.06, 0.05)
        return b
    SOUNDS["impact_" + tier] = (build, 0.05 + i * 0.12, 0.85)

def make_reveal(i, tier):
    def build():
        b = stereo(0.6 + i * 0.45)
        if i == 0:
            # mid woodblock clack — not the deep impact thud
            tone(b, 0, 0.09, 620, 380, "triangle", 0.35, 0.001)
            tone(b, 0.01, 0.06, 980, 720, "sine", 0.18, 0.001)
            burst(b, 0, 0.018, 2200, 1.4, 0.22, "highpass")
            return b
        # uncommon high fifth vs rare low triad — distinct registers
        chords = [[], [76, 83], [55, 59, 62], [60, 64, 67, 71], [60, 64, 67, 71, 74, 78], [60, 67, 72, 76, 79, 83, 86]]
        dur = 0.5 + i * 0.3
        for k, m in enumerate(chords[i]):
            at = k * (0.04 if i >= 4 else 0.015)
            if i >= 3:
                bell(b, at, midi(m), dur, 0.1, 1 + i * 0.08)
            else:
                gain = 0.16 if i == 1 else 0.18
                tone(b, at, dur, midi(m), kind="triangle" if i == 1 else "sine", gain=gain, attack=0.01)
                tone(b, at, dur * 0.5, midi(m) * 2, gain=0.06 if i == 1 else 0.05, attack=0.01)
        if i == 1:
            tone(b, 0.05, 0.25, midi(88), gain=0.08, attack=0.005)
        if i == 2:
            tone(b, 0, dur * 0.9, midi(43), kind="triangle", gain=0.12, attack=0.04)
        if i >= 3:
            tone(b, 0, dur * 0.8, midi(36 + (0 if i == 5 else 2)), gain=0.22, attack=0.01)
        if i >= 4:
            nz(b, 0, dur, "white", "bandpass", 2000, 9000, 2, 0.07, 0.3)
            for _ in range(6 + i * 2):
                tone(b, 0.2 + random.random() * dur * 0.8, 0.12, 3000 + random.random() * 5000, gain=0.025, attack=0.003, pan=random.random() * 1.6 - 0.8)
        if i == 5:
            for det in [-12, 0, 12]:
                tone(b, 0, 2.2, midi(48), kind="sawtooth", gain=0.07, attack=0.25, detune=det)
        return b
    SOUNDS["reveal_" + tier] = (build, 0.05 if i == 0 else 0.15 + i * 0.13, 0.8)

for _i, _t in enumerate(TIERS):
    make_impact(_i, _t)
    make_reveal(_i, _t)

def make_tick(name, final, urg, reverb, peak=0.7):
    def build():
        b = stereo(0.5)
        f = 900 + urg * 700 + (200 if final else 0)
        tone(b, 0, 0.06 + urg * 0.02, f, f * 0.8, "sine", 0.28 + urg * 0.15, 0.001)
        burst(b, 0, 0.012, 2500 + urg * 2000, 2, 0.18 + urg * 0.12)
        if final:
            tone(b, 0.09, 0.07, f * 1.5, gain=0.3, attack=0.001)
            tone(b, 0, 0.25, 160, 110, "triangle", 0.25, 0.003)
        elif urg > 0.5:
            tone(b, 0.07, 0.05, f * 1.5, gain=0.15 * urg, attack=0.001)
        return b
    SOUNDS[name] = (build, reverb, peak)

make_tick("tick", False, 0, 0.0, 0.6)
make_tick("tick_urgent", False, 1.0, 0.0, 0.7)
make_tick("tick_final", True, 1.0, 0.15, 0.75)

@sound("fizzle", 0.1, 0.7)
def _():
    b = stereo(0.8)
    nz(b, 0, 0.5, "pink", "lowpass", 5000, 250, 0.707, 0.55, 0.008)
    tone(b, 0.03, 0.45, 420, 90, "triangle", 0.16, 0.01)
    burst(b, 0.42, 0.03, 500, 1.5, 0.2)
    return b

def brass(b, m, at, ln, g):
    n = int(ln * SR)
    raw = zeros(n)
    for det in [-6, 6]:
        o = osc(n, midi(m), kind="sawtooth", detune_cents=det)
        e = env(n, 0.015)
        r = mul(o, e)
        for i in range(n):
            raw[i] += r[i]
    # filter sweep 800 -> 3500 -> 1200 approximated in two halves
    half = max(1, int(0.06 * SR))
    a = biquad(raw[:half], "lowpass", 800, 3500, 0.9)
    c = biquad(raw[half:], "lowpass", 3500, 1200, 0.9)
    filt = list(a) + list(c) if not HAVE_NUMPY else np.concatenate([a, c])
    add_into(b, filt, at, g)

@sound("victory", 0.45, 0.85)
def _():
    b = stereo(2.6)
    for m, off, ln in [(67, 0, 0.14), (72, 0.14, 0.14), (76, 0.28, 0.14), (79, 0.42, 0.3)]:
        brass(b, m, off, ln, 0.12)
    for m in [60, 64, 67, 72, 76, 79]:
        brass(b, m, 0.74, 1.1, 0.07)
    tone(b, 0.74, 0.6, 110, 50, "sine", 0.4, 0.003)
    for k, m in enumerate([84, 88, 91]):
        bell(b, 0.8 + k * 0.08, midi(m), 0.8, 0.05)
    return b

@sound("defeat", 0.5, 0.8)
def _():
    b = stereo(2.4)
    for k, (m, off) in enumerate([(57, 0), (53, 0.28), (50, 0.56)]):
        ln = 1.1 if k == 2 else 0.3
        for det in [-8, 8]:
            tone(b, off, ln, midi(m), kind="sawtooth", gain=0.12, attack=0.02, detune=det)
        tone(b, off, ln, midi(m - 12), kind="triangle", gain=0.12, attack=0.02)
    nz(b, 0.56, 1.0, "brown", "lowpass", 300, None, 0.707, 0.3, 0.05)
    return b

@sound("ui_click", 0.0, 0.5)
def _():
    b = stereo(0.2)
    tone(b, 0, 0.045, 1400, 900, "triangle", 0.2, 0.001)
    burst(b, 0, 0.01, 4000, 2, 0.12)
    return b

@sound("ambient_loop", 0.6, 0.35)
def _():
    """16 s loop. Drones use frequencies quantized to whole cycles per loop so the seam is seamless."""
    T = 16.0
    n = int(T * SR)
    # render 3 copies back to back and keep the middle one, so filter/reverb state
    # at the loop start is the steady state carried over from the previous copy
    reps = 3
    N = n * reps
    b = [zeros(N), zeros(N)]
    q = lambda f: round(f * T) / T  # whole cycles in the loop
    raw = [zeros(N), zeros(N)]
    drone = [(midi(38), -7, "sawtooth"), (midi(38), 6, "sawtooth"), (midi(45), 0, "triangle"),
             (midi(50), -4, "sine"), (midi(53), 5, "sine")]
    t = tvec(N)
    for i, (f, det, kind) in enumerate(drone):
        f = q(f * 2 ** (det / 1200))
        base = 0.08 if i < 2 else 0.2  # quieter sub for laptop speakers
        rate = round((0.031 + i * 0.017) * T) / T
        o = osc(N, f, kind=kind)
        for j in range(N):
            lfo = 1 + 0.4 * math.sin(2 * math.pi * rate * t[j] + i)
            raw[0][j] += o[j] * base * lfo
            raw[1][j] += o[j] * base * lfo
    # lowpass ~900 Hz so mid content survives (live version moves slowly)
    for ch in range(2):
        f = biquad(raw[ch], "lowpass", 900, None, 0.9)
        for j in range(N):
            b[ch][j] += f[j]
    # mid/high shimmer pad (500–4000 Hz)
    shimmer = [(midi(69), -4, "sine"), (midi(72), 5, "triangle"),
               (midi(76), -3, "sine"), (midi(81), 4, "sine")]
    sh_raw = [zeros(N), zeros(N)]
    for i, (f, det, kind) in enumerate(shimmer):
        f = q(f * 2 ** (det / 1200))
        rate = round((0.047 + i * 0.021) * T) / T
        o = osc(N, f, kind=kind)
        for j in range(N):
            lfo = 1 + 0.5 * math.sin(2 * math.pi * rate * t[j] + i)
            sh_raw[0][j] += o[j] * 0.07 * lfo
            sh_raw[1][j] += o[j] * 0.07 * lfo
    for ch in range(2):
        f = biquad(sh_raw[ch], "bandpass", 1400, None, 0.55)
        for j in range(N):
            b[ch][j] += f[j] * 0.11
    # wind bed: loop the noise by crossfading the end into the start
    w = pink(n)
    wl = list(w) * reps if not HAVE_NUMPY else np.tile(w, reps)
    # make the single-copy noise loopable with a 1 s crossfade
    xf = SR
    w2 = pink(n + xf)
    base = list(w2[:n])
    for j in range(xf):
        a = j / xf
        base[j] = base[j] * a + w2[n + j] * (1 - a)
    wl = biquad(base * reps, "bandpass", 1100, None, 0.7)
    wr = round(0.041 * T) / T
    for j in range(N):
        g = 0.1 + 0.055 * math.sin(2 * math.pi * wr * t[j])
        b[0][j] += wl[j] * g
        b[1][j] += wl[j] * g
    # sparse distant bells (higher register)
    bells = [(2.0, 84), (5.5, 88), (9.0, 81), (12.5, 91)]
    for r in range(reps):
        for at, m in bells:
            bell(b, r * T + at, midi(m), 3.2, 0.055, 0.55, pan=(-0.3 if m % 2 else 0.3))
    for ch in range(2):
        b[ch] = scale(b[ch], 0.14)
    return b

# loudness targets (RMS dBFS). Short percussive sounds are judged by peak instead.
for _n in list(SOUNDS):
    LOUDNESS[_n] = -23.0
for _n in ["tick", "ui_click"]:
    LOUDNESS[_n] = -27.0
LOUDNESS["tick_urgent"] = -25.0
LOUDNESS["tick_final"] = -24.0
LOUDNESS["ambient_loop"] = -30.0

# --------------------------------------------------------------------------

def write_wav(path, L, R):
    n = len(L)
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        frames = bytearray()
        for i in range(n):
            for ch in (L, R):
                v = int(max(-1.0, min(1.0, ch[i])) * 32767)
                frames += struct.pack("<h", v)
        w.writeframes(bytes(frames))

def render(name):
    build, rev, peak = SOUNDS[name]
    dry = build()
    n = len(dry[0])
    if rev > 0:
        mono = [(dry[0][i] + dry[1][i]) * 0.5 for i in range(n)] if not HAVE_NUMPY else (dry[0] + dry[1]) * 0.5
        rL, rR = reverb(mono, rev)
        tail = len(rL)
        L = zeros(tail)
        R = zeros(tail)
        for i in range(tail):
            L[i] = rL[i] + (dry[0][i] if i < n else 0)
            R[i] = rR[i] + (dry[1][i] if i < n else 0)
    else:
        L, R = dry
    L, R = master(L, R, 1.0)
    L, R = loudness_normalize(L, R, peak, rms_target=LOUDNESS.get(name, -24.0))
    if name == "ambient_loop":
        # keep the middle copy of the 3 rendered copies
        loop_n = int(16.0 * SR)
        L, R = L[loop_n:2 * loop_n], R[loop_n:2 * loop_n]
        # gentle overall level for background use
    else:
        L, R = trim_tail(L, R)
    return L, R

def main():
    global SR
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "files"))
    ap.add_argument("--only", nargs="*")
    args = ap.parse_args()
    have_ffmpeg = shutil.which("ffmpeg") is not None
    for fmt in ["wav", "ogg", "mp3"]:
        os.makedirs(os.path.join(args.out, fmt), exist_ok=True)
    names = args.only or list(SOUNDS.keys())
    for name in names:
        L, R = render(name)
        wav = os.path.join(args.out, "wav", name + ".wav")
        full = os.path.join(args.out, "wav", name + ".44k.wav")
        write_wav(full, L, R)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", full, "-ar", "22050", "-ac", "1", "-c:a", "pcm_s16le", wav], check=True)
        os.remove(full)
        line = f"{name:18s} {len(L)/SR:6.2f}s  wav {os.path.getsize(wav)//1024:4d} KB"
        if have_ffmpeg:
            ogg = os.path.join(args.out, "ogg", name + ".ogg")
            mp3 = os.path.join(args.out, "mp3", name + ".mp3")
            q = "-1" if name == "ambient_loop" else "4"
            src = os.path.join(args.out, "ogg", name + ".src.wav")
            write_wav(src, L, R)
            extra = ["-ac", "1"] if name == "ambient_loop" else []
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-c:a", "libvorbis", "-q:a", q] + extra + [ogg], check=True)
            br = "40k" if name == "ambient_loop" else "96k"
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-c:a", "libmp3lame", "-b:a", br] + extra + [mp3], check=True)
            os.remove(src)
            line += f"  ogg {os.path.getsize(ogg)//1024:4d} KB  mp3 {os.path.getsize(mp3)//1024:4d} KB"
        print(line, flush=True)

if __name__ == "__main__":
    main()

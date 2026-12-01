#!/usr/bin/env python3
"""
generate_offer_alert.py — renders the Panditji Express PARTNER "incoming booking"
alert sound.

ORIGINAL WORK. This asset is synthesized from scratch by additive synthesis in
this script. Nothing here is sampled, downloaded, or copied from Rapido or any
other third party. The output (assets/sounds/offer-alert.wav) is therefore an
original, royalty-free sound owned by this project and safe to ship.

Sound design
------------
A short, warm temple-bell-inspired chime: a rising three-note phrase
(a devotional Sa–Ga–Pa motif) where each note is a struck bell built from
INHARMONIC partials with per-partial exponential decay. Bells are inharmonic —
their overtones are not integer multiples of the fundamental — which is what
makes a strike read as "bell" rather than "organ". A touch of partial detune
adds the shimmering beat a real cast bell has.

Specs: 44.1 kHz, 16-bit, mono, ~1.9 s. It ends in near-silence (the final note
is allowed to ring out and fade), so looping it for a persistent "a booking is
waiting" alert is seamless — no click at the loop point.

Runs with numpy if available (preferred), else a pure-stdlib wave+math fallback
that produces the same result. No third-party audio libraries required.
"""

import math
import os
import struct
import wave

SAMPLE_RATE = 44_100
BIT_DEPTH = 16
MAX_AMP = 2 ** (BIT_DEPTH - 1) - 1  # 32767

OUT_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "assets",
    "sounds",
    "offer-alert.wav",
)

# Rising three-note phrase (Hz). Roughly Sa (C5), Ga (E5), Pa (G5) — a bright,
# auspicious, unmistakable "something arrived" motif.
NOTES = [
    {"freq": 523.25, "start": 0.00, "ring": 1.15, "gain": 0.85},
    {"freq": 659.25, "start": 0.28, "ring": 1.20, "gain": 0.90},
    {"freq": 783.99, "start": 0.58, "ring": 1.30, "gain": 1.00},
]

# Inharmonic bell partials: (frequency ratio vs fundamental, relative amplitude,
# decay-rate multiplier). Higher partials decay faster, as in a real bell. The
# slightly non-integer ratios (e.g. 2.76, 5.40) are what give the metallic,
# struck-bell timbre instead of a pure tone.
PARTIALS = [
    (0.50, 0.18, 0.6),   # hum tone (sub-octave) — long, warm tail
    (1.00, 1.00, 1.0),   # strike / fundamental
    (2.00, 0.55, 1.5),   # octave
    (2.76, 0.42, 2.0),   # minor-third-ish inharmonic ("tierce")
    (3.52, 0.28, 2.6),   # quint
    (4.07, 0.16, 3.2),   # nominal
    (5.40, 0.12, 4.2),   # upper inharmonic shimmer
    (6.80, 0.07, 5.5),   # air
]

TOTAL_DURATION = 1.9  # seconds


def render_samples():
    """Return a list of float samples in [-1, 1]."""
    n = int(SAMPLE_RATE * TOTAL_DURATION)
    buf = [0.0] * n

    for note in NOTES:
        f0 = note["freq"]
        start = int(note["start"] * SAMPLE_RATE)
        ring = note["ring"]
        gain = note["gain"]
        # Base decay: amplitude ~ e^(-t/tau). tau chosen from the ring time so
        # the note is ~ -60 dB by the end of its ring.
        tau = ring / 6.9  # ln(1000) ≈ 6.9 → ~ -60 dB at t = ring

        for pr, pa, pdecay in PARTIALS:
            freq = f0 * pr
            if freq >= SAMPLE_RATE / 2:
                continue  # skip anything past Nyquist
            # Light detune on the upper partials → slow beating / shimmer.
            detune = 1.0 + (0.0008 if pr >= 2 else 0.0)
            w = 2.0 * math.pi * freq * detune
            ptau = tau / pdecay
            for i in range(start, n):
                t = (i - start) / SAMPLE_RATE
                env = math.exp(-t / ptau)
                if env < 1e-4:
                    break  # this partial has rung out
                buf[i] += gain * pa * env * math.sin(w * t)

    # A gentle strike transient (very short noise-free click shaped by a fast
    # decay) at each note onset adds "attack" without harshness.
    for note in NOTES:
        start = int(note["start"] * SAMPLE_RATE)
        click_tau = 0.004
        for i in range(start, min(start + int(0.02 * SAMPLE_RATE), n)):
            t = (i - start) / SAMPLE_RATE
            buf[i] += note["gain"] * 0.20 * math.exp(-t / click_tau) * math.sin(
                2.0 * math.pi * note["freq"] * 4.0 * t
            )

    # Normalize to 0.89 full-scale (headroom to avoid clipping on conversion).
    peak = max(abs(x) for x in buf) or 1.0
    scale = 0.89 / peak
    buf = [x * scale for x in buf]

    # 5 ms fade-in (de-click the very start) and a 40 ms fade-out so the loop
    # point is silent → seamless looping.
    fade_in = int(0.005 * SAMPLE_RATE)
    fade_out = int(0.040 * SAMPLE_RATE)
    for i in range(fade_in):
        buf[i] *= i / fade_in
    for i in range(fade_out):
        buf[n - 1 - i] *= i / fade_out

    return buf


def render_samples_numpy():
    import numpy as np

    n = int(SAMPLE_RATE * TOTAL_DURATION)
    t_full = np.arange(n) / SAMPLE_RATE
    buf = np.zeros(n, dtype=np.float64)

    for note in NOTES:
        f0 = note["freq"]
        start = int(note["start"] * SAMPLE_RATE)
        ring = note["ring"]
        gain = note["gain"]
        tau = ring / 6.9
        idx = np.arange(start, n)
        t = (idx - start) / SAMPLE_RATE
        for pr, pa, pdecay in PARTIALS:
            freq = f0 * pr
            if freq >= SAMPLE_RATE / 2:
                continue
            detune = 1.0 + (0.0008 if pr >= 2 else 0.0)
            w = 2.0 * np.pi * freq * detune
            env = np.exp(-t / (tau / pdecay))
            buf[start:] += gain * pa * env * np.sin(w * t)
        # strike transient
        cn = min(int(0.02 * SAMPLE_RATE), n - start)
        tc = np.arange(cn) / SAMPLE_RATE
        buf[start:start + cn] += gain * 0.20 * np.exp(-tc / 0.004) * np.sin(
            2.0 * np.pi * f0 * 4.0 * tc
        )

    peak = np.max(np.abs(buf)) or 1.0
    buf *= 0.89 / peak

    fade_in = int(0.005 * SAMPLE_RATE)
    fade_out = int(0.040 * SAMPLE_RATE)
    buf[:fade_in] *= np.linspace(0.0, 1.0, fade_in)
    buf[n - fade_out:] *= np.linspace(1.0, 0.0, fade_out)
    return buf.tolist()


def write_wav(samples):
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    frames = bytearray()
    for x in samples:
        v = int(max(-1.0, min(1.0, x)) * MAX_AMP)
        frames += struct.pack("<h", v)
    with wave.open(OUT_PATH, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(BIT_DEPTH // 8)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(bytes(frames))


def main():
    try:
        samples = render_samples_numpy()
        engine = "numpy"
    except Exception:
        samples = render_samples()
        engine = "stdlib"
    write_wav(samples)
    dur = len(samples) / SAMPLE_RATE
    print(f"Wrote {OUT_PATH}")
    print(f"  engine={engine} duration={dur:.3f}s rate={SAMPLE_RATE} depth={BIT_DEPTH}-bit mono")


if __name__ == "__main__":
    main()

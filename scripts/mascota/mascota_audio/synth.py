"""Síntesis con numpy: campanas de torre (parciales inarmónicos), impactos, subidas, brillo y fuegos artificiales."""
from __future__ import annotations

import numpy as np

from . import dsp

SR = dsp.SR

# Parciales de campana de iglesia (relativos al «prime»): (ratio, amplitud, tau de caída en s)
BELL_PARTIALS = [
    (0.5, 0.55, 2.6),    # hum
    (1.0, 0.42, 1.9),    # prime / fundamental
    (1.19, 0.50, 1.5),   # tierce (tercera menor, el color «de campana»)
    (1.5, 0.22, 1.1),    # quint
    (2.0, 0.60, 1.25),   # nominal (nota de golpe)
    (2.5, 0.22, 0.8),
    (2.67, 0.18, 0.7),
    (3.0, 0.16, 0.55),
    (4.0, 0.11, 0.4),
    (5.33, 0.07, 0.28),
    (6.4, 0.04, 0.18),
]


def bell(prime_hz: float, dur: float = 9.0, strike: float = 1.0, seed: int = 0, brightness: float = 1.0,
         decay_scale: float = 1.0) -> np.ndarray:
    """Golpe de campana mono. Cada parcial es un doblete ligeramente desafinado (batido lento)."""
    rng = np.random.default_rng(seed)
    t = np.arange(int(dur * SR)) / SR
    y = np.zeros_like(t)
    for k, (r, a, tau) in enumerate(BELL_PARTIALS):
        f = prime_hz * r * (1 + rng.uniform(-0.002, 0.002))
        if f > 16000:
            continue
        beat = rng.uniform(0.35, 1.6) * (0.5 + 0.5 * r / 2)  # Hz de batido
        amp = a * (brightness ** max(0, k - 4)) * strike ** (0.6 + 0.15 * k)
        ph1, ph2 = rng.uniform(0, 2 * np.pi, 2)
        env = np.exp(-t / (tau * decay_scale))
        y += amp * env * (0.86 * np.sin(2 * np.pi * f * t + ph1) + 0.14 * np.sin(2 * np.pi * (f + beat) * t + ph2))
    # transitorio del badajo: ruido metálico filtrado, muy corto
    n = int(0.03 * SR)
    clank = rng.standard_normal(n) * np.exp(-np.arange(n) / (0.006 * SR))
    clank = dsp.butter(clank, "band", [1500, 6000], 2)
    y[:n] += 0.35 * strike * clank
    atk = int(0.0015 * SR)
    y[:atk] *= np.linspace(0, 1, atk)
    # normalización por energía del primer segundo (golpes de igual sonoridad, sea cual sea la fase)
    ref = np.sqrt(np.mean(y[: SR] ** 2))
    return (0.25 * y / (ref + 1e-12)).astype(np.float32)


def sub_impact(freq: float = 48.0, dur: float = 2.2, drop: float = 0.55) -> np.ndarray:
    """Impacto grave cinematográfico: seno con caída de tono + click suave."""
    t = np.arange(int(dur * SR)) / SR
    f = freq * (1 + 0.8 * np.exp(-t / 0.04)) * (1 - (1 - drop) * (1 - np.exp(-t / 0.6)))
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t / 0.55)
    y[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
    return (0.9 * y / np.max(np.abs(y))).astype(np.float32)


def riser(dur: float, seed: int = 1, f0: float = 400, f1: float = 7000) -> np.ndarray:
    """Subida de ruido filtrado (barrido) estéreo, crescendo exponencial."""
    rng = np.random.default_rng(seed)
    nn = int(dur * SR)
    noise = rng.standard_normal((nn, 2)).astype(np.float32)
    out = np.zeros_like(noise)
    blk = 1024
    for i in range(0, nn, blk):
        a = i / nn
        fc = f0 * (f1 / f0) ** a
        seg = noise[max(0, i - 2048): i + blk]
        filt = dsp.butter(seg, "band", [fc * 0.7, min(fc * 1.4, 20000)], 2)
        out[i: i + blk] = filt[-len(out[i: i + blk]):]
    env = (np.linspace(0, 1, nn) ** 2.5)[:, None]
    return (out * env / (np.max(np.abs(out * env)) + 1e-9)).astype(np.float32)


def shimmer(dur: float = 4.0, seed: int = 2, density: float = 30.0, base: float = 2600.0) -> np.ndarray:
    """Brillo tipo «polvo de estrellas»: pequeños destellos sinusoidales agudos con caída."""
    rng = np.random.default_rng(seed)
    nn = int(dur * SR)
    out = np.zeros((nn, 2), np.float32)
    scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]  # pentatónica (re mayor relativa)
    count = int(density * dur)
    for _ in range(count):
        st = int(rng.uniform(0, dur * 0.85) * SR)
        f = base * 2 ** (rng.choice(scale) / 12)
        L = int(rng.uniform(0.25, 0.9) * SR)
        t = np.arange(L) / SR
        g = np.sin(2 * np.pi * f * t) * np.exp(-t / rng.uniform(0.06, 0.25)) + 0.3 * np.sin(
            2 * np.pi * f * 2.76 * t) * np.exp(-t / 0.05)
        g *= rng.uniform(0.2, 1.0)
        dsp.place(out, dsp.pan(g, rng.uniform(-0.8, 0.8)), st)
    env = np.exp(-np.linspace(0, 3, nn))[:, None]
    out *= env
    return (out / (np.max(np.abs(out)) + 1e-9)).astype(np.float32)


def cymbal_swell(dur: float = 3.0, seed: int = 3) -> np.ndarray:
    """Platillo «shimmer»: ruido agudo con caída larga."""
    rng = np.random.default_rng(seed)
    nn = int(dur * SR)
    y = rng.standard_normal((nn, 2)).astype(np.float32)
    y = dsp.butter(y, "high", 5000, 2)
    t = np.arange(nn) / SR
    y *= (np.exp(-t / 0.9) * (1 - np.exp(-t / 0.004)))[:, None]
    return (y / np.max(np.abs(y))).astype(np.float32)


# ---------------------------------------------------------------- fuegos artificiales
def firework_launch(dur: float = 1.3, seed: int = 0) -> np.ndarray:
    """Silbido de lanzamiento: seno ascendente con ruido de cola."""
    rng = np.random.default_rng(seed)
    nn = int(dur * SR)
    t = np.arange(nn) / SR
    f = rng.uniform(900, 1300) * (1 + 1.6 * (t / dur) ** 1.3)
    wob = 1 + 0.01 * np.sin(2 * np.pi * rng.uniform(6, 11) * t)
    tone = np.sin(2 * np.pi * np.cumsum(f * wob) / SR)
    hiss = dsp.butter(rng.standard_normal(nn), "band", [2500, 9000], 2)
    env = np.minimum(1, t / 0.08) * (0.5 + 0.5 * t / dur) * np.minimum(1, (dur - t) / 0.05)
    y = (0.35 * tone + 0.25 * hiss / (np.max(np.abs(hiss)) + 1e-9)) * env
    return y.astype(np.float32)


def firework_boom(seed: int = 0, size: float = 1.0) -> np.ndarray:
    """Estallido: ruido paso-bajo + sub + chisporroteo posterior. Estéreo."""
    rng = np.random.default_rng(seed)
    dur = 3.2
    nn = int(dur * SR)
    t = np.arange(nn) / SR
    noise = rng.standard_normal(nn)
    body = dsp.butter(noise, "low", 900 * size, 2) * np.exp(-t / (0.22 * size)) * (1 - np.exp(-t / 0.002))
    body /= np.max(np.abs(body)) + 1e-9
    sub = np.sin(2 * np.pi * (38 + 30 * np.exp(-t / 0.05)) * t) * np.exp(-t / 0.35)
    y = dsp.stereo(0.8 * body + 0.6 * sub)
    # chisporroteo: clicks cortos dispersos, filtrados, en estéreo
    crack = np.zeros((nn, 2), np.float32)
    k = int(rng.uniform(90, 170) * size)
    for _ in range(k):
        st = int((0.25 + rng.exponential(0.45)) * SR)
        if st >= nn - 400:
            continue
        L = int(rng.uniform(0.002, 0.008) * SR)
        c = rng.standard_normal(L) * np.exp(-np.arange(L) / (L / 4))
        dsp.place(crack, dsp.pan(c * rng.uniform(0.2, 1.0), rng.uniform(-1, 1)), st)
    crack = dsp.butter(crack, "high", 1800, 2)
    crack *= np.exp(-t / 1.1)[:, None]
    crack /= np.max(np.abs(crack)) + 1e-9
    y = y + 0.32 * crack
    return (y / np.max(np.abs(y))).astype(np.float32)


def fireworks(length: float, times, seed: int = 5) -> np.ndarray:
    """Secuencia de fuegos: cada tiempo de `times` es el estallido; el silbido empieza antes."""
    rng = np.random.default_rng(seed)
    out = np.zeros((int(length * SR), 2), np.float32)
    for i, tb in enumerate(times):
        p = rng.uniform(-0.8, 0.8)
        ld = rng.uniform(0.9, 1.4)
        if rng.uniform() < 0.8:
            dsp.place(out, dsp.pan(firework_launch(ld, seed + i), p * 0.7), int((tb - ld) * SR), 0.45)
        boom = firework_boom(seed + 100 + i, rng.uniform(0.8, 1.2))
        L = np.array([[np.cos((p + 1) * np.pi / 4) * 1.41, np.sin((p + 1) * np.pi / 4) * 1.41]], np.float32)
        dsp.place(out, boom * np.clip(L, 0.35, 1.0), int(tb * SR), rng.uniform(0.6, 1.0))
    return out

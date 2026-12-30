"""DSP básico: E/S, filtros, reverb, ducking, limitador y sonoridad (todo libre y local)."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal
from scipy.ndimage import minimum_filter1d, uniform_filter1d

SR = 48000
FFMPEG = os.environ.get("FFMPEG", shutil.which("ffmpeg") or "/usr/local/bin/ffmpeg")
FFPROBE = os.environ.get("FFPROBE", shutil.which("ffprobe") or "/usr/local/bin/ffprobe")


def db(x: float) -> float:
    return 10 ** (x / 20.0)


def to_db(x: float) -> float:
    return 20 * np.log10(max(float(x), 1e-12))


# ---------------------------------------------------------------- E/S
def read_wav(path, sr: int = SR, mono: bool = False) -> np.ndarray:
    """Lee cualquier audio (vía ffmpeg si hace falta) a float32 [n, ch] a `sr`."""
    y, fs = sf.read(str(path), dtype="float32", always_2d=True)
    if fs != sr:
        y = resample(y, fs, sr)
    if mono:
        y = y.mean(axis=1, keepdims=True)
    return y


def write_wav(path, y: np.ndarray, sr: int = SR, subtype: str = "FLOAT") -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), np.asarray(y, dtype=np.float32), sr, subtype=subtype)


def resample(y: np.ndarray, fs: int, sr: int) -> np.ndarray:
    from math import gcd

    g = gcd(int(fs), int(sr))
    return signal.resample_poly(y, sr // g, fs // g, axis=0).astype(np.float32)


def stereo(y: np.ndarray) -> np.ndarray:
    y = np.asarray(y, dtype=np.float32)
    if y.ndim == 1:
        y = y[:, None]
    if y.shape[1] == 1:
        y = np.repeat(y, 2, axis=1)
    return y


def pad_to(y: np.ndarray, n: int) -> np.ndarray:
    if len(y) >= n:
        return y[:n]
    pad = np.zeros((n - len(y),) + y.shape[1:], dtype=np.float32)
    return np.concatenate([y, pad])


def place(dst: np.ndarray, src: np.ndarray, start: int, gain: float = 1.0) -> None:
    """Suma `src` en `dst` a partir de la muestra `start` (recorta lo que sobre)."""
    src = stereo(src) if dst.ndim == 2 and dst.shape[1] == 2 else src
    if start < 0:
        src = src[-start:]
        start = 0
    end = min(len(dst), start + len(src))
    if end > start:
        dst[start:end] += gain * src[: end - start]


def pan(y: np.ndarray, p: float) -> np.ndarray:
    """Panorama de potencia constante, p en [-1, 1]."""
    y = np.asarray(y, dtype=np.float32).reshape(-1)
    a = (p + 1) * np.pi / 4
    return np.stack([y * np.cos(a), y * np.sin(a)], axis=1).astype(np.float32)


def ffmpeg_filter(y: np.ndarray, sr: int, afilter: str, out_sr: int | None = None, tmpdir=None) -> np.ndarray:
    """Pasa un array por una cadena de filtros de ffmpeg (WAV float en disco temporal)."""
    import tempfile

    out_sr = out_sr or sr
    with tempfile.TemporaryDirectory(dir=tmpdir) as td:
        src, dst = Path(td) / "in.wav", Path(td) / "out.wav"
        write_wav(src, y, sr)
        run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-af", afilter,
             "-ar", str(out_sr), "-c:a", "pcm_f32le", str(dst)])
        out, _ = sf.read(str(dst), dtype="float32", always_2d=True)
    return out


def run(cmd, **kw) -> subprocess.CompletedProcess:
    res = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if res.returncode != 0:
        raise RuntimeError(f"Fallo al ejecutar {' '.join(map(str, cmd))}\n{res.stderr[-3000:]}")
    return res


# ---------------------------------------------------------------- filtros
def butter(y: np.ndarray, kind: str, freq, order: int = 2, sr: int = SR) -> np.ndarray:
    sos = signal.butter(order, freq, btype=kind, fs=sr, output="sos")
    return signal.sosfilt(sos, y, axis=0).astype(np.float32)


def fade(y: np.ndarray, fade_in: float = 0.0, fade_out: float = 0.0, sr: int = SR) -> np.ndarray:
    y = y.copy()
    n = len(y)
    if fade_in > 0:
        k = min(n, int(fade_in * sr))
        ramp = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, k))).astype(np.float32)
        y[:k] *= ramp[:, None] if y.ndim == 2 else ramp
    if fade_out > 0:
        k = min(n, int(fade_out * sr))
        ramp = (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, k))).astype(np.float32)
        y[n - k:] *= ramp[:, None] if y.ndim == 2 else ramp
    return y


# ---------------------------------------------------------------- reverb
def make_ir(rt60: float, sr: int = SR, predelay: float = 0.02, damp_hz: float = 6000.0,
            seed: int = 7, length: float | None = None, early: bool = True) -> np.ndarray:
    """Respuesta al impulso estéreo sintética (ruido decreciente decorrelacionado + reflexiones tempranas)."""
    rng = np.random.default_rng(seed)
    length = length or min(rt60 * 1.2, 6.0)
    n = int(length * sr)
    t = np.arange(n) / sr
    env = np.exp(-6.91 * t / rt60)
    ir = rng.standard_normal((n, 2)).astype(np.float32) * env[:, None]
    # amortiguación: las altas caen antes
    hi = butter(ir, "high", damp_hz, 1, sr) * np.exp(-6.91 * t / (rt60 * 0.35))[:, None]
    ir = butter(ir, "low", damp_hz, 1, sr) + hi.astype(np.float32)
    ir = butter(ir, "high", 120, 1, sr)
    if early:
        for k, (d, g) in enumerate([(0.007, 0.5), (0.011, 0.4), (0.017, 0.35), (0.023, 0.28), (0.031, 0.2)]):
            i = int(d * sr)
            ir[i, k % 2] += g * 3
            ir[i + int(0.0013 * sr), (k + 1) % 2] += g * 2.4
    ir = np.concatenate([np.zeros((int(predelay * sr), 2), np.float32), ir])
    ir /= np.sqrt(np.sum(ir ** 2) / 2)
    return ir.astype(np.float32)


def reverb(y: np.ndarray, ir: np.ndarray, wet: float) -> np.ndarray:
    """Mezcla dry/wet (wet en proporción de amplitud 0..1). Devuelve estéreo de la misma longitud + cola."""
    y = stereo(y)
    tail = len(ir) - 1
    out = np.zeros((len(y) + tail, 2), np.float32)
    for c in range(2):
        out[:, c] = signal.fftconvolve(y[:, c], ir[:, c])[: len(y) + tail]
    dry = np.zeros_like(out)
    dry[: len(y)] = y
    # escalado del wet a energía similar al dry
    return ((1 - wet) * dry + wet * out).astype(np.float32)


# ---------------------------------------------------------------- envolventes y ducking
def frame_rms(y: np.ndarray, sr: int = SR, hop: float = 0.01, win: float = 0.03) -> np.ndarray:
    m = np.asarray(y, np.float64)
    if m.ndim == 2:
        m = m.mean(axis=1)
    h, w = int(hop * sr), int(win * sr)
    sq = uniform_filter1d(m ** 2, w, mode="constant")
    return np.sqrt(np.maximum(sq[::h], 0))


def voice_activity(voice: np.ndarray, sr: int = SR, hop: float = 0.01, rel_db: float = -38.0) -> np.ndarray:
    """Máscara booleana (por trama de `hop`) donde la voz está activa."""
    r = frame_rms(voice, sr, hop)
    ref = np.percentile(r[r > 0], 95) if np.any(r > 0) else 1.0
    act = r > ref * db(rel_db)
    # cerrar huecos cortos (< 200 ms) entre sílabas
    gap = int(0.2 / hop)
    idx = np.flatnonzero(act)
    for a, b in zip(idx[:-1], idx[1:]):
        if 1 < b - a <= gap:
            act[a:b] = True
    return act


def duck_gain(voice: np.ndarray, n: int, depth_db: float = -12.0, attack: float = 0.15, release: float = 0.4,
              lookahead: float = 0.12, sr: int = SR) -> np.ndarray:
    """Ganancia de ducking (sidechain) a partir de la voz: ataque 150 ms, relajación 400 ms."""
    hop = 0.005
    act = voice_activity(voice, sr, hop)
    shift = int(lookahead / hop)
    act = np.concatenate([act[shift:], np.zeros(shift, bool)]) | act  # anticipa la entrada
    target = np.where(act, depth_db, 0.0)
    g = np.zeros_like(target)
    cur = 0.0
    a_c, r_c = np.exp(-hop / attack), np.exp(-hop / release)
    for i, tv in enumerate(target):
        c = a_c if tv < cur else r_c
        cur = tv + (cur - tv) * c
        g[i] = cur
    t_ctrl = np.arange(len(g)) * hop
    t = np.arange(n) / sr
    return db(np.interp(t, t_ctrl, g, right=0.0)).astype(np.float32)


# ---------------------------------------------------------------- sonoridad y limitador
def lufs(y: np.ndarray, sr: int = SR) -> float:
    import pyloudnorm as pyln

    meter = pyln.Meter(sr)
    return float(meter.integrated_loudness(stereo(y).astype(np.float64)))


def true_peak_db(y: np.ndarray, os_factor: int = 4) -> float:
    up = signal.resample_poly(stereo(y), os_factor, 1, axis=0)
    return to_db(np.max(np.abs(up)))


def limiter(y: np.ndarray, ceiling_db: float = -1.5, lookahead: float = 0.004, release: float = 0.06,
            sr: int = SR) -> np.ndarray:
    """Limitador de pico real con anticipación (sobremuestreo x4 para estimar picos intermuestra)."""
    y = stereo(y)
    ceil = db(ceiling_db)
    up = signal.resample_poly(y, 4, 1, axis=0)
    pk = np.abs(up).max(axis=1).reshape(-1, 4).max(axis=1)[: len(y)]
    pk = pad_to(pk, len(y))
    req = np.minimum(1.0, ceil / np.maximum(pk, 1e-9))
    L = max(1, int(lookahead * sr))
    g = minimum_filter1d(req, 2 * L + 1)
    g = uniform_filter1d(g, L)
    # relajación suave: mínimo deslizante más largo y suavizado
    R = max(1, int(release * sr))
    g2 = uniform_filter1d(minimum_filter1d(req, 2 * R + 1), R)
    g = np.minimum(g, g2)  # ambas son seguras (<= requerido en cada pico); g2 da la relajación suave
    return (y * g[:, None]).astype(np.float32)


def master(y: np.ndarray, target_lufs: float = -16.0, ceiling_db: float = -1.6, sr: int = SR):
    """Normaliza a `target_lufs` y limita el pico real. Devuelve (audio, ganancia lineal aplicada)."""
    y = stereo(y)
    total_gain = 1.0
    for _ in range(4):
        cur = lufs(y, sr)
        g = db(target_lufs - cur)
        y = y * g
        total_gain *= g
        y = limiter(y, ceiling_db, sr=sr)
        if abs(lufs(y, sr) - target_lufs) < 0.1 and true_peak_db(y) <= ceiling_db + 0.1:
            break
    return y.astype(np.float32), total_gain


def ebur128(path) -> dict:
    """Mide con ffmpeg (EBU R128): sonoridad integrada, LRA y pico real del archivo final."""
    res = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(path), "-af", "ebur128=peak=true",
                          "-f", "null", "-"], capture_output=True, text=True)
    txt = res.stderr[res.stderr.rfind("Summary:"):]
    i = float(re.search(r"I:\s+(-?[\d.]+) LUFS", txt).group(1))
    lra = float(re.search(r"LRA:\s+(-?[\d.]+) LU", txt).group(1))
    tp = float(re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", txt).group(1))
    return {"lufs": i, "lra": lra, "truePeak": tp}


def ffprobe(path) -> dict:
    res = run([FFPROBE, "-v", "error", "-show_entries",
               "stream=codec_name,sample_rate,channels,bit_rate:format=duration,bit_rate",
               "-of", "json", str(path)])
    return json.loads(res.stdout)


def encode_mp3(wav, mp3) -> None:
    Path(mp3).parent.mkdir(parents=True, exist_ok=True)
    run([FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", str(wav), "-map_metadata", "-1",
         "-c:a", "libmp3lame", "-b:a", "320k", "-ar", "48000", "-ac", "2", str(mp3)])

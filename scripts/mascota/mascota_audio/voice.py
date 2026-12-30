"""Locución: síntesis local con Kokoro (Apache-2.0) o grabación profesional, y procesado de voz.

Voz original (no imita a ningún presentador): voz masculina «em_alex» de Kokoro, idioma «es»,
bajada 2,5 semitonos con preservación de formantes y ecualizada para un timbre grave, cálido y elegante.
"""
from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf

from . import dsp

KOKORO_URLS = {
    "kokoro-v1.0.onnx": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx",
    "voices-v1.0.bin": "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin",
}
VOICE = os.environ.get("KOKORO_VOICE", "em_alex")
SPEED = float(os.environ.get("KOKORO_SPEED", "0.92"))
PITCH_SEMITONES = float(os.environ.get("VOZ_SEMITONOS", "-2.5"))

# Ortografía usada SOLO para la síntesis (Kokoro/espeak lee «Gastrobar» como una palabra: «gastrobár»).
TTS_SPELLING = {"GastroBar Torero": "Gastrobar Torero"}


@dataclass
class Sentence:
    text: str
    pause_after: float = 0.38


@dataclass
class VoiceTrack:
    audio: np.ndarray            # voz procesada, mono, 48 kHz, empieza en t=0 de la voz (sin silencio inicial)
    sentences: list = field(default_factory=list)  # [{text, startMs, endMs}] relativos a la voz
    source: str = "kokoro"


def _kokoro():
    from kokoro_onnx import Kokoro

    d = Path(os.environ.get("KOKORO_DIR", Path(__file__).resolve().parents[3] / ".cache" / "kokoro"))
    model, voices = d / "kokoro-v1.0.onnx", d / "voices-v1.0.bin"
    if not model.exists() or not voices.exists():
        raise SystemExit(
            f"No se encuentran los modelos de Kokoro en {d}.\n"
            "Descárgalos (gratuitos, licencia Apache-2.0) y/o indica la carpeta con KOKORO_DIR:\n"
            + "\n".join(f"  curl -L -o {d / k} {u}" for k, u in KOKORO_URLS.items())
        )
    return Kokoro(str(model), str(voices))


_KOKORO = None


def tts_sentence(text: str, cache_dir: Path) -> np.ndarray:
    """Sintetiza una frase (24 kHz) con caché en disco."""
    global _KOKORO
    spoken = text
    for k, v in TTS_SPELLING.items():
        spoken = spoken.replace(k, v)
    key = hashlib.sha1(f"{VOICE}|{SPEED}|es|{spoken}".encode()).hexdigest()[:16]
    path = cache_dir / f"{key}.wav"
    if path.exists():
        y, _ = sf.read(str(path), dtype="float32")
        return y
    if _KOKORO is None:
        _KOKORO = _kokoro()
    y, sr = _KOKORO.create(spoken, voice=VOICE, speed=SPEED, lang="es")
    assert sr == 24000
    cache_dir.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), y, sr, subtype="FLOAT")
    return y.astype(np.float32)


def trim(y: np.ndarray, sr: int, rel_db: float = -42.0, keep: float = 0.02) -> np.ndarray:
    r = dsp.frame_rms(y, sr, 0.005, 0.01)
    on = np.flatnonzero(r > r.max() * dsp.db(rel_db))
    if len(on) == 0:
        return y
    a = max(0, int((on[0] * 0.005 - keep) * sr))
    b = min(len(y), int((on[-1] * 0.005 + 0.01 + keep * 2) * sr))
    return y[a:b]


def process_voice(y24: np.ndarray, sr_in: int = 24000) -> np.ndarray:
    """Cadena de presentador: tono −2,5 st (formantes preservados), HPF 70 Hz, calidez, presencia,
    de-esser suave y compresión ratio 3. Devuelve mono 48 kHz (sin reverb)."""
    ratio = 2 ** (PITCH_SEMITONES / 12)
    chain = ",".join([
        "aresample=48000:resampler=soxr" if _has_soxr() else "aresample=48000",
        f"rubberband=pitch={ratio:.6f}:formant=preserved:pitchq=quality:transients=smooth:window=standard",
        "highpass=f=70:poles=2",
        "lowshelf=f=150:g=2:t=s:w=0.7",
        "equalizer=f=3000:t=q:w=1.0:g=1.5",
        "equalizer=f=7000:t=q:w=1.4:g=-2",
        "deesser=i=0.25:m=0.5:f=0.5",
        "acompressor=threshold=-22dB:ratio=3:attack=8:release=160:knee=4:makeup=1.5",
    ])
    pad = np.zeros(int(0.25 * sr_in), np.float32)  # margen para la latencia del filtro
    out = dsp.ffmpeg_filter(np.concatenate([pad, y24, pad]), sr_in, chain, 48000)[:, 0]
    return out


_SOXR = None


def _has_soxr() -> bool:
    global _SOXR
    if _SOXR is None:
        r = dsp.run([dsp.FFMPEG, "-hide_banner", "-h", "filter=aresample"])
        _SOXR = "soxr" in r.stdout
    return _SOXR


def segments(y: np.ndarray, sr: int = dsp.SR, min_gap: float = 0.22, rel_db: float = -36.0):
    """Tramos con voz (inicio/fin en muestras), separados por silencios >= min_gap."""
    hop = 0.005
    r = dsp.frame_rms(y, sr, hop, 0.015)
    act = r > np.percentile(r[r > 0], 95) * dsp.db(rel_db)
    idx = np.flatnonzero(act)
    if len(idx) == 0:
        return []
    segs, s, prev = [], idx[0], idx[0]
    for i in idx[1:]:
        if (i - prev) * hop > min_gap:
            segs.append((s, prev))
            s = i
        prev = i
    segs.append((s, prev))
    return [(int(a * hop * sr), int((b * hop + 0.015) * sr)) for a, b in segs if (b - a) * hop > 0.08]


def synth_track(sentences: list[Sentence], cache_dir: Path) -> VoiceTrack:
    """Síntesis frase a frase + pausas naturales; procesa la pista completa y mide las frases."""
    sr = 24000
    parts, plan = [], []
    pos = 0
    for s in sentences:
        y = trim(tts_sentence(s.text, cache_dir), sr)
        plan.append((pos, pos + len(y)))
        parts.append(y)
        gap = np.zeros(int(s.pause_after * sr), np.float32)
        parts.append(gap)
        pos += len(y) + len(gap)
    raw = np.concatenate(parts[:-1])  # sin la última pausa
    proc = process_voice(raw, sr)
    # alinear: buscar el desfase del procesado (relleno 0,25 s + latencia) por correlación de envolventes
    proc = _align_to(raw, sr, proc)
    proc = proc[: int(len(raw) * dsp.SR / sr) + int(0.05 * dsp.SR)]
    sents = measure_sentences(proc, [(a * 2, b * 2) for a, b in plan], [s.text for s in sentences])
    return VoiceTrack(audio=proc.astype(np.float32), sentences=sents, source=f"kokoro:{VOICE}@{SPEED}")


def _align_to(raw24: np.ndarray, sr: int, proc48: np.ndarray) -> np.ndarray:
    ref = dsp.resample(raw24[:, None], sr, dsp.SR)[:, 0]
    e1 = dsp.frame_rms(ref, dsp.SR, 0.001, 0.004)
    e2 = dsp.frame_rms(proc48, dsp.SR, 0.001, 0.004)
    from scipy import signal as sg

    c = sg.correlate(e2, e1, mode="full", method="fft")
    lag = int(np.argmax(c)) - (len(e1) - 1)  # en ms
    start = max(0, int(lag * dsp.SR / 1000))
    return proc48[start:]


def measure_sentences(y: np.ndarray, plan, texts, sr: int = dsp.SR):
    """Inicio/fin sonoros reales de cada frase dentro de su ventana prevista (±150 ms)."""
    hop = 0.002
    r = dsp.frame_rms(y, sr, hop, 0.01)
    thr = np.percentile(r[r > 0], 95) * dsp.db(-34)
    out = []
    for (a, b), t in zip(plan, texts):
        lo, hi = max(0, int((a / sr - 0.15) / hop)), min(len(r), int((b / sr + 0.15) / hop))
        act = np.flatnonzero(r[lo:hi] > thr)
        if len(act) == 0:
            s_ms, e_ms = a / sr * 1000, b / sr * 1000
        else:
            s_ms = (lo + act[0]) * hop * 1000
            e_ms = (lo + act[-1]) * hop * 1000 + 5
        out.append({"text": t, "startMs": round(s_ms), "endMs": round(e_ms)})
    return out


def recorded_track(path: Path, texts: list[str]) -> VoiceTrack:
    """Grabación profesional: solo HPF suave; las frases se detectan por las pausas."""
    y = dsp.read_wav(path, dsp.SR, mono=True)[:, 0]
    y = dsp.ffmpeg_filter(y, dsp.SR, "highpass=f=60:poles=2")[:, 0]
    y = trim(y, dsp.SR, -45, 0.01)
    segs = segments(y)
    if len(segs) >= len(texts):
        # agrupar tramos en tantas frases como textos, cortando en las pausas más largas
        gaps = sorted(range(len(segs) - 1), key=lambda i: segs[i + 1][0] - segs[i][1], reverse=True)
        cuts = sorted(gaps[: len(texts) - 1])
        groups, s = [], 0
        for c in cuts + [len(segs) - 1]:
            groups.append((segs[s][0], segs[c][1]))
            s = c + 1
    else:
        groups = segs + [segs[-1]] * (len(texts) - len(segs))
    sents = [{"text": t, "startMs": round(a / dsp.SR * 1000), "endMs": round(b / dsp.SR * 1000)}
             for t, (a, b) in zip(texts, groups)]
    return VoiceTrack(audio=y.astype(np.float32), sentences=sents, source=f"grabación:{path.name}")


def median_f0(y: np.ndarray, sr: int = dsp.SR) -> float:
    import librosa

    yy = dsp.resample(y[:, None], sr, 16000)[:, 0]
    f0, voiced, _ = librosa.pyin(yy, fmin=50, fmax=300, sr=16000, frame_length=1024)
    return float(np.nanmedian(f0[voiced])) if np.any(voiced) else float("nan")


def presenter_room(y: np.ndarray, wet: float = 0.10) -> np.ndarray:
    """Sala/placa corta y sutil (wet 10 %, predelay 20 ms, RT ~0,7 s), estéreo."""
    ir = dsp.make_ir(0.7, predelay=0.02, damp_hz=5000, seed=11, length=1.0)
    out = dsp.reverb(y, ir, wet)
    return out

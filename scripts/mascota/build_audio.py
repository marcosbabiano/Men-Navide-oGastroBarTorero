#!/usr/bin/env python3
"""Genera las pistas de audio del espectáculo de Nochevieja de GastroBar Torero.

Salidas:
  public/nochevieja/audio/{bienvenida,mascota,uvas,campanadas,celebracion}.mp3  (320 kbps, 48 kHz, estéreo, −16 LUFS, ≤ −1 dBTP)
  scripts/mascota/build/*.wav                      (masters 48 kHz)
  scripts/mascota/build/mascota-voz.wav            (solo voz procesada, mono 48 kHz, mismo t=0 que la mezcla: lip-sync)
  scripts/mascota/build/mascota-mix.wav            (mezcla final estéreo 48 kHz)
  scripts/mascota/build/mascota-timeline.json      (tiempos medidos sobre el audio)
  scripts/mascota/build/audio-manifest.json        (duraciones, sonoridad, pico real, tiempos de campanadas)

Uso:
  KOKORO_DIR=/ruta/a/modelos python3 scripts/mascota/build_audio.py [--cues welcome,mascot,...]

Si existe scripts/mascota/voz/<nombre>.wav (bienvenida, mascota, uvas, celebracion) se usa esa grabación
profesional en lugar de la voz sintética. Todo es local y gratuito (sin servicios de pago ni TTS en red).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from mascota_audio import cues, dsp, voice  # noqa: E402

BUILD = HERE / "build"
PUBLIC = ROOT / "public" / "nochevieja" / "audio"
VOZ_DIR = HERE / "voz"
CACHE = ROOT / ".cache" / "mascota-tts"
TARGET_LUFS = -16.0
CEILING = -1.6  # margen bajo −1 dBTP para la codificación MP3

TEXTS = {
    "welcome": [
        ("Muy buenas noches y bienvenidos a la Nochevieja de GastroBar Torero.", 0.42),
        ("Gracias por despedir el año con nosotros.", 0.40),
        ("Poneos cómodos y disfrutad de la noche, porque esto no ha hecho más que empezar.", 0.0),
    ],
    "mascot": [
        ("Muy buenas noches a todos.", 0.6),
        ("Nos encontramos a escasas horas de dar la bienvenida a un nuevo año.", 0.6),
        ("Una noche especial, llena de ilusión, buenos deseos y, sobre todo, de momentos que merecen ser celebrados.", 0.6),
        ("Desde GastroBar Torero queremos invitarles a disfrutar de esta velada tan especial y a prepararse para uno de los momentos más esperados de la noche.", 0.6),
        ("Les recomendamos tener a punto sus doce uvas, brindar con quienes tienen a su lado y dejarse llevar por la magia de esta celebración.", 0.6),
        ("Porque esta noche no solo despedimos un año… damos la bienvenida a todo lo bueno que está por venir.", 0.6),
        ("En GastroBar Torero ya está todo preparado.", 0.6),
        ("Disfruten, celebren y, sobre todo, vivan este momento con nosotros.", 0.6),
        ("Y ahora… ha llegado el momento.", 0.6),
        ("¡Señoras y señores, bienvenidos a las precampanadas de GastroBar Torero!", 0.6),
        ("¡Que comiencen las campanadas!", 0.6),
    ],
    "grapes": [
        ("Atención, por favor.", 0.62),
        ("Faltan muy pocos minutos para las campanadas.", 0.38),
        ("Id preparando vuestras doce uvas y estad atentos a las pantallas.", 0.42),
        ("Primero sonarán los cuartos y, después, las doce campanadas: una uva por cada campanada.", 0.0),
    ],
    "newyear": [
        ("¡Feliz Año Nuevo!", 0.40),
        ("¡Feliz dos mil veintisiete a todos desde GastroBar Torero!", 0.0),
    ],
}
FILES = {"welcome": "bienvenida", "mascot": "mascota", "grapes": "uvas", "chimes": "campanadas", "newyear": "celebracion"}
LABELS = {"welcome": "Locución de bienvenida", "mascot": "Presentación de la mascota", "grapes": "Anuncio de las uvas",
          "chimes": "Campanadas", "newyear": "Celebración de Año Nuevo"}


def get_voice(cue: str):
    texts = [t for t, _ in TEXTS[cue]]
    rec = VOZ_DIR / f"{FILES[cue]}.wav"
    if rec.exists():
        print(f"  · usando grabación profesional {rec.relative_to(ROOT)}")
        return voice.recorded_track(rec, texts)
    return voice.synth_track([voice.Sentence(t, p) for t, p in TEXTS[cue]], CACHE)


def finish(cue: str, mix: np.ndarray, report: dict) -> tuple[np.ndarray, float]:
    """Masteriza, guarda WAV 48 kHz y MP3, y mide el archivo final."""
    name = FILES[cue]
    out, gain = dsp.master(mix, TARGET_LUFS, CEILING)
    wav = BUILD / f"{name}.wav"
    dsp.write_wav(wav, out, subtype="PCM_24")
    mp3 = PUBLIC / f"{name}.mp3"
    ceiling = CEILING
    for _ in range(3):
        dsp.encode_mp3(wav, mp3)
        m = dsp.ebur128(mp3)
        if m["truePeak"] <= -1.0:
            break
        ceiling -= 0.4  # la codificación subió el pico: limitar algo más y repetir
        out, gain = dsp.master(mix, TARGET_LUFS, ceiling)
        dsp.write_wav(wav, out, subtype="PCM_24")
    probe = dsp.ffprobe(mp3)
    st = probe["streams"][0]
    clip = int(np.sum(np.abs(out) >= 0.999))
    report.update({
        "file": f"/nochevieja/audio/{name}.mp3",
        "label": LABELS[cue],
        "durationMs": round(len(out) / dsp.SR * 1000),
        "lufs": m["lufs"],
        "truePeak": m["truePeak"],
        "lra": m["lra"],
        "mp3": {"codec": st["codec_name"], "sampleRate": int(st["sample_rate"]), "channels": st["channels"],
                "bitRate": int(st.get("bit_rate", 0)), "probeDurationMs": round(float(probe["format"]["duration"]) * 1000)},
        "clippedSamples": clip,
    })
    print(f"  · {name}.mp3: {report['durationMs']} ms, {m['lufs']} LUFS, TP {m['truePeak']} dBTP, LRA {m['lra']} LU")
    return out, gain


def verify_chimes(mp3: Path, info: dict) -> dict:
    """Detecta los golpes de las 12 campanadas en el MP3 decodificado y comprueba el intervalo de 3 s."""
    y = dsp.read_wav(mp3).mean(axis=1)
    hp = dsp.butter(y, "high", 1200, 4)  # el golpe del badajo marca el ataque
    hop = 0.0005
    r = dsp.frame_rms(hp, dsp.SR, hop, 0.002)
    onsets = []
    for i in range(info["count"]):
        exp = (info["firstChimeMs"] + i * info["intervalMs"]) / 1000
        a, b = int((exp - 0.25) / hop), int((exp + 0.25) / hop)
        seg = r[a:b]
        base = np.median(r[a:int((exp - 0.05) / hop)])
        k = np.flatnonzero(seg > base + (seg.max() - base) * 0.3)
        onsets.append((a + k[0]) * hop * 1000)
    d = np.diff(onsets)
    return {"onsetsMs": [round(o, 1) for o in onsets], "spacingMs": {"min": round(float(d.min()), 2),
            "max": round(float(d.max()), 2)}, "maxSpacingErrorMs": round(float(np.max(np.abs(d - info["intervalMs"]))), 2),
            "firstOnsetErrorMs": round(onsets[0] - info["firstChimeMs"], 2)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cues", default="welcome,mascot,grapes,chimes,newyear")
    args = ap.parse_args()
    todo = [c.strip() for c in args.cues.split(",") if c.strip()]
    BUILD.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    man_path = BUILD / "audio-manifest.json"
    manifest = json.loads(man_path.read_text()) if man_path.exists() else {"cues": {}}
    manifest.setdefault("cues", {})
    stats = manifest.setdefault("stats", {})

    for cue in todo:
        print(f"[{cue}] {LABELS[cue]}")
        rep: dict = {}
        if cue == "chimes":
            mix, info = cues.chimes()
            finish(cue, mix, rep)
            ver = verify_chimes(PUBLIC / "campanadas.mp3", info)
            manifest["chimes"] = {k: info[k] for k in ("firstChimeMs", "intervalMs", "count")}
            stats["chimes"] = {"cuartosMs": info["cuartosMs"], "humHz": cues.HOUR_PRIME / 2, **ver}
            print(f"  · campanadas: primera a {info['firstChimeMs']} ms; error máx. de intervalo {ver['maxSpacingErrorMs']} ms")
            rep["text"] = ""
            manifest["cues"][cue] = rep
            continue
        vt = get_voice(cue)
        f0 = voice.median_f0(vt.audio)
        fn = getattr(cues, cue)
        mx, info = fn(vt)
        out, gain = finish(cue, info["mix"], rep)
        rep["text"] = " ".join(t for t, _ in TEXTS[cue])
        manifest["cues"][cue] = rep
        voz = mx.voice_dry * gain
        pk = np.max(np.abs(voz))
        if pk > 0.98:
            voz *= 0.98 / pk
        dsp.write_wav(BUILD / f"{FILES[cue]}-voz.wav", voz[:, None], subtype="PCM_24")
        stats[cue] = {"voice": vt.source, "medianF0Hz": round(f0, 1), "duckDb": mx.duck_db,
                      "voiceOverMusic": mx.margin, "voiceStartMs": info["voiceStartMs"]}
        print(f"  · F0 mediana {f0:.1f} Hz; voz sobre música {mx.margin}; ducking {mx.duck_db} dB")
        if cue == "mascot":
            off = info["voiceOffsetMs"]
            tl = {
                "durationMs": rep["durationMs"],
                "voiceStartMs": info["voiceStartMs"],
                "toastMs": info["toastMs"],
                "hitMs": info["hitMs"],
                "sentences": [{"text": s["text"], "startMs": s["startMs"] + off, "endMs": s["endMs"] + off}
                              for s in vt.sentences],
            }
            # comprobar sobre la voz final (mismo t=0) los inicios/finales sonoros
            tl = remeasure(voz, tl)
            (BUILD / "mascota-timeline.json").write_text(json.dumps(tl, ensure_ascii=False, indent=2) + "\n")
            dsp.write_wav(BUILD / "mascota-mix.wav", out, subtype="PCM_24")
            manifest["mascot"] = tl
            print(f"  · timeline: voz {tl['voiceStartMs']} ms, brindis {tl['toastMs']} ms, golpe {tl['hitMs']} ms")

    manifest["cues"] = {k: manifest["cues"][k] for k in FILES if k in manifest["cues"]}
    manifest["format"] = {"codec": "mp3", "bitrateKbps": 320, "sampleRate": 48000, "channels": 2,
                          "targetLufs": TARGET_LUFS, "maxTruePeakDb": -1.0}
    man_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(f"Manifiesto: {man_path.relative_to(ROOT)}")


def remeasure(voz: np.ndarray, tl: dict) -> dict:
    """Vuelve a medir inicio/fin sonoros de cada frase sobre la voz final (umbral −34 dB del p95)."""
    plan = [(int(s["startMs"] * 48), int(s["endMs"] * 48)) for s in tl["sentences"]]
    sents = voice.measure_sentences(voz, plan, [s["text"] for s in tl["sentences"]])
    tl = dict(tl)
    tl["sentences"] = sents
    tl["voiceStartMs"] = sents[0]["startMs"]
    tl["toastMs"] = sents[-1]["startMs"]
    tl["hitMs"] = sents[-1]["endMs"]
    return tl


if __name__ == "__main__":
    main()

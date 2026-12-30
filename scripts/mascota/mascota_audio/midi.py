"""Partituras MIDI (tiempo en segundos: tempo fijo de 60 ppm) y render con FluidSynth + FluidR3_GM (MIT)."""
from __future__ import annotations

import os
import tempfile
from pathlib import Path

import mido
import numpy as np

from . import dsp

SF2 = os.environ.get("SF2", "/usr/share/sounds/sf2/FluidR3_GM.sf2")
FLUIDSYNTH = os.environ.get("FLUIDSYNTH", "fluidsynth")
TPB = 960  # ticks por segundo (tempo 60 ppm)

# Programas General MIDI usados
STRINGS, SLOW_STRINGS, HARP, TIMPANI, CHOIR = 48, 49, 46, 47, 52
CELESTA, GLOCK, VIBES, TUBULAR = 8, 9, 11, 14
TRUMPET, TROMBONE, FRENCH_HORN, BRASS, WARM_PAD = 56, 57, 60, 61, 89
DRUMS = 9  # canal de percusión
CRASH, SPLASH, RIDE_BELL, CHINA, CRASH2, SUS_CYMBAL = 49, 55, 53, 52, 57, 49


def n(name: str) -> int:
    """'D4' -> 62 (C4 = 60)."""
    names = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
    s = name.strip()
    p = names[s[0].upper()]
    i = 1
    while i < len(s) and s[i] in "#b":
        p += 1 if s[i] == "#" else -1
        i += 1
    return 12 * (int(s[i:]) + 1) + p


class Score:
    def __init__(self):
        self.ev: list[tuple[float, int, mido.Message]] = []
        self.end = 0.0

    def _add(self, t: float, order: int, msg: mido.Message):
        self.ev.append((max(0.0, t), order, msg))
        self.end = max(self.end, t)

    def instrument(self, ch: int, program: int, vol: int = 100, pan: int = 64, reverb: int = 70,
                   chorus: int = 0, expr: int = 127, t: float = 0.0):
        if ch != DRUMS:
            self._add(t, 0, mido.Message("program_change", channel=ch, program=program))
        for cc, v in ((7, vol), (10, pan), (91, reverb), (93, chorus), (11, expr)):
            self._add(t, 1, mido.Message("control_change", channel=ch, control=cc, value=int(v)))

    def note(self, ch: int, t: float, dur: float, pitch, vel: int = 90):
        p = n(pitch) if isinstance(pitch, str) else int(pitch)
        vel = int(np.clip(vel, 1, 127))
        self._add(t, 3, mido.Message("note_on", channel=ch, note=p, velocity=vel))
        self._add(t + dur, 2, mido.Message("note_off", channel=ch, note=p, velocity=0))

    def chord(self, ch: int, t: float, dur: float, pitches, vel: int = 80, spread: float = 0.0):
        for i, p in enumerate(pitches):
            self.note(ch, t + i * spread, dur, p, vel)

    def cc(self, ch: int, t: float, control: int, value: int):
        self._add(t, 1, mido.Message("control_change", channel=ch, control=control, value=int(np.clip(value, 0, 127))))

    def ramp(self, ch: int, t0: float, t1: float, v0: int, v1: int, control: int = 11, steps: int | None = None):
        steps = steps or max(2, int((t1 - t0) * 20))
        for i in range(steps + 1):
            a = i / steps
            self.cc(ch, t0 + a * (t1 - t0), control, round(v0 + (v1 - v0) * a))

    def gliss(self, ch: int, t: float, dur: float, pitches, vel: int = 70, ring: float = 2.0, crescendo=True):
        k = len(pitches)
        for i, p in enumerate(pitches):
            v = vel * (0.6 + 0.4 * i / max(1, k - 1)) if crescendo else vel
            self.note(ch, t + dur * i / k, ring, p, int(v))

    def save(self, path: Path, tail: float = 4.0):
        mid = mido.MidiFile(ticks_per_beat=TPB)
        tr = mido.MidiTrack()
        mid.tracks.append(tr)
        tr.append(mido.MetaMessage("set_tempo", tempo=1_000_000, time=0))
        evs = sorted(self.ev, key=lambda e: (round(e[0] * TPB), e[1]))
        last = 0
        for t, _, msg in evs:
            tick = round(t * TPB)
            tr.append(msg.copy(time=tick - last))
            last = tick
        # evento final para que FluidSynth renderice las colas
        end_tick = round((self.end + tail) * TPB)
        tr.append(mido.Message("control_change", channel=15, control=7, value=0, time=end_tick - last))
        tr.append(mido.MetaMessage("end_of_track", time=0))
        mid.save(str(path))


def render(score: Score, length: float, gain: float = 0.5, keep_midi: Path | None = None) -> np.ndarray:
    """Renderiza a 48 kHz estéreo float32 con la longitud exacta `length` (s)."""
    with tempfile.TemporaryDirectory() as td:
        mpath = Path(keep_midi) if keep_midi else Path(td) / "score.mid"
        mpath.parent.mkdir(parents=True, exist_ok=True)
        score.save(mpath, tail=max(0.5, length - score.end + 0.5))
        out = Path(td) / "out.wav"
        dsp.run([FLUIDSYNTH, "-ni", "-q", "-F", str(out), "-r", "48000", "-g", str(gain), "-O", "float",
                 "-R", "1", "-C", "1", SF2, str(mpath)])
        y = dsp.read_wav(out)
    return dsp.pad_to(dsp.stereo(y), int(round(length * dsp.SR)))

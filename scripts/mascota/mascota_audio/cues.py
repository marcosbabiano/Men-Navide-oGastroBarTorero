"""Diseño de las cinco pistas del espectáculo (bienvenida, mascota, uvas, campanadas, celebración)."""
from __future__ import annotations

import numpy as np

from . import dsp, synth
from . import midi as M
from .midi import Score, n

SR = dsp.SR

# Voicings (re mayor: cálido, festivo y brillante)
CH = {
    "D": ["D2", "A2", "D3", "F#3", "A3", "D4"],
    "Bm": ["B1", "F#2", "B2", "D3", "F#3", "B3"],
    "G": ["G1", "D2", "G2", "B2", "D3", "G3"],
    "Gmaj7": ["G1", "D2", "F#2", "B2", "D3", "F#3"],
    "D/F#": ["F#1", "D2", "A2", "D3", "F#3", "A3"],
    "Em7": ["E1", "B1", "D2", "G2", "B2", "E3"],
    "Asus": ["A1", "E2", "A2", "D3", "E3", "A3"],
    "A": ["A1", "E2", "A2", "C#3", "E3", "A3"],
    "A7": ["A1", "E2", "G2", "C#3", "E3", "A3"],
}
SPARKLE = ["A5", "D6", "F#6", "A6", "B6", "D7", "E6", "F#6"]


def up(p: str, octaves: int) -> int:
    return n(p) + 12 * octaves


def strings_bed(s: Score, chords, t0: float, t1: float, vel: int = 62, swell: bool = True):
    """Colchón de cuerdas (graves en 48, agudos un octava arriba en 49) repartido entre t0 y t1."""
    step = (t1 - t0) / len(chords)
    for i, c in enumerate(chords):
        t = t0 + i * step
        notes = CH[c]
        for p in notes[:3]:
            s.note(0, t, step + 0.25, up(p, 1), vel)
        for p in notes[3:]:
            s.note(1, t, step + 0.25, up(p, 1), vel - 6)
        if swell:
            s.ramp(1, t, t + step * 0.5, 92, 108)
            s.ramp(1, t + step * 0.5, t + step, 108, 96)


def setup_strings(s: Score, vol=100, reverb=90):
    s.instrument(0, M.STRINGS, vol=vol, pan=52, reverb=reverb, chorus=20)
    s.instrument(1, M.SLOW_STRINGS, vol=vol, pan=76, reverb=reverb, chorus=30)


def sparkle(s: Score, ch: int, t0: float, t1: float, seed: int = 0, vel: int = 60, notes=None):
    rng = np.random.default_rng(seed)
    notes = notes or SPARKLE
    k = max(3, int((t1 - t0) * 5))
    for i in range(k):
        s.note(ch, t0 + (t1 - t0) * i / k + rng.uniform(0, 0.04), 1.5, rng.choice(notes), int(vel * rng.uniform(0.7, 1.0)))


def harp_gliss(s: Score, ch: int, t: float, dur: float, lo="D3", hi="D6", vel=72, down=False):
    scale = [0, 2, 4, 7, 9]  # pentatónica de re: gliss limpio
    base = n(lo)
    notes, p = [], base
    while p <= n(hi):
        for d in scale:
            if base + d + 12 * ((p - base) // 12) <= n(hi):
                notes.append(base + d + 12 * ((p - base) // 12))
        p += 12
    notes = sorted(set(notes))
    if down:
        notes = notes[::-1]
    s.gliss(ch, t, dur, notes, vel, ring=2.5)


# ---------------------------------------------------------------- mezcla común
def measure_onset(y: np.ndarray, around: float, win: float = 0.15, rel: float = 0.25) -> float:
    """Primer instante (s) en que la envolvente supera `rel` del máximo local, cerca de `around`."""
    hop = 0.0005
    r = dsp.frame_rms(y, SR, hop, 0.002)
    a, b = max(0, int((around - win) / hop)), min(len(r), int((around + win) / hop))
    seg = r[a:b]
    i = np.flatnonzero(seg > seg.max() * rel)
    return (a + (i[0] if len(i) else 0)) * hop


def align(y: np.ndarray, measured: float, target: float) -> np.ndarray:
    """Desplaza `y` para que el ataque medido caiga exactamente en `target`."""
    shift = int(round((target - measured) * SR))
    out = np.zeros_like(y)
    if shift >= 0:
        out[shift:] = y[: len(y) - shift]
    else:
        out[: len(y) + shift] = y[-shift:]
    return out


def norm_lufs(y: np.ndarray, target: float) -> np.ndarray:
    if not np.any(np.abs(y) > 1e-6):
        return y
    return (y * dsp.db(target - dsp.lufs(y))).astype(np.float32)


class Mix:
    """Voz (con sala sutil) + música en dos capas: «bed» (con ducking) y «acc» (acentos fuera de la voz)."""

    def __init__(self, length: float, voice_mono: np.ndarray | None, voice_start: float):
        self.n = int(round(length * SR))
        self.voice_start = voice_start
        self.voice_dry = np.zeros(self.n, np.float32)
        if voice_mono is not None:
            dsp.place(self.voice_dry, voice_mono, int(round(voice_start * SR)))
        self.bed = np.zeros((self.n, 2), np.float32)
        self.acc = np.zeros((self.n, 2), np.float32)

    def build(self, voice_lufs=-20.0, bed_lufs=-26.0, acc_lufs=-22.0, duck_db=-12.0, min_margin_db=12.0,
              fade_out=1.5, acc_guard=None):
        """acc_guard: [(t, dB), ...] envolvente para los acentos (p. ej. apagar colas de platos bajo la voz)."""
        has_voice = np.any(np.abs(self.voice_dry) > 1e-6)
        if has_voice:
            self.voice_dry = norm_lufs(self.voice_dry, voice_lufs)
        bed = norm_lufs(self.bed, bed_lufs)
        acc = norm_lufs(self.acc, acc_lufs)
        if acc_guard:
            tt = np.arange(self.n) / SR
            ts, gs = zip(*acc_guard)
            acc = acc * dsp.db(np.interp(tt, ts, gs))[:, None].astype(np.float32)
        voice = dsp.pad_to(synth_room(self.voice_dry), self.n) if has_voice else np.zeros((self.n, 2), np.float32)
        depth = duck_db
        while True:
            g = dsp.duck_gain(self.voice_dry, self.n, depth) if has_voice else np.ones(self.n, np.float32)
            music = bed * g[:, None] + acc
            margin = voice_music_margin(self.voice_dry, music) if has_voice else None
            if margin is None or margin["energyDb"] >= min_margin_db or depth <= -24:
                break
            depth -= 2.0
        mix = dsp.fade(voice + music, 0.005, fade_out)
        self.music = music
        self.voice_wet = voice
        self.duck_db = depth
        self.margin = margin
        return mix


def synth_room(voice_dry: np.ndarray) -> np.ndarray:
    from .voice import presenter_room

    return presenter_room(voice_dry)


def voice_music_margin(voice_dry: np.ndarray, music: np.ndarray) -> dict:
    """Diferencia voz/música en las zonas con voz: energía total y percentil 10 por trama (dB)."""
    hop = 0.02
    act = dsp.voice_activity(voice_dry, SR, hop, rel_db=-30)
    rv = dsp.frame_rms(voice_dry, SR, hop, 0.04)
    rm = dsp.frame_rms(music, SR, hop, 0.04)
    k = min(len(act), len(rv), len(rm))
    act, rv, rm = act[:k], rv[:k], rm[:k]
    strict = act & (rv > np.percentile(rv[act], 30))
    e = 10 * np.log10(np.sum(rv[act] ** 2) / (np.sum(rm[act] ** 2) + 1e-20))
    per = 20 * np.log10((rv[strict] + 1e-12) / (rm[strict] + 1e-12))
    return {"energyDb": round(float(e), 1), "p10FrameDb": round(float(np.percentile(per, 10)), 1)}


# ---------------------------------------------------------------- 1. bienvenida
def welcome(voice) -> tuple[Mix, dict]:
    vstart = 1.5
    vlen = len(voice.audio) / SR
    vend = vstart + vlen
    length = vend + 2.6
    mx = Mix(length, voice.audio, vstart)

    s = Score()
    setup_strings(s, vol=96)
    s.instrument(2, M.HARP, vol=100, pan=40, reverb=80)
    s.ramp(0, 0.0, 1.4, 40, 110)
    harp_gliss(s, 2, 0.05, 1.1, "D3", "A5", vel=70)
    strings_bed(s, ["D", "Bm", "G", "Asus", "A"], 0.0, vend + 0.1, vel=60)
    mx.bed += M.render(s, length)

    a = Score()
    setup_strings(a, vol=100)
    a.instrument(2, M.HARP, vol=100, pan=40, reverb=80)
    a.instrument(3, M.CELESTA, vol=95, pan=84, reverb=90)
    t = vend + 0.12
    for p in CH["D"]:
        a.note(0 if n(p) < n("D3") else 1, t, length - t, up(p, 1), 64)
    a.ramp(1, t, length, 105, 70)
    harp_gliss(a, 2, t, 0.9, "D4", "D6", vel=66)
    sparkle(a, 3, t + 0.5, t + 1.8, seed=4, vel=56)
    mx.acc += M.render(a, length)
    mix = mx.build(bed_lufs=-27.0, acc_lufs=-25.0, fade_out=1.3)
    return mx, {"mix": mix, "voiceStartMs": round(vstart * 1000)}


# ---------------------------------------------------------------- 2. mascota
def mascot(voice) -> tuple[Mix, dict]:
    vstart_nominal = 1.8
    sents = voice.sentences
    first_on = sents[0]["startMs"] / 1000
    vstart = vstart_nominal - first_on  # la primera sílaba cae en 1,8 s exactos
    toast = vstart + sents[-1]["startMs"] / 1000
    hit = vstart + sents[-1]["endMs"] / 1000
    length = hit + 2.9

    mx = Mix(length, voice.audio, vstart)
    # Intro + colchón bajo la voz
    s = Score()
    setup_strings(s, vol=100)
    s.instrument(2, M.HARP, vol=110, pan=38, reverb=80)
    s.instrument(3, M.CELESTA, vol=100, pan=88, reverb=95)
    s.ramp(0, 0.0, 1.6, 30, 112)
    s.ramp(1, 0.0, 1.6, 30, 104)
    harp_gliss(s, 2, 0.02, 0.95, "D3", "D6", vel=80)
    sparkle(s, 3, 0.85, 1.75, seed=1, vel=72, notes=["A5", "D6", "F#6", "A6", "D7"])
    first = vstart_nominal
    strings_bed(s, ["D"], 0.0, first, vel=66, swell=False)
    strings_bed(s, ["G", "Bm", "Em7", "Asus", "A7"], first, hit, vel=60)
    mx.bed += M.render(s, length)
    # Subida muy discreta bajo el brindis (con ducking)
    rs = synth.riser(hit - toast + 0.05, seed=3, f0=300, f1=5000)
    dsp.place(mx.bed, rs * 0.05, int((toast - 0.05) * SR))

    # Golpe festivo exactamente al final de la última sílaba + cierre
    a = Score()
    setup_strings(a, vol=105)
    a.instrument(2, M.TIMPANI, vol=120, pan=64, reverb=60)
    a.instrument(3, M.BRASS, vol=110, pan=56, reverb=70)
    a.instrument(4, M.TRUMPET, vol=96, pan=74, reverb=70)
    a.instrument(5, M.GLOCK, vol=88, pan=90, reverb=95)
    a.instrument(6, M.HARP, vol=100, pan=36, reverb=85)
    a.instrument(M.DRUMS, 0, vol=100, pan=64, reverb=80)
    a.note(2, hit, 1.6, "D2", 124)
    a.note(2, hit, 1.6, "A1", 104)
    a.chord(3, hit, 0.42, ["D3", "A3", "D4", "F#4", "A4"], 122)
    a.chord(4, hit, 0.40, ["D5", "F#5"], 112)
    a.note(M.DRUMS, hit, 2.0, M.CRASH, 118)
    a.note(M.DRUMS, hit, 2.0, M.CRASH2, 96)
    for p in CH["D"]:
        a.note(0 if n(p) < n("D3") else 1, hit + 0.02, length - hit, up(p, 1), 72)
    a.ramp(1, hit, length, 112, 60)
    harp_gliss(a, 6, hit + 0.35, 0.8, "D4", "D6", vel=64)
    for i, p in enumerate(["D7", "A6", "F#6", "D6", "A5", "F#6", "D6"]):
        a.note(5, hit + 0.45 + i * 0.22, 1.6, p, 70 - i * 4)
    acc = M.render(a, length)
    acc = align(acc, measure_onset(acc, hit + 0.01, 0.05), hit)
    dsp.place(acc, dsp.stereo(synth.sub_impact(46, 2.0)) * 0.55, int(hit * SR))
    dsp.place(acc, synth.cymbal_swell(2.6, seed=8) * 0.18, int(hit * SR))
    dsp.place(acc, synth.shimmer(length - hit - 0.2, seed=9, density=22) * 0.16, int((hit + 0.2) * SR))
    mx.acc += acc
    mix = mx.build(bed_lufs=-24.0, acc_lufs=-19.0, fade_out=1.6)
    info = {"voiceStartMs": round(vstart_nominal * 1000), "toastMs": round(toast * 1000), "hitMs": round(hit * 1000),
            "voiceOffsetMs": round(vstart * 1000)}
    return mx, {"mix": mix, **info}


# ---------------------------------------------------------------- 3. uvas
def chime_two_note(s: Score, t: float, vel=78):
    for ch in (2, 3):
        s.note(ch, t, 2.2, "A5", vel)
        s.note(ch, t + 0.55, 2.6, "D5", vel - 4)


def grapes(voice) -> tuple[Mix, dict]:
    vstart = 1.75
    vend = vstart + len(voice.audio) / SR
    length = vend + 3.0
    mx = Mix(length, voice.audio, vstart)

    a = Score()
    a.instrument(2, M.VIBES, vol=100, pan=58, reverb=90)
    a.instrument(3, M.CELESTA, vol=90, pan=70, reverb=95)
    chime_two_note(a, 0.15)
    chime_two_note(a, vend + 0.45, vel=70)
    acc = M.render(a, length)
    mx.acc += acc

    s = Score()
    s.instrument(0, M.WARM_PAD, vol=92, pan=50, reverb=100, chorus=40)
    s.instrument(1, M.SLOW_STRINGS, vol=90, pan=78, reverb=100, chorus=20)
    s.ramp(0, 0.6, 2.2, 20, 100)
    s.ramp(1, 0.6, 2.2, 20, 100)
    chords = ["Gmaj7", "D/F#", "Em7", "Asus", "A", "D"]
    step = (vend + 0.2 - 0.8) / len(chords)
    for i, c in enumerate(chords):
        t = 0.8 + i * step
        d = step + 0.3 if i < len(chords) - 1 else length - t
        for p in CH[c][1:5]:
            s.note(0, t, d, up(p, 1), 58)
        for p in CH[c][3:]:
            s.note(1, t, d, up(p, 1), 54)
    s.ramp(0, vend, length, 100, 40)
    mx.bed += M.render(s, length)
    mix = mx.build(bed_lufs=-28.0, acc_lufs=-24.0, fade_out=1.4)
    return mx, {"mix": mix, "voiceStartMs": round(vstart * 1000)}


# ---------------------------------------------------------------- 4. campanadas
HOUR_PRIME = 196.0            # nominal ≈ sol4 (392 Hz), «hum» ≈ 98 Hz
CUARTO_HIGH, CUARTO_LOW = 329.63, 261.63  # nominales mi5 / do5
FIRST_CHIME = 12.0
INTERVAL = 3.0
COUNT = 12


def chimes() -> tuple[np.ndarray, dict]:
    length = FIRST_CHIME + INTERVAL * (COUNT - 1) + 6.0
    nn = int(round(length * SR))
    dry = np.zeros((nn, 2), np.float32)
    # Cuartos: 4 parejas (aguda y luego grave)
    cuartos = []
    for k in range(4):
        t = 1.0 + 1.9 * k
        hi = synth.bell(CUARTO_HIGH, 6.0, 0.85, seed=20 + k, brightness=0.95, decay_scale=0.8)
        lo = synth.bell(CUARTO_LOW, 6.5, 0.85, seed=40 + k, brightness=0.95, decay_scale=0.85)
        dsp.place(dry, dsp.pan(hi, -0.25), int(round(t * SR)), 0.62)
        dsp.place(dry, dsp.pan(lo, 0.25), int(round((t + 0.7) * SR)), 0.66)
        cuartos += [round(t * 1000), round((t + 0.7) * 1000)]
    # Capa discreta de campanas tubulares GM, alineada por medición
    tb = Score()
    tb.instrument(0, M.TUBULAR, vol=100, reverb=40)
    tb.note(0, 0.5, 6.0, "G4", 80)
    tub = M.render(tb, 7.0)
    tub = align(tub, measure_onset(tub, 0.51, 0.05), 0.5)[int(0.5 * SR):]
    # 12 campanadas exactamente cada 3000 ms (muestra exacta)
    strikes = []
    for i in range(COUNT):
        t = FIRST_CHIME + INTERVAL * i
        st = int(round(t * SR))
        b = synth.bell(HOUR_PRIME, 9.0, 1.0, seed=100 + i, brightness=0.9, decay_scale=1.25)
        dsp.place(dry, dsp.stereo(b), st, 1.0)
        dsp.place(dry, tub, st, 0.12)
        strikes.append(st)
    ir = dsp.make_ir(2.4, predelay=0.03, damp_hz=4000, seed=21, length=4.0, early=True)
    wet = dsp.reverb(dry, ir, 0.22)[:nn]
    out = dsp.fade(wet, 0.0, 2.0)
    return out, {"firstChimeMs": round(FIRST_CHIME * 1000), "intervalMs": round(INTERVAL * 1000), "count": COUNT,
                 "strikeSamples": strikes, "cuartosMs": cuartos}


# ---------------------------------------------------------------- 5. celebración
def newyear(voice) -> tuple[Mix, dict]:
    hit1 = 1.0
    vstart_nominal = hit1 + 0.8
    vstart = vstart_nominal - voice.sentences[0]["startMs"] / 1000
    vend = vstart + voice.sentences[-1]["endMs"] / 1000
    F = vend + 0.35          # entrada de la fanfarria
    final = F + 5.5          # golpe final
    length = max(final + 8.0, 20.0)
    mx = Mix(length, voice.audio, vstart)

    # --- acentos (fuera de la voz): redoble, primer golpe, fanfarria y final
    a = Score()
    a.instrument(2, M.TIMPANI, vol=120, reverb=60)
    a.instrument(3, M.BRASS, vol=112, pan=56, reverb=70)
    a.instrument(4, M.TRUMPET, vol=110, pan=72, reverb=70)
    a.instrument(5, M.TROMBONE, vol=100, pan=44, reverb=70)
    a.instrument(6, M.FRENCH_HORN, vol=100, pan=50, reverb=80)
    a.instrument(7, M.GLOCK, vol=90, pan=88, reverb=90)
    setup_strings(a, vol=100)
    a.instrument(M.DRUMS, 0, vol=105, reverb=80)
    # redoble de timbal con crescendo hasta el primer golpe
    k = int(hit1 / 0.045)
    for i in range(k):
        a.note(2, i * 0.045, 0.06, "D2" if i % 2 == 0 else "A1", int(40 + 70 * i / k))
    tutti = ["D3", "A3", "D4", "F#4", "A4", "D5"]
    a.chord(3, hit1, 0.62, tutti, 124)
    a.chord(4, hit1, 0.55, ["F#5", "A5", "D6"], 118)
    a.chord(5, hit1, 0.62, ["D2", "D3"], 116)
    a.note(2, hit1, 0.9, "D2", 127)
    a.note(M.DRUMS, hit1, 2, M.CRASH, 124)
    a.note(M.DRUMS, hit1, 2, M.CRASH2, 110)
    # fanfarra tras la locución
    tr = [("D5", 0.0, 0.16), ("D5", 0.167, 0.16), ("D5", 0.333, 0.16), ("A5", 0.5, 0.45),
          ("F#5", 1.0, 0.16), ("G5", 1.167, 0.16), ("A5", 1.333, 0.16), ("D6", 1.5, 1.4),
          ("G5", 3.0, 0.24), ("A5", 3.25, 0.24), ("B5", 3.5, 0.45), ("A5", 4.0, 0.24), ("F#5", 4.25, 0.24),
          ("A5", 4.5, 0.45), ("D5", 5.0, 0.16), ("F#5", 5.167, 0.16), ("A5", 5.333, 0.16), ("D6", 5.5, 3.2)]
    for p, t, d in tr:
        a.note(4, F + t, d, p, 116)
    for t, c, d in [(0.5, "D", 0.45), (1.5, "G", 1.4), (3.0, "G", 0.9), (3.5, "Em7", 0.45), (4.0, "A", 0.9),
                    (4.5, "A7", 0.45), (5.5, "D", 3.2)]:
        a.chord(3, F + t, d, [up(p, 1) for p in CH[c][2:]], 112)
        a.chord(5, F + t, d, [up(p, 1) for p in CH[c][:2]], 108)
        a.chord(6, F + t, d, [up(p, 1) for p in CH[c][2:5]], 96)
    for t in (0.5, 1.5, 3.0, 4.5):
        a.note(2, F + t, 0.8, "D2" if t != 4.5 else "A1", 112)
    for i in range(int(0.5 / 0.04)):
        a.note(2, F + 5.0 + i * 0.04, 0.05, "A1" if i % 2 else "D2", 70 + 4 * i)
    a.note(2, final, 2.0, "D2", 127)
    a.note(M.DRUMS, F + 1.5, 2, M.CRASH, 110)
    a.note(M.DRUMS, final, 3, M.CRASH, 127)
    a.note(M.DRUMS, final, 3, M.CRASH2, 116)
    for p in CH["D"]:
        a.note(0 if n(p) < n("D3") else 1, final, length - final, up(p, 1), 90)
    a.ramp(1, final, length, 120, 50)
    sparkle(a, 7, final + 0.3, final + 3.0, seed=12, vel=76)
    acc = M.render(a, length)
    acc = align(acc, measure_onset(acc, hit1 + 0.01, 0.04), hit1)
    dsp.place(acc, dsp.stereo(synth.sub_impact(44, 2.2)) * 0.6, int(hit1 * SR))
    dsp.place(acc, dsp.stereo(synth.sub_impact(40, 2.6)) * 0.6, int(final * SR))
    dsp.place(acc, synth.cymbal_swell(3.0, seed=31) * 0.2, int(final * SR))
    dsp.place(acc, synth.shimmer(length - final - 0.5, seed=32, density=28) * 0.14, int((final + 0.4) * SR))
    # fuegos artificiales: uno con el primer golpe y el resto tras la locución
    booms = [hit1 + 0.05, F + 0.6, F + 1.55, F + 2.4, F + 3.3, F + 4.1, final + 0.05, final + 0.9, final + 1.5,
             final + 2.3, final + 3.1, final + 3.6, final + 4.4, final + 5.3, final + 6.1]
    fw = synth.fireworks(length, [b for b in booms if b < length - 1.5], seed=7)
    tt = np.arange(len(fw)) / SR  # nada de fuegos sobre la voz (fundido suave alrededor de ella)
    fw *= np.interp(tt, [0, hit1 + 0.35, vstart_nominal - 0.1, vend + 0.1, vend + 0.4], [1, 1, 0, 0, 1])[:, None]
    mx.acc += acc + 0.42 * fw * dsp.db(-2)

    # --- colchón bajo la voz (con ducking): trompas y cuerdas suaves
    s = Score()
    setup_strings(s, vol=100)
    s.instrument(6, M.FRENCH_HORN, vol=90, pan=50, reverb=90)
    strings_bed(s, ["D", "G", "A"], hit1 + 0.3, F + 0.1, vel=70)
    for i, c in enumerate(["D", "G", "A"]):
        st = hit1 + 0.3 + i * (F - hit1 - 0.2) / 3
        s.chord(6, st, (F - hit1 - 0.2) / 3 + 0.2, [up(p, 1) for p in CH[c][2:5]], 70)
    mx.bed += M.render(s, length)
    guard = [(0, 0), (vstart_nominal - 0.2, 0), (vstart_nominal + 0.05, -20), (vend + 0.05, -20), (F - 0.02, 0)]
    mix = mx.build(voice_lufs=-18.0, bed_lufs=-23.0, acc_lufs=-18.5, fade_out=2.8, acc_guard=guard)
    return mx, {"mix": mix, "voiceStartMs": round(vstart_nominal * 1000), "firstHitMs": round(hit1 * 1000)}

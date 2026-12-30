#!/usr/bin/env python3
"""Regenera shared/show-assets.ts con las duraciones REALES de los archivos de public/nochevieja/.

Lee scripts/mascota/build/audio-manifest.json (textos, etiquetas, cuartos/campanadas) y mide
cada MP3 y el vídeo con ffprobe. Ejecutar después de build_audio.py y render_video.py.
"""
import json
import os
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PUB = os.path.join(ROOT, 'public')
ORDER = ['welcome', 'mascot', 'grapes', 'chimes', 'newyear']


def probe_ms(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path],
                         capture_output=True, text=True, check=True).stdout.strip()
    return int(round(float(out) * 1000))


def ts(s):
    return "'" + s.replace('\\', '\\\\').replace("'", "\\'") + "'"


def main():
    man = json.load(open(os.path.join(ROOT, 'scripts', 'mascota', 'build', 'audio-manifest.json')))
    cues = man['cues']
    lines = []
    for key in ORDER:
        c = cues[key]
        src = c['file']
        dur = probe_ms(os.path.join(PUB, src.lstrip('/')))
        lines.append(f"  {key}: {{\n    src: {ts(src)},\n    durationMs: {dur},\n    label: {ts(c['label'])},\n    text: {ts(c.get('text', ''))},\n  }},")
    ch = man['chimes']
    video = '/nochevieja/mascota-precampanadas.mp4'
    vdur = probe_ms(os.path.join(PUB, video.lstrip('/')))
    body = f"""/**
 * Pistas de audio y vídeo de la mascota incluidas en el proyecto (archivos estáticos en public/nochevieja/).
 *
 * ARCHIVO GENERADO por scripts/mascota/gen_assets.py con las duraciones reales medidas con ffprobe.
 * No escribas estas cifras en ningún otro sitio: impórtalas de aquí.
 */
export const AUDIO_CUES = ['welcome', 'mascot', 'grapes', 'chimes', 'newyear'] as const;
export type AudioCue = (typeof AUDIO_CUES)[number];

export interface BuiltinAudio {{
  /** Ruta pública del MP3 (320 kbps, 48 kHz, estéreo, −16 LUFS, pico ≤ −1 dBTP). */
  src: string;
  durationMs: number;
  label: string;
  /** Texto de la locución (vacío si no hay voz). */
  text: string;
}}

export const BUILTIN_AUDIO: Record<AudioCue, BuiltinAudio> = {{
{chr(10).join(lines)}
}};

/** Campanadas: el primer golpe de las 12 campanadas está a `firstChimeMs` del inicio del archivo (antes van los cuartos). */
export const CHIMES_TIMING = {{ firstChimeMs: {int(ch['firstChimeMs'])}, intervalMs: {int(ch['intervalMs'])}, count: {int(ch['count'])} }};

export const MASCOT_VIDEO = {{
  src: '{video}',
  poster: '/nochevieja/mascota-poster.jpg',
  durationMs: {vdur},
  width: 1920,
  height: 1080,
}};
"""
    out = os.path.join(ROOT, 'shared', 'show-assets.ts')
    open(out, 'w').write(body)
    print('escrito', out)


if __name__ == '__main__':
    main()

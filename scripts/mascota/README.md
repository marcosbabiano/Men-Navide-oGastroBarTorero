# Audio de las precampanadas (mascota y CONTROL DE AUDIO)

Este directorio genera, **en local y sin servicios de pago**, las cinco pistas que el ordenador del DJ
reproduce desde el panel (sección «CONTROL DE AUDIO») y la locución sincronizada del vídeo de la mascota.

| Orden del panel                               | Archivo (`public/nochevieja/audio/`) | Contenido |
|-----------------------------------------------|--------------------------------------|-----------|
| Reproducir locución de bienvenida             | `bienvenida.mp3`  | Arpa y cuerdas, locución, cierre musical |
| Reproducir presentación de la mascota         | `mascota.mp3`     | Intro (glissando de arpa, cuerdas, celesta), locución, golpe festivo al terminar «¡Que comience la fiesta!», cierre |
| Reproducir anuncio de preparación de las uvas | `uvas.mp3`        | Aviso de dos notas, locución con colchón suave |
| Reproducir sonido de las campanadas           | `campanadas.mp3`  | Cuartos (4 parejas) + 12 campanadas exactas cada 3 s (sin música) |
| Reproducir celebración de Año Nuevo           | `celebracion.mp3` | Redoble, fanfarria de metales, locución y fuegos artificiales |

Formato de todas: MP3 320 kbps CBR, 48 kHz, estéreo, sonoridad −16 LUFS integrada y pico real ≤ −1 dBTP,
para que el DJ reciba siempre el mismo nivel y **conserve el control del volumen general en su mesa**.

## Regenerar

Requisitos (todos gratuitos): Python 3 con `kokoro-onnx soundfile numpy scipy librosa mido pyloudnorm`,
`ffmpeg` con `rubberband` y `libmp3lame`, `fluidsynth` y el banco de sonidos `FluidR3_GM.sf2`
(paquete `fluid-soundfont-gm` en Debian/Ubuntu).

Modelos de voz Kokoro (no se versionan; ~340 MB):

```bash
mkdir -p .cache/kokoro
curl -L -o .cache/kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -L -o .cache/kokoro/voices-v1.0.bin  https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
```

Generar todo (o solo algunas pistas con `--cues mascot,chimes`):

```bash
python3 scripts/mascota/build_audio.py                    # usa .cache/kokoro
KOKORO_DIR=/otra/carpeta python3 scripts/mascota/build_audio.py
```

Variables opcionales: `KOKORO_VOICE` (por defecto `em_alex`), `KOKORO_SPEED` (0.92), `VOZ_SEMITONOS` (−2.5),
`SF2` (ruta del banco de sonidos), `FFMPEG`, `FLUIDSYNTH`.

Además de los MP3 públicos, en `scripts/mascota/build/` (ignorado por git) quedan:

- `*.wav`: masters 48 kHz / 24 bit de cada pista.
- `*-voz.wav`: solo la voz procesada (mono 48 kHz), alineada con su pista (mismo t = 0).
- `mascota-mix.wav` y `mascota-voz.wav`: mezcla final y voz de la mascota; el renderizador del vídeo
  usa la voz para sincronizar la boca.
- `mascota-timeline.json`: `durationMs`, `voiceStartMs`, `toastMs` (inicio del brindis), `hitMs`
  (golpe festivo) y el inicio/fin de cada frase, **medidos sobre el audio real**.
- `audio-manifest.json`: duración, sonoridad, pico real y textos de cada pista, tiempos de las
  campanadas (`firstChimeMs`, `intervalMs`, `count`) y verificaciones (F0 de la voz, margen voz/música,
  golpes detectados de las campanadas).

## Voz

Voz masculina adulta original, **sin imitar a ningún presentador real**: voz `em_alex` de Kokoro en
español, frase a frase con pausas naturales, bajada 2,5 semitonos con formantes preservados
(rubberband), filtro paso alto a 70 Hz, calidez (+2 dB a 150 Hz), presencia (+1,5 dB a 3 kHz),
de-esser suave, compresión 3:1 y una sala corta muy sutil (10 % de señal reverberada).
El tono medio queda en torno a 115 Hz (grave y cálido). La marca se sintetiza como «Gastrobar Torero»
para que suene «gastrobár torero»; los textos mostrados conservan «GastroBar Torero».

La música se aparta automáticamente bajo la voz (ducking ≈ −12 dB, ataque 150 ms, relajación 400 ms);
el script comprueba que la voz queda al menos 10 dB por encima de la música en todos los tramos hablados.

## Sustituir la voz por una grabación profesional

1. Graba (o pide al locutor) los textos de `TEXTS` en `build_audio.py`, en WAV (cualquier frecuencia,
   mejor 48 kHz / 24 bit, sin música ni efectos, con una pausa clara entre frases).
2. Copia los archivos con estos nombres en `scripts/mascota/voz/`:
   `bienvenida.wav`, `mascota.wav`, `uvas.wav`, `celebracion.wav`.
3. Ejecuta de nuevo `python3 scripts/mascota/build_audio.py`. Si existe la grabación, se usa en lugar de
   la voz sintética (solo se le aplica un paso alto suave); la música, el ducking y la masterización se
   recalculan y las frases se detectan por las pausas.
4. **Mascota:** como cambia la duración y el tiempo de cada palabra, vuelve a renderizar el vídeo con
   `scripts/mascota/render_video.py` (lee `build/mascota-voz.wav` y `build/mascota-timeline.json`)
   y regenera `shared/show-assets.ts` con las nuevas duraciones.

Para cambiar solo el texto, edítalo en `TEXTS` y vuelve a ejecutar el script (la síntesis se guarda en
caché en `.cache/mascota-tts/`).

## Campanadas

Campanas sintetizadas por suma de parciales inarmónicos de campana de iglesia (hum 0,5 · prime 1 ·
tercera menor 1,19 · quinta 1,5 · nominal 2 · 2,5 · 2,67 · 3 · 4 · 5,33 · 6,4), cada uno con su caída
exponencial y un batido lento, más el golpe del badajo y una capa discreta de campanas tubulares GM.
Campana de las horas con hum ≈ 98 Hz. Los cuartos son 4 parejas (aguda y luego grave) entre 1,0 s y 7,4 s;
**la primera campanada suena a 12 000 ms del inicio del archivo y las 12 están separadas exactamente
3 000 ms** (colocadas a la muestra; el script las vuelve a detectar en el MP3 decodificado).

## Licencias

- Kokoro-82M y `kokoro-onnx`: Apache-2.0 (uso comercial permitido). Los modelos no se incluyen en el repositorio.
- FluidR3_GM.sf2 (Frank Wen): MIT.
- FluidSynth: LGPL-2.1 (se usa como programa externo). ffmpeg / rubberband: herramientas externas de la
  máquina de producción; no forman parte de la web.
- Composición, efectos y campanas: creados por estos scripts para GastroBar Torero.

## Vídeo de la mascota (`render_video.py`)

El vídeo `public/nochevieja/mascota-precampanadas.mp4` (1920×1080, 30 fps, H.264 + AAC) se genera a partir de la
**ilustración original** de la mascota que entregó GastroBar Torero. No se usa ninguna IA de imagen ni de vídeo:
se anima la propia ilustración con deformaciones suaves y locales de sus píxeles (recortable 2.5D), así que el
rostro, los ojos, el hocico, los cuernos, las proporciones, el traje, el gorro con el logotipo, los cascabeles y
la jarra se conservan tal cual.

| Gesto | Cómo se hace |
| --- | --- |
| Parpadeo | La piel clara de encima de cada ojo baja como párpado (cada 3–5 s, 230 ms). |
| Boca sincronizada | El labio inferior y la barbilla originales bajan según la envolvente de la voz (banda 180–3200 Hz, la boca se adelanta 1 fotograma); el hueco se rellena con el interior oscuro de la boca. |
| Cabeza | Balanceo lento y asentimientos suaves en los acentos de la voz; la barba se curva con naturalidad. |
| Sonrisa | Comisuras algo más altas en las pausas y durante el brindis. |
| Brindis | En «¡Que comience la fiesta!» la jarra sube y se inclina un poco; rebota al golpe musical, con destello en la espuma. |
| Detalles | Cascabeles y pompón con inercia; burbujas subiendo en la cerveza. |

Escenario: fondo negro, cono de luz dorada, haces, bokeh, chispas, halo dorado tras la mascota, rótulos con la
locución (Fraunces/Manrope, las tipografías de la web) y el logotipo al final.

```bash
python3 scripts/mascota/render_video.py \
  --image scripts/mascota/ilustracion-original.png \
  --voice scripts/mascota/build/mascota-voz.wav \
  --mix scripts/mascota/build/mascota-mix.wav \
  --timeline scripts/mascota/build/mascota-timeline.json \
  --out public/nochevieja/mascota-precampanadas.mp4
python3 scripts/mascota/gen_assets.py   # actualiza shared/show-assets.ts con las duraciones reales
```

`--frames 0,90,300` guarda solo esos fotogramas en PNG para revisarlos. Tarda unos 5 minutos (4 núcleos).
Las coordenadas de ojos, boca, jarra, cascabeles y pompón están medidas sobre la ilustración entregada; si se
cambia la imagen hay que volver a medirlas (sección GEOMETRÍA del script).

Si se sustituye la voz por una grabación profesional, hay que volver a ejecutar `build_audio.py` y después
`render_video.py` para que la boca siga la nueva voz.

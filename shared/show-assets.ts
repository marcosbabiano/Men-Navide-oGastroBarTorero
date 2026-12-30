/**
 * Pistas de audio y vídeo de la mascota incluidas en el proyecto (archivos estáticos en public/nochevieja/).
 *
 * ARCHIVO GENERADO por scripts/mascota/gen_assets.py con las duraciones reales medidas con ffprobe.
 * No escribas estas cifras en ningún otro sitio: impórtalas de aquí.
 */
export const AUDIO_CUES = ['welcome', 'mascot', 'grapes', 'chimes', 'newyear'] as const;
export type AudioCue = (typeof AUDIO_CUES)[number];

export interface BuiltinAudio {
  /** Ruta pública del MP3 (320 kbps, 48 kHz, estéreo, −16 LUFS, pico ≤ −1 dBTP). */
  src: string;
  durationMs: number;
  label: string;
  /** Texto de la locución (vacío si no hay voz). */
  text: string;
}

export const BUILTIN_AUDIO: Record<AudioCue, BuiltinAudio> = {
  welcome: {
    src: '/nochevieja/audio/bienvenida.mp3',
    durationMs: 16248,
    label: 'Locución de bienvenida',
    text: 'Muy buenas noches y bienvenidos a la Nochevieja de GastroBar Torero. Gracias por despedir el año con nosotros. Poneos cómodos y disfrutad de la noche, porque esto no ha hecho más que empezar.',
  },
  mascot: {
    src: '/nochevieja/audio/mascota.mp3',
    durationMs: 82080,
    label: 'Presentación de la mascota',
    text: 'Muy buenas noches a todos. Nos encontramos a escasas horas de dar la bienvenida a un nuevo año. Una noche especial, llena de ilusión, buenos deseos y, sobre todo, de momentos que merecen ser celebrados. Desde GastroBar Torero queremos invitarles a disfrutar de esta velada tan especial y a prepararse para uno de los momentos más esperados de la noche. Les recomendamos tener a punto sus doce uvas, brindar con quienes tienen a su lado y dejarse llevar por la magia de esta celebración. Porque esta noche no solo despedimos un año… damos la bienvenida a todo lo bueno que está por venir. En GastroBar Torero ya está todo preparado. Disfruten, celebren y, sobre todo, vivan este momento con nosotros. Y ahora… ha llegado el momento. ¡Señoras y señores, bienvenidos a las precampanadas de GastroBar Torero! ¡Que comiencen las campanadas!',
  },
  grapes: {
    src: '/nochevieja/audio/uvas.mp3',
    durationMs: 20328,
    label: 'Anuncio de las uvas',
    text: 'Atención, por favor. Faltan muy pocos minutos para las campanadas. Id preparando vuestras doce uvas y estad atentos a las pantallas. Primero sonarán los cuartos y, después, las doce campanadas: una uva por cada campanada.',
  },
  chimes: {
    src: '/nochevieja/audio/campanadas.mp3',
    durationMs: 51024,
    label: 'Campanadas',
    text: '',
  },
  newyear: {
    src: '/nochevieja/audio/celebracion.mp3',
    durationMs: 21168,
    label: 'Celebración de Año Nuevo',
    text: '¡Feliz Año Nuevo! ¡Feliz dos mil veintisiete a todos desde GastroBar Torero!',
  },
};

/** Campanadas: el primer golpe de las 12 campanadas está a `firstChimeMs` del inicio del archivo (antes van los cuartos). */
export const CHIMES_TIMING = { firstChimeMs: 12000, intervalMs: 3000, count: 12 };

export const MASCOT_VIDEO = {
  src: '/nochevieja/mascota-gala.mp4',
  poster: '/nochevieja/mascota-poster.jpg',
  durationMs: 82055,
  width: 1920,
  height: 1080,
};

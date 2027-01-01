/**
 * Espectáculo de Nochevieja para las televisiones: configuración (textos, hora de las campanadas,
 * emisión de la Puerta del Sol…), estado en directo que controla el panel y resolución determinista
 * de la escena que debe verse en cada instante.
 *
 * La resolución depende solo de (configuración, estado, hora del servidor). Todas las televisiones
 * llegan a la misma conclusión en el mismo instante aunque pierdan la conexión: la cuenta atrás, la
 * celebración y la vuelta al modo fiesta suceden solas a la hora prevista.
 */
import { z } from 'zod';
import { imageRefSchema, type MediaAsset, safeText } from './schema.ts';
import { PARTY_PRESETS, partySchema, TZ } from './signage.ts';
import { AUDIO_CUES, MASCOT_VIDEO, type AudioCue } from './show-assets.ts';

export const SHOW_SCENES = ['cow', 'mascot', 'countdown', 'sol', 'newyear', 'party'] as const;
export type ShowScene = (typeof SHOW_SCENES)[number];
export const SHOW_SCENE_LABEL: Record<ShowScene, string> = {
  cow: 'Presentación de la vaca',
  mascot: 'Presentación de la mascota',
  countdown: 'Cuenta atrás',
  sol: 'Puerta del Sol',
  newyear: '¡Feliz Año Nuevo!',
  party: 'Modo fiesta',
};
export const SHOW_CHANNELS = ['live', 'test'] as const;
export type ShowChannel = (typeof SHOW_CHANNELS)[number];

export const SOL_MODES = ['youtube', 'url', 'upload', 'fallback'] as const;
export type SolMode = (typeof SOL_MODES)[number];
export const SOL_MODE_LABEL: Record<SolMode, string> = {
  youtube: 'Emisión de YouTube (directo o vídeo)',
  url: 'Enlace directo a un vídeo (MP4 / WebM)',
  upload: 'Vídeo subido desde el panel',
  fallback: 'Escena propia de Nochevieja (sin emisión)',
};

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida');
const timeSec = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/, 'Hora no válida (HH:MM:SS)');
const videoId = z.string().regex(/^v-[a-z0-9]{6,40}$/);

export const DEFAULT_COW_TEXT =
  '¡En GastroBar Torero ya lo tenemos todo preparado! Preparad vuestras uvas, porque estamos a punto de vivir unas precampanadas inolvidables. ¡Que comience la fiesta!';

/* ---------------- Sonido (equipo del DJ) ---------------- */
export const AUDIO_OUTPUTS = ['dj', 'tv'] as const;
export type AudioOutput = (typeof AUDIO_OUTPUTS)[number];
export const AUDIO_OUTPUT_LABEL: Record<AudioOutput, string> = {
  dj: 'Por el equipo del DJ (teles en silencio)',
  tv: 'Por los altavoces de las teles',
};
/** Escena de las teles que acompaña a cada pista (si se elige «y cambiar las teles a …»). */
export const AUDIO_CUE_SCENE: Record<AudioCue, ShowScene | null> = {
  welcome: 'cow',
  mascot: 'mascot',
  grapes: 'countdown',
  chimes: null,
  newyear: 'newyear',
};
/** Por defecto: la mascota siempre va con su vídeo y la celebración cambia las teles. */
export const AUDIO_CUE_LINK_DEFAULT: Record<AudioCue, boolean> = { welcome: false, mascot: true, grapes: false, chimes: false, newyear: true };
export const AUDIO_GAIN_MIN_DB = -12;
export const AUDIO_GAIN_MAX_DB = 6;

const cueConfigSchema = (link: boolean) =>
  z
    .object({
      /** Grabación propia subida desde el panel que sustituye a la pista incluida (null = pista incluida). */
      mediaId: videoId.nullable().default(null),
      gainDb: z.number().min(AUDIO_GAIN_MIN_DB).max(AUDIO_GAIN_MAX_DB).default(0),
      linkScene: z.boolean().default(link),
    })
    .default(() => ({ mediaId: null, gainDb: 0, linkScene: link }));

export const audioConfigSchema = z
  .object({
    /** dj: el sonido sale por el ordenador conectado a la mesa del DJ y las teles no suenan. */
    output: z.enum(AUDIO_OUTPUTS).default('dj'),
    /** Margen entre la orden y el inicio sincronizado (las teles y el ordenador del DJ lo reciben antes). */
    leadMs: z.number().int().min(1000).max(10000).default(3000),
    /** Campanadas automáticas a medianoche (alineadas con la cuenta atrás). */
    autoChimes: z.boolean().default(true),
    /** Celebración automática tras las campanadas. */
    autoNewYear: z.boolean().default(true),
    cues: z
      .object({
        welcome: cueConfigSchema(AUDIO_CUE_LINK_DEFAULT.welcome),
        mascot: cueConfigSchema(AUDIO_CUE_LINK_DEFAULT.mascot),
        grapes: cueConfigSchema(AUDIO_CUE_LINK_DEFAULT.grapes),
        chimes: cueConfigSchema(AUDIO_CUE_LINK_DEFAULT.chimes),
        newyear: cueConfigSchema(AUDIO_CUE_LINK_DEFAULT.newyear),
      })
      .default(() => defaultAudioCues()),
  })
  .default(() => defaultAudioConfig());
export type AudioConfig = z.infer<typeof audioConfigSchema>;

function defaultAudioCues(): AudioConfig['cues'] {
  return Object.fromEntries(AUDIO_CUES.map((c) => [c, { mediaId: null, gainDb: 0, linkScene: AUDIO_CUE_LINK_DEFAULT[c] }])) as AudioConfig['cues'];
}
export function defaultAudioConfig(): AudioConfig {
  return { output: 'dj', leadMs: 3000, autoChimes: true, autoNewYear: true, cues: defaultAudioCues() };
}

export const MASCOT_NEXT = ['countdown', 'cow', 'party'] as const;

export const showConfigSchema = z.object({
  /**
   * Interruptor general del módulo de Nochevieja. Desactivado, las televisiones lo ignoran por completo (también el
   * piloto automático y el sonido del DJ) y muestran su programación habitual. Las configuraciones antiguas, sin este
   * campo, se leen como activadas.
   */
  enabled: z.boolean().default(true),
  /** Día y hora exactos de las campanadas (hora de Madrid). */
  chimeDate: date,
  chimeTime: timeSec,
  /** Segundos tras la primera campanada en los que empieza la celebración (12 campanadas × 3 s = 36 s). */
  celebrateAfterSeconds: z.number().int().min(0).max(300),
  /** Duración de «¡Feliz Año Nuevo!» antes de volver al modo fiesta. */
  newYearSeconds: z.number().int().min(10).max(1800),
  /** Las televisiones entran solas en la cuenta atrás N minutos antes (aunque nadie pulse nada). */
  autopilot: z.object({ enabled: z.boolean(), minutesBefore: z.number().int().min(1).max(120) }),
  cow: z.object({
    photo: imageRefSchema.nullable(),
    eyebrow: safeText(60),
    /** Espacio reservado para el eslogan corporativo original (vacío = no se muestra). */
    slogan: safeText(160),
    text: safeText(500),
    /** Pasa sola a la cuenta atrás tras N segundos (0 = se queda hasta que se cambie). */
    autoNextSeconds: z.number().int().min(0).max(3600),
  }),
  countdown: z.object({
    title: safeText(80),
    subtitle: safeText(120),
    grapes: z.boolean(),
    sound: z.boolean(),
  }),
  sol: z.object({
    mode: z.enum(SOL_MODES),
    youtube: z.string().max(400),
    url: z.string().max(600),
    videoId: videoId.nullable(),
    /** Con sonido si el navegador lo permite (si no, se reproduce en silencio). */
    sound: z.boolean(),
    /** Retraso de la emisión respecto a la hora real: retrasa la celebración en esta escena. */
    delaySeconds: z.number().int().min(0).max(120),
    /** Segundos de espera antes de pasar a la escena propia si la emisión no arranca. */
    fallbackAfterSeconds: z.number().int().min(8).max(120),
    /** Cuenta atrás discreta superpuesta a la emisión. */
    overlay: z.boolean(),
  }),
  newyear: z.object({
    title: safeText(60),
    year: safeText(8),
    subtitle: safeText(140),
    sound: z.boolean(),
  }),
  party: partySchema,
  /** Presentación de la mascota (vídeo): escena a la que pasa sola al terminar. */
  mascot: z.object({ next: z.enum(MASCOT_NEXT).default('countdown') }).default(() => ({ next: 'countdown' as const })),
  /** Sonido del espectáculo (equipo del DJ o altavoces de las teles). */
  audio: audioConfigSchema,
});
export type ShowConfig = z.infer<typeof showConfigSchema>;

export function defaultShowConfig(): ShowConfig {
  return {
    enabled: true,
    chimeDate: '2027-01-01',
    chimeTime: '00:00:00',
    celebrateAfterSeconds: 36,
    newYearSeconds: 120,
    autopilot: { enabled: false, minutesBefore: 5 },
    cow: { photo: null, eyebrow: 'Nochevieja 2026', slogan: '', text: DEFAULT_COW_TEXT, autoNextSeconds: 0 },
    countdown: { title: 'Cuenta atrás para 2027', subtitle: 'Nochevieja en GastroBar Torero', grapes: true, sound: true },
    sol: { mode: 'fallback', youtube: '', url: '', videoId: null, sound: true, delaySeconds: 0, fallbackAfterSeconds: 25, overlay: false },
    newyear: { title: '¡Feliz Año Nuevo!', year: '2027', subtitle: 'Gracias por celebrarlo con nosotros', sound: true },
    party: { ...structuredClone(PARTY_PRESETS['gold-night'].config), lasers: 0.6, equalizer: true, confetti: 0.4, bpm: 124 },
    mascot: { next: 'countdown' },
    audio: defaultAudioConfig(),
  };
}

/* ---------------- Estado en directo ---------------- */
export const countdownStateSchema = z.object({
  /** «target»: hacia la hora de las campanadas; «manual»: cuenta atrás de prueba iniciada a mano. */
  mode: z.enum(['target', 'manual']),
  running: z.boolean(),
  /** Fin de la cuenta atrás manual (ISO). */
  endsAt: z.string().max(40).nullable(),
  /** En pausa: milisegundos que faltaban. */
  remainingMs: z.number().min(0).max(366 * 86400_000).nullable(),
});
export type CountdownState = z.infer<typeof countdownStateSchema>;

const isoOrNull = z.string().max(40).nullable();
/** Pista que debe sonar en el ordenador del DJ (orden manual del panel). */
export const liveAudioSchema = z
  .object({
    cue: z.enum(AUDIO_CUES).nullable().default(null),
    /** Se incrementa con cada «Reproducir…»: cada reproducción es única. */
    seq: z.number().int().min(0).default(0),
    /** Inicio sincronizado (hora del servidor). */
    startAt: isoOrNull.default(null),
    stoppedAt: isoOrNull.default(null),
    /** Última pista lanzada (se conserva al detenerla, para no duplicar las automáticas). */
    last: z.enum(AUDIO_CUES).nullable().default(null),
    /** Pista manual anterior: sigue sonando hasta que empieza la nueva (y entonces se funde). */
    prev: z.object({ cue: z.enum(AUDIO_CUES), seq: z.number().int().min(0), startAt: z.string().max(40) }).nullable().default(null),
  })
  .default(() => ({ cue: null, seq: 0, startAt: null, stoppedAt: null, last: null, prev: null }));
export type LiveAudio = z.infer<typeof liveAudioSchema>;

/** Escena anterior mientras una escena programada (con margen) todavía no ha empezado. */
const pendingFromSchema = z.object({ active: z.boolean(), scene: z.enum(SHOW_SCENES), sceneAt: z.string().max(40) });

export const showLiveSchema = z.object({
  active: z.boolean(),
  scene: z.enum(SHOW_SCENES),
  /** Se incrementa con cada orden: las televisiones confirman la última aplicada. */
  seq: z.number().int().min(0),
  sceneAt: z.string().max(40),
  countdown: countdownStateSchema,
  /** Forzar la escena propia en lugar de la emisión de la Puerta del Sol. */
  solFallback: z.boolean(),
  /** Hora a la que se detuvo todo (el piloto automático no vuelve a encender el espectáculo). */
  stoppedAt: z.string().max(40).nullable(),
  updatedAt: z.string().max(40),
  updatedBy: z.string().max(200),
  audio: liveAudioSchema,
  /** Lo que se ve hasta `sceneAt` cuando la escena nueva empieza con margen (sincronizada con el sonido). */
  before: pendingFromSchema.nullable().default(null),
});
export type ShowLive = z.infer<typeof showLiveSchema>;

export function defaultShowLive(): ShowLive {
  return {
    active: false,
    scene: 'cow',
    seq: 0,
    sceneAt: '1970-01-01T00:00:00.000Z',
    countdown: { mode: 'target', running: true, endsAt: null, remainingMs: null },
    solFallback: false,
    stoppedAt: null,
    updatedAt: '',
    updatedBy: '',
    audio: { cue: null, seq: 0, startAt: null, stoppedAt: null, last: null, prev: null },
    before: null,
  };
}

export const SHOW_ACTIONS = ['start', 'scene', 'celebrate', 'party', 'stop', 'cd-target', 'cd-manual', 'cd-pause', 'cd-resume', 'sol-fallback', 'audio-play', 'audio-stop'] as const;
export type ShowAction = (typeof SHOW_ACTIONS)[number];
export interface ShowCommand {
  action: ShowAction;
  scene?: ShowScene;
  /** cd-manual: segundos de la cuenta atrás de prueba. */
  seconds?: number;
  /** sol-fallback: forzar (true) o volver a la emisión (false). */
  on?: boolean;
  /** audio-play: pista que debe sonar en el ordenador del DJ. */
  cue?: AudioCue;
  /** audio-play: cambiar también las teles a la escena de la pista (por defecto, lo configurado). */
  linkScene?: boolean;
}

/** Lo que se ve ahora (para conservarlo mientras llega una escena programada con margen). */
function visibleNow(cur: ShowLive, nowMs: number): NonNullable<ShowLive['before']> {
  if (cur.before && nowMs < Date.parse(cur.sceneAt)) return cur.before;
  return { active: cur.active, scene: cur.scene, sceneAt: cur.sceneAt };
}

/** Cambia de escena; con `atMs` en el futuro, las teles la empiezan a la vez que el sonido. */
function setScene(next: ShowLive, cur: ShowLive, scene: ShowScene, nowMs: number, atMs = nowMs) {
  // La mascota se muestra al instante (con su primer fotograma) y su vídeo arranca a la hora indicada.
  next.before = atMs > nowMs && scene !== 'mascot' ? visibleNow(cur, nowMs) : null;
  next.active = true;
  next.scene = scene;
  next.sceneAt = new Date(atMs).toISOString();
  // Al salir de la mascota con otra escena, su voz deja de sonar en el ordenador del DJ (se funde).
  // No se marca `stoppedAt`: así no se cortan las campanadas o la celebración automáticas.
  if (scene !== 'mascot' && cur.audio.cue === 'mascot') next.audio = { ...next.audio, cue: null, prev: null };
}

/** Aplica una orden del panel (servidor). `now` es la hora del servidor. */
export function applyShowCommand(cur: ShowLive, cfg: ShowConfig, cmd: ShowCommand, now: Date, who: string): ShowLive {
  if (cfg.enabled === false && cmd.action !== 'stop' && cmd.action !== 'audio-stop') {
    throw new Error('El módulo de Nochevieja está desactivado. Actívalo en el panel para usarlo.');
  }
  const iso = now.toISOString();
  const nowMs = now.getTime();
  const next: ShowLive = structuredClone(cur);
  const cd = currentCountdown(cfg, cur, now.getTime());
  const playAudio = (cue: AudioCue, startMs: number) => {
    // La pista que se oye AHORA sigue sonando hasta que empieza la nueva (margen de sincronización).
    // Si la última pulsación aún no había empezado (corrección rápida o doble pulsación), no se oye nunca:
    // se conserva la anterior que sí sonaba.
    const curStart = cur.audio.startAt ? Date.parse(cur.audio.startAt) : Number.NaN;
    const prev =
      cur.audio.cue && Number.isFinite(curStart) && curStart <= nowMs
        ? { cue: cur.audio.cue, seq: cur.audio.seq, startAt: cur.audio.startAt! }
        : cur.audio.cue
          ? cur.audio.prev
          : null;
    next.audio = { cue, seq: cur.audio.seq + 1, startAt: new Date(startMs).toISOString(), stoppedAt: null, last: cue, prev };
  };
  switch (cmd.action) {
    case 'start':
      setScene(next, cur, 'cow', nowMs);
      break;
    case 'scene':
      if (!cmd.scene || !SHOW_SCENES.includes(cmd.scene)) throw new Error('Escena no válida.');
      if (cmd.scene === 'mascot') {
        // Vídeo en las teles y voz por el equipo del DJ, con el mismo instante de inicio.
        const startMs = nowMs + cfg.audio.leadMs;
        setScene(next, cur, 'mascot', nowMs, startMs);
        if (cfg.audio.output === 'dj') playAudio('mascot', startMs);
      } else setScene(next, cur, cmd.scene, nowMs);
      break;
    case 'audio-play': {
      const cue = cmd.cue;
      if (!cue || !AUDIO_CUES.includes(cue)) throw new Error('Pista de audio no válida.');
      const startMs = nowMs + cfg.audio.leadMs;
      const scene = AUDIO_CUE_SCENE[cue];
      const link = cue === 'mascot' || (cmd.linkScene ?? cfg.audio.cues[cue].linkScene);
      if (link && scene) setScene(next, cur, scene, nowMs, startMs);
      // Con el sonido en las teles, la voz de la mascota la pone su propio vídeo (no se duplica).
      if (!(cue === 'mascot' && cfg.audio.output === 'tv')) playAudio(cue, startMs);
      break;
    }
    case 'audio-stop':
      // También detiene las pistas automáticas (campanadas / celebración) que estén sonando.
      next.audio = { ...cur.audio, cue: null, stoppedAt: iso, prev: null };
      break;
    case 'celebrate':
      setScene(next, cur, 'newyear', nowMs);
      break;
    case 'party':
      setScene(next, cur, 'party', nowMs);
      break;
    case 'stop':
      next.active = false;
      next.stoppedAt = iso;
      next.before = null;
      // «Detener todo» también corta el sonido del ordenador del DJ.
      next.audio = { ...cur.audio, cue: null, stoppedAt: iso, prev: null };
      break;
    case 'cd-target':
      next.countdown = { mode: 'target', running: true, endsAt: null, remainingMs: null };
      setScene(next, cur, 'countdown', nowMs);
      break;
    case 'cd-manual': {
      const s = Math.round(Number(cmd.seconds));
      if (!Number.isFinite(s) || s < 3 || s > 24 * 3600) throw new Error('Duración no válida (entre 3 s y 24 h).');
      next.countdown = { mode: 'manual', running: true, endsAt: new Date(now.getTime() + s * 1000).toISOString(), remainingMs: null };
      setScene(next, cur, 'countdown', nowMs);
      break;
    }
    case 'cd-pause':
      if (!cd.running) return cur;
      next.countdown = { mode: 'manual', running: false, endsAt: null, remainingMs: Math.max(0, cd.remainingMs) };
      break;
    case 'cd-resume':
      if (cd.running) return cur;
      next.countdown = { mode: 'manual', running: true, endsAt: new Date(now.getTime() + (cur.countdown.remainingMs ?? 0)).toISOString(), remainingMs: null };
      break;
    case 'sol-fallback':
      next.solFallback = !!cmd.on;
      break;
    default:
      throw new Error('Acción no reconocida.');
  }
  next.seq = cur.seq + 1;
  next.updatedAt = iso;
  next.updatedBy = who.slice(0, 200);
  return next;
}

/* ---------------- Hora de Madrid ---------------- */
const offsetFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Diferencia (ms) entre la hora de Madrid y UTC en ese instante. */
export function madridOffsetMs(utcMs: number): number {
  const p = Object.fromEntries(offsetFmt.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Instante UTC (ms) de una fecha y hora locales de Madrid. */
export function madridToUtcMs(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss = 0] = time.split(':').map(Number);
  const local = Date.UTC(y, m - 1, d, hh, mm, ss);
  let utc = local - madridOffsetMs(local);
  utc = local - madridOffsetMs(utc);
  return utc;
}

/** Hora de las campanadas configurada (ms UTC). */
export function chimeAtMs(cfg: Pick<ShowConfig, 'chimeDate' | 'chimeTime'>): number {
  return madridToUtcMs(cfg.chimeDate, cfg.chimeTime);
}

/* ---------------- Resolución ---------------- */
export interface CountdownNow {
  running: boolean;
  /** Instante en que llega a cero (ms) si está en marcha; si está en pausa, null. */
  zeroAt: number | null;
  remainingMs: number;
  mode: CountdownState['mode'];
}

export function currentCountdown(cfg: ShowConfig, live: ShowLive, nowMs: number): CountdownNow {
  const c = live.countdown;
  if (c.mode === 'target') {
    const zeroAt = chimeAtMs(cfg);
    return { running: true, zeroAt, remainingMs: zeroAt - nowMs, mode: 'target' };
  }
  if (c.running && c.endsAt) {
    const zeroAt = Date.parse(c.endsAt);
    return { running: true, zeroAt, remainingMs: zeroAt - nowMs, mode: 'manual' };
  }
  return { running: false, zeroAt: null, remainingMs: c.remainingMs ?? 0, mode: 'manual' };
}

export interface ResolvedShow {
  on: boolean;
  scene: ShowScene;
  /** Cambia cuando la escena debe empezar de nuevo (animaciones de entrada). */
  key: string;
  /** Inicio de la escena (ms), para animaciones y duraciones. */
  startedAt: number;
  countdown: CountdownNow;
  /** Instante de la celebración automática (ms) o null si la cuenta atrás está en pausa. */
  celebrateAt: number | null;
  /** «before»: antes de cero; «chimes»: durante las campanadas; «after»: celebración ya pasada. */
  phase: 'before' | 'chimes' | 'after';
  /** Origen: orden del panel o piloto automático. */
  source: 'panel' | 'autopilot' | 'off';
}

/** Duración del vídeo de la mascota (ms). */
export const MASCOT_DURATION_MS = MASCOT_VIDEO.durationMs;
/** Margen tras el final del vídeo de la mascota (se mantiene el último fotograma) antes de la escena siguiente. */
export const MASCOT_TAIL_MS = 600;

export function resolveShow(cfg: ShowConfig, live: ShowLive, nowMs: number): ResolvedShow {
  // Módulo desactivado: las teles siguen con su programación habitual pase lo que pase.
  if (cfg.enabled === false) {
    return { on: false, scene: live.scene, key: 'off', startedAt: 0, countdown: currentCountdown(cfg, live, nowMs), celebrateAt: null, phase: 'before', source: 'off' };
  }
  // Escena programada con margen (sincronizada con el sonido): hasta su hora se sigue viendo la anterior.
  if (live.before && live.scene !== 'mascot' && nowMs < Date.parse(live.sceneAt)) {
    return resolveShow(cfg, { ...live, active: live.before.active, scene: live.before.scene, sceneAt: live.before.sceneAt, before: null }, nowMs);
  }
  const countdown = currentCountdown(cfg, live, nowMs);
  const zero = countdown.zeroAt;
  const phaseOf = (celebrateAt: number | null): ResolvedShow['phase'] =>
    zero === null || nowMs < zero ? 'before' : celebrateAt !== null && nowMs < celebrateAt ? 'chimes' : 'after';
  const off: ResolvedShow = { on: false, scene: live.scene, key: 'off', startedAt: 0, countdown, celebrateAt: null, phase: 'before', source: 'off' };

  let scene: ShowScene = live.scene;
  let startedAt = Date.parse(live.sceneAt) || 0;
  let source: ResolvedShow['source'] = 'panel';

  if (!live.active) {
    // Piloto automático: solo con la hora configurada de las campanadas.
    const ap = cfg.autopilot;
    if (!ap.enabled || live.countdown.mode !== 'target' || zero === null) return off;
    const from = zero - ap.minutesBefore * 60_000;
    const until = zero + (cfg.celebrateAfterSeconds + cfg.newYearSeconds) * 1000 + 3 * 3600_000;
    const stopped = live.stoppedAt ? Date.parse(live.stoppedAt) : 0;
    if (nowMs < from || nowMs > until || stopped >= from) return off;
    scene = 'countdown';
    startedAt = from;
    source = 'autopilot';
  }

  // La mascota se ve desde que se elige (primer fotograma) y, al terminar su vídeo, pasa sola a la escena siguiente.
  if (scene === 'mascot') {
    const end = startedAt + MASCOT_DURATION_MS + MASCOT_TAIL_MS;
    if (nowMs >= end) {
      scene = cfg.mascot.next;
      startedAt = end;
    }
  }

  // La presentación pasa sola a la cuenta atrás si así se ha configurado.
  if (scene === 'cow' && cfg.cow.autoNextSeconds > 0 && nowMs >= startedAt + cfg.cow.autoNextSeconds * 1000) {
    startedAt += cfg.cow.autoNextSeconds * 1000;
    scene = 'countdown';
  }

  const delay = scene === 'sol' ? cfg.sol.delaySeconds * 1000 : 0;
  const celebrateAt = zero === null ? null : zero + cfg.celebrateAfterSeconds * 1000 + delay;

  // Al llegar la hora, cualquier escena del espectáculo (salvo la fiesta) pasa a la celebración…
  if ((scene === 'cow' || scene === 'mascot' || scene === 'countdown' || scene === 'sol') && celebrateAt !== null && nowMs >= celebrateAt && celebrateAt > startedAt - 1000) {
    scene = 'newyear';
    startedAt = celebrateAt;
  }
  // … y la celebración vuelve sola al modo fiesta.
  if (scene === 'newyear' && nowMs >= startedAt + cfg.newYearSeconds * 1000) {
    startedAt += cfg.newYearSeconds * 1000;
    scene = 'party';
  }
  return { on: true, scene, key: `${scene}:${startedAt}`, startedAt, countdown, celebrateAt, phase: phaseOf(celebrateAt), source };
}

/* ---------------- Emisiones ---------------- */
/** Extrae el identificador de un vídeo o directo de YouTube (o un canal en directo). */
export function parseYouTube(input: string): { kind: 'video'; id: string } | { kind: 'channel'; id: string } | null {
  const s = input.trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return { kind: 'video', id: s };
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1, 12);
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? { kind: 'video', id } : null;
  }
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  const v = url.searchParams.get('v');
  if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return { kind: 'video', id: v };
  const m = /^\/(?:embed|live|shorts|v)\/([A-Za-z0-9_-]{11})/.exec(url.pathname);
  if (m) return { kind: 'video', id: m[1] };
  const ch = url.searchParams.get('channel') ?? /^\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(url.pathname)?.[1];
  if (ch && /^UC[A-Za-z0-9_-]{22}$/.test(ch)) return { kind: 'channel', id: ch };
  return null;
}

export function youTubeEmbedUrl(input: string, opts: { muted: boolean; origin: string }): string | null {
  const y = parseYouTube(input);
  if (!y) return null;
  const q = new URLSearchParams({
    autoplay: '1',
    mute: opts.muted ? '1' : '0',
    controls: '0',
    rel: '0',
    playsinline: '1',
    modestbranding: '1',
    iv_load_policy: '3',
    disablekb: '1',
    fs: '0',
    enablejsapi: '1',
    origin: opts.origin,
  });
  if (y.kind === 'channel') {
    q.set('channel', y.id);
    return `https://www.youtube.com/embed/live_stream?${q}`;
  }
  return `https://www.youtube.com/embed/${y.id}?${q}`;
}

/** Enlace directo a vídeo aceptado (https, MP4/WebM/OGG o HLS si el navegador lo admite). */
export function directVideoUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/* ---------------- Vídeos y audios subidos ---------------- */
export const VIDEO_CHUNK_BYTES = 3_000_000;
export const VIDEO_MAX_BYTES = 250_000_000;
export const AUDIO_MAX_BYTES = 60_000_000;
export const MEDIA_KINDS = ['video', 'audio'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];
export type ShowVideoType = 'video/mp4' | 'video/webm';
export type ShowAudioType = 'audio/mpeg' | 'audio/wav' | 'audio/mp4' | 'audio/ogg';
/** Archivo subido por trozos: vídeo (Puerta del Sol) o audio (grabación propia de una pista del DJ). */
export interface ShowVideo {
  id: string;
  /** Los registros antiguos no lo tienen: son vídeos. */
  kind?: MediaKind;
  name: string;
  type: ShowVideoType | ShowAudioType;
  bytes: number;
  chunks: number;
  complete: boolean;
  uploadedAt: string;
  uploadedBy: string;
}
export const mediaKindOf = (v: Pick<ShowVideo, 'kind'>): MediaKind => v.kind ?? 'video';
/** Lo que se publica de un archivo subido en el canal público de las teles (sin nombre ni quién lo subió). */
export type PublicMedia = Pick<ShowVideo, 'id' | 'type' | 'bytes' | 'chunks' | 'complete'>;
export const publicMedia = (v: ShowVideo): PublicMedia => ({ id: v.id, type: v.type, bytes: v.bytes, chunks: v.chunks, complete: v.complete });

/** Firma binaria de MP4 / WebM (el servidor no se fía de la extensión). */
export function sniffVideoType(buf: Uint8Array): ShowVideoType | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  if (String.fromCharCode(...buf.slice(4, 8)) === 'ftyp') return 'video/mp4';
  return null;
}

/** Firma binaria de MP3 / WAV / M4A (cualquier MP4) / OGG. */
export function sniffAudioType(buf: Uint8Array): ShowAudioType | null {
  if (buf.length < 12) return null;
  const ascii = (a: number, b: number) => String.fromCharCode(...buf.slice(a, b));
  if (ascii(0, 3) === 'ID3') return 'audio/mpeg';
  // Cabecera de trama MPEG (sincronía de 11 bits): 0xFF seguido de 0xE? / 0xF?.
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  // Cualquier contenedor MP4 (M4A, mp42, isom, dash…): si no lleva audio, decodeAudioData lo rechaza al cargarlo.
  if (ascii(4, 8) === 'ftyp') return 'audio/mp4';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  return null;
}

export function sniffMediaType(buf: Uint8Array, kind: MediaKind): ShowVideo['type'] | null {
  return kind === 'audio' ? sniffAudioType(buf) : sniffVideoType(buf);
}

/* ---------------- Ordenadores de sonido (DJ) ---------------- */
/** Latido del ordenador activado como salida de sonido del DJ (cada 10 s). */
export const audioStationReportSchema = z.object({
  channel: z.enum(SHOW_CHANNELS),
  stationId: z.string().regex(/^[a-z0-9-]{8,40}$/),
  name: z.string().max(80),
  /** Salida de audio elegida (nombre visible; vacío = salida predeterminada del sistema). */
  device: z.string().max(160),
  ready: z.boolean(),
  playing: z.object({ cue: z.enum(AUDIO_CUES), seq: z.number().int().min(0) }).nullable(),
});
export type AudioStationReport = z.infer<typeof audioStationReportSchema>;
export interface AudioStation extends Omit<AudioStationReport, 'channel'> {
  lastSeen: string;
  who: string;
}
/** Se descartan del almacenamiento tras 60 s sin latido; el panel muestra las de los últimos 45 s. */
export const STATION_PRUNE_MS = 60_000;
export const STATION_FRESH_MS = 45_000;

/** Lo que recibe cada televisión del canal del espectáculo. */
export interface ShowPayload {
  channel: ShowChannel;
  config: ShowConfig;
  configRevision: number;
  live: ShowLive;
  signageRevision: number;
  media: Record<string, MediaAsset>;
  video: PublicMedia | null;
  /** Grabaciones propias (completas) que sustituyen a las pistas incluidas del DJ, por id. */
  audioMedia?: Record<string, PublicMedia>;
}

/** Formato HH:MM:SS (o «D días HH:MM:SS») de la cuenta atrás. */
export function splitCountdown(ms: number): { days: number; h: number; m: number; s: number; totalSeconds: number } {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return { days: Math.floor(total / 86400), h: Math.floor((total % 86400) / 3600), m: Math.floor((total % 3600) / 60), s: total % 60, totalSeconds: total };
}

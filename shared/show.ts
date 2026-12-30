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

export const SHOW_SCENES = ['cow', 'countdown', 'sol', 'newyear', 'party'] as const;
export type ShowScene = (typeof SHOW_SCENES)[number];
export const SHOW_SCENE_LABEL: Record<ShowScene, string> = {
  cow: 'Presentación de la vaca',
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

export const showConfigSchema = z.object({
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
});
export type ShowConfig = z.infer<typeof showConfigSchema>;

export function defaultShowConfig(): ShowConfig {
  return {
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
  };
}

export const SHOW_ACTIONS = ['start', 'scene', 'celebrate', 'party', 'stop', 'cd-target', 'cd-manual', 'cd-pause', 'cd-resume', 'sol-fallback'] as const;
export type ShowAction = (typeof SHOW_ACTIONS)[number];
export interface ShowCommand {
  action: ShowAction;
  scene?: ShowScene;
  /** cd-manual: segundos de la cuenta atrás de prueba. */
  seconds?: number;
  /** sol-fallback: forzar (true) o volver a la emisión (false). */
  on?: boolean;
}

/** Aplica una orden del panel (servidor). `now` es la hora del servidor. */
export function applyShowCommand(cur: ShowLive, cfg: ShowConfig, cmd: ShowCommand, now: Date, who: string): ShowLive {
  const iso = now.toISOString();
  const next: ShowLive = structuredClone(cur);
  const cd = currentCountdown(cfg, cur, now.getTime());
  switch (cmd.action) {
    case 'start':
      next.active = true;
      next.scene = 'cow';
      next.sceneAt = iso;
      break;
    case 'scene':
      if (!cmd.scene || !SHOW_SCENES.includes(cmd.scene)) throw new Error('Escena no válida.');
      next.active = true;
      next.scene = cmd.scene;
      next.sceneAt = iso;
      break;
    case 'celebrate':
      next.active = true;
      next.scene = 'newyear';
      next.sceneAt = iso;
      break;
    case 'party':
      next.active = true;
      next.scene = 'party';
      next.sceneAt = iso;
      break;
    case 'stop':
      next.active = false;
      next.stoppedAt = iso;
      break;
    case 'cd-target':
      next.countdown = { mode: 'target', running: true, endsAt: null, remainingMs: null };
      next.active = true;
      next.scene = 'countdown';
      next.sceneAt = iso;
      break;
    case 'cd-manual': {
      const s = Math.round(Number(cmd.seconds));
      if (!Number.isFinite(s) || s < 3 || s > 24 * 3600) throw new Error('Duración no válida (entre 3 s y 24 h).');
      next.countdown = { mode: 'manual', running: true, endsAt: new Date(now.getTime() + s * 1000).toISOString(), remainingMs: null };
      next.active = true;
      next.scene = 'countdown';
      next.sceneAt = iso;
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

export function resolveShow(cfg: ShowConfig, live: ShowLive, nowMs: number): ResolvedShow {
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

  // La presentación pasa sola a la cuenta atrás si así se ha configurado.
  if (scene === 'cow' && cfg.cow.autoNextSeconds > 0 && nowMs >= startedAt + cfg.cow.autoNextSeconds * 1000) {
    startedAt += cfg.cow.autoNextSeconds * 1000;
    scene = 'countdown';
  }

  const delay = scene === 'sol' ? cfg.sol.delaySeconds * 1000 : 0;
  const celebrateAt = zero === null ? null : zero + cfg.celebrateAfterSeconds * 1000 + delay;

  // Al llegar la hora, cualquier escena del espectáculo (salvo la fiesta) pasa a la celebración…
  if ((scene === 'cow' || scene === 'countdown' || scene === 'sol') && celebrateAt !== null && nowMs >= celebrateAt && celebrateAt > startedAt - 1000) {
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

/* ---------------- Vídeos subidos ---------------- */
export const VIDEO_CHUNK_BYTES = 3_000_000;
export const VIDEO_MAX_BYTES = 250_000_000;
export interface ShowVideo {
  id: string;
  name: string;
  type: 'video/mp4' | 'video/webm';
  bytes: number;
  chunks: number;
  complete: boolean;
  uploadedAt: string;
  uploadedBy: string;
}

/** Firma binaria de MP4 / WebM (el servidor no se fía de la extensión). */
export function sniffVideoType(buf: Uint8Array): ShowVideo['type'] | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  if (String.fromCharCode(...buf.slice(4, 8)) === 'ftyp') return 'video/mp4';
  return null;
}

/** Lo que recibe cada televisión del canal del espectáculo. */
export interface ShowPayload {
  channel: ShowChannel;
  config: ShowConfig;
  configRevision: number;
  live: ShowLive;
  signageRevision: number;
  media: Record<string, MediaAsset>;
  video: ShowVideo | null;
}

/** Formato HH:MM:SS (o «D días HH:MM:SS») de la cuenta atrás. */
export function splitCountdown(ms: number): { days: number; h: number; m: number; s: number; totalSeconds: number } {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return { days: Math.floor(total / 86400), h: Math.floor((total % 86400) / 3600), m: Math.floor((total % 3600) / 60), s: total % 60, totalSeconds: total };
}

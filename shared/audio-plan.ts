/**
 * Planificador del sonido del ordenador del DJ (función pura, sin navegador).
 *
 * A partir de (configuración, estado en directo, escena resuelta, hora del servidor) decide qué pistas
 * deben estar sonando o programadas:
 *   1. La pista lanzada a mano desde el panel («Reproducir …»).
 *   2. Campanadas automáticas: el primer golpe coincide con el cero de la cuenta atrás
 *      (+ retraso de la emisión en la Puerta del Sol). Se anulan si la cuenta atrás se pausa o detiene.
 *   3. Celebración automática a la hora de «¡Feliz Año Nuevo!».
 * Si se lanzó a mano la misma pista a menos de 60 s, la automática no suena (no se duplica).
 * «Detener reproducción» corta también las automáticas que ya hubieran empezado.
 * Si dos pistas se solapan, manda la que empezó más tarde (la anterior se funde al empezar la nueva).
 * Una pista manual anterior sigue sonando hasta que empieza la nueva (margen de sincronización).
 * Entrada tardía: si el ordenador se conecta con una pista ya empezada, entra en su punto exacto
 * (salvo que falte menos de medio segundo para el final).
 *
 * Claves estables: las automáticas se identifican por el cero de la cuenta atrás (no por su hora de inicio),
 * así un cambio de escena (p. ej. a la Puerta del Sol, que tiene retraso) no las duplica. Si una pista ya está
 * sonando (`started`), se respeta la hora a la que empezó: nunca salta dentro del archivo.
 */
import { BUILTIN_AUDIO, CHIMES_TIMING, type AudioCue } from './show-assets.ts';
import type { ResolvedShow, ShowConfig, ShowLive } from './show.ts';

export interface PlannedCue {
  /** Identificador estable de esta reproducción (manual:<seq>:<inicio>, auto-chimes:<cero>, auto-ny:<cero>). */
  key: string;
  cue: AudioCue;
  source: 'manual' | 'auto';
  /** Inicio (hora del servidor, ms). */
  startAtMs: number;
  /** Punto del archivo en el que entra si ya ha empezado (ms). */
  offsetMs: number;
  /** Fin previsto: el final del archivo o el inicio de la pista siguiente, lo que llegue antes. */
  endAtMs: number;
  durationMs: number;
}

/** Margen para considerar que una pista lanzada a mano sustituye a la automática equivalente. */
export const MANUAL_OVERRIDE_MS = 60_000;
/** No se entra en una pista si falta menos de esto para su final. */
export const LATE_JOIN_TAIL_MS = 500;

/** Clave de una pista lanzada a mano: única aunque se reinicie la numeración (otro canal, otra sesión). */
export const manualKey = (seq: number, startAtMs: number) => `manual:${seq}:${startAtMs}`;

export function planAudio(
  cfg: ShowConfig,
  live: ShowLive,
  resolved: ResolvedShow,
  nowMs: number,
  alreadyPlayed: ReadonlySet<string> = new Set(),
  durations: Partial<Record<AudioCue, number>> = {},
  /** Pistas que ya están sonando en este ordenador: clave → hora (servidor, ms) a la que empezaron. */
  started: ReadonlyMap<string, number> = new Map(),
): PlannedCue[] {
  // Módulo de Nochevieja desactivado: no suena nada (ni manual ni automático).
  if (cfg.enabled === false) return [];
  const dur = (c: AudioCue) => durations[c] ?? BUILTIN_AUDIO[c].durationMs;
  const a = live.audio;
  const manualStart = a.startAt ? Date.parse(a.startAt) : null;
  const stoppedAt = a.stoppedAt ? Date.parse(a.stoppedAt) : Number.NEGATIVE_INFINITY;
  const manualNear = (cue: AudioCue, t: number) => a.last === cue && manualStart !== null && Math.abs(manualStart - t) <= MANUAL_OVERRIDE_MS;
  // Una pista ya empezada conserva su hora de inicio aunque cambie la escena.
  const startOf = (key: string, planned: number) => started.get(key) ?? planned;

  const raw: Omit<PlannedCue, 'offsetMs' | 'endAtMs'>[] = [];
  if (cfg.audio.output === 'dj' && resolved.on && resolved.countdown.running && resolved.countdown.zeroAt !== null) {
    const zeroAt = resolved.countdown.zeroAt;
    if (cfg.audio.autoChimes) {
      // El cero de las campanadas incluye el retraso de la emisión si se ve la Puerta del Sol.
      const chimeZero = resolved.celebrateAt !== null ? resolved.celebrateAt - cfg.celebrateAfterSeconds * 1000 : zeroAt;
      const key = `auto-chimes:${zeroAt}`;
      const start = startOf(key, chimeZero - CHIMES_TIMING.firstChimeMs);
      if (!manualNear('chimes', start) && !(stoppedAt >= start)) raw.push({ key, cue: 'chimes', source: 'auto', startAtMs: start, durationMs: dur('chimes') });
    }
    if (cfg.audio.autoNewYear && resolved.celebrateAt !== null) {
      const key = `auto-ny:${zeroAt}`;
      const t = startOf(key, resolved.celebrateAt);
      if (!manualNear('newyear', t) && !(stoppedAt >= t)) raw.push({ key, cue: 'newyear', source: 'auto', startAtMs: t, durationMs: dur('newyear') });
    }
  }
  // La manual va la última: a igualdad de inicio, manda ella. La anterior sigue hasta que empieza la nueva.
  if (a.cue && manualStart !== null && Number.isFinite(manualStart)) {
    const prevStart = a.prev ? Date.parse(a.prev.startAt) : Number.NaN;
    if (a.prev && Number.isFinite(prevStart) && !(stoppedAt >= prevStart) && prevStart <= manualStart) {
      raw.push({ key: manualKey(a.prev.seq, prevStart), cue: a.prev.cue, source: 'manual', startAtMs: prevStart, durationMs: dur(a.prev.cue) });
    }
    raw.push({ key: manualKey(a.seq, manualStart), cue: a.cue, source: 'manual', startAtMs: manualStart, durationMs: dur(a.cue) });
  }

  const sorted = raw.map((r, i) => ({ r, i })).sort((x, y) => x.r.startAtMs - y.r.startAtMs || x.i - y.i).map((x) => x.r);
  const out: PlannedCue[] = [];
  sorted.forEach((r, i) => {
    const nextStart = sorted.slice(i + 1).find((n) => n.startAtMs >= r.startAtMs)?.startAtMs ?? Number.POSITIVE_INFINITY;
    const endAtMs = Math.min(r.startAtMs + r.durationMs, nextStart);
    if (endAtMs <= r.startAtMs) return; // sustituida antes de empezar
    if (alreadyPlayed.has(r.key)) return;
    if (nowMs >= endAtMs) return; // ya terminó o la sustituyó otra
    // Demasiado tarde para entrar (solo si aún no está sonando: la que ya suena llega hasta su final).
    if (!started.has(r.key) && nowMs >= r.startAtMs + r.durationMs - LATE_JOIN_TAIL_MS) return;
    out.push({ ...r, offsetMs: Math.max(0, nowMs - r.startAtMs), endAtMs });
  });
  return out;
}

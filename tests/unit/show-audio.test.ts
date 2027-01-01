import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { getStore } from '@netlify/blobs';
import { createAdminHandler, signageDepsOf, type ApiDeps } from '../../server/api.ts';
import { createScreenHandler } from '../../server/signage.ts';
import type { KV } from '../../server/repo.ts';
import type { BinaryKV } from '../../server/media.ts';
import {
  applyShowCommand,
  defaultShowConfig,
  defaultShowLive,
  MASCOT_TAIL_MS,
  resolveShow,
  showConfigSchema,
  showLiveSchema,
  sniffAudioType,
  type ShowConfig,
  type ShowLive,
} from '../../shared/show.ts';
import { BUILTIN_AUDIO, CHIMES_TIMING, MASCOT_VIDEO } from '../../shared/show-assets.ts';
import { LATE_JOIN_TAIL_MS, manualKey, planAudio } from '../../shared/audio-plan.ts';

const cfg = defaultShowConfig();
const ZERO = Date.parse('2026-12-31T23:00:00Z'); // 00:00 del 1 de enero en Madrid
const iso = (ms: number) => new Date(ms).toISOString();
const live = (over: Partial<ShowLive> = {}): ShowLive => ({ ...defaultShowLive(), active: true, ...over });
const withAudio = (c: ShowConfig, patch: Partial<ShowConfig['audio']>): ShowConfig => ({ ...c, audio: { ...c.audio, ...patch } });

describe('configuración y estado: compatibles con lo ya guardado', () => {
  it('una configuración antigua (sin mascota ni audio) se lee con los valores por defecto', () => {
    const { mascot, audio, ...old } = defaultShowConfig();
    void [mascot, audio];
    const parsed = showConfigSchema.parse(JSON.parse(JSON.stringify(old)));
    expect(parsed.mascot).toEqual({ next: 'countdown' });
    expect(parsed.audio.output).toBe('dj');
    expect(parsed.audio.leadMs).toBe(3000);
    expect([parsed.audio.autoChimes, parsed.audio.autoNewYear]).toEqual([true, true]);
    expect(parsed.audio.cues.welcome).toEqual({ mediaId: null, gainDb: 0, linkScene: false });
    expect(parsed.audio.cues.mascot.linkScene).toBe(true);
    expect(parsed.audio.cues.newyear.linkScene).toBe(true);
    // Audio a medias: se completan las pistas que falten.
    const partial = showConfigSchema.parse({ ...old, audio: { output: 'tv', cues: { grapes: { gainDb: -3 } } } });
    expect(partial.audio.output).toBe('tv');
    expect(partial.audio.cues.grapes).toEqual({ mediaId: null, gainDb: -3, linkScene: false });
    expect(partial.audio.cues.chimes.gainDb).toBe(0);
  });

  it('valida los límites del sonido', () => {
    expect(showConfigSchema.safeParse(withAudio(cfg, { leadMs: 500 })).success).toBe(false);
    expect(showConfigSchema.safeParse(withAudio(cfg, { leadMs: 11000 })).success).toBe(false);
    const loud = { ...cfg, audio: { ...cfg.audio, cues: { ...cfg.audio.cues, chimes: { ...cfg.audio.cues.chimes, gainDb: 9 } } } };
    expect(showConfigSchema.safeParse(loud).success).toBe(false);
    expect(showConfigSchema.safeParse({ ...cfg, mascot: { next: 'sol' } }).success).toBe(false);
  });

  it('un estado en directo antiguo (sin audio) se lee sin perder la escena', () => {
    const { audio, before, ...old } = live({ scene: 'sol', seq: 7 });
    void [audio, before];
    const parsed = showLiveSchema.parse(old);
    expect([parsed.scene, parsed.seq, parsed.audio.cue, parsed.audio.seq, parsed.before]).toEqual(['sol', 7, null, 0, null]);
  });
});

describe('órdenes de audio y mascota', () => {
  const t0 = new Date('2026-12-31T21:00:00Z');
  const T = t0.getTime();

  it('PRESENTAR MASCOTA: escena ya, vídeo y voz del DJ a la misma hora (con margen)', () => {
    const l = applyShowCommand(defaultShowLive(), cfg, { action: 'scene', scene: 'mascot' }, t0, 'a');
    expect([l.active, l.scene, l.sceneAt]).toEqual([true, 'mascot', iso(T + 3000)]);
    expect(l.audio).toMatchObject({ cue: 'mascot', seq: 1, startAt: iso(T + 3000), last: 'mascot' });
    // Se ve desde el primer momento (primer fotograma) aunque el vídeo empiece después.
    expect(resolveShow(cfg, l, T + 100).scene).toBe('mascot');
    // Con el sonido en las teles, no se manda voz al DJ (la pone el propio vídeo).
    const tv = applyShowCommand(defaultShowLive(), withAudio(cfg, { output: 'tv' }), { action: 'scene', scene: 'mascot' }, t0, 'a');
    expect([tv.scene, tv.audio.cue]).toEqual(['mascot', null]);
  });

  it('Reproducir…: inicio con margen, escena enlazada y Detener', () => {
    let l = live({ scene: 'party', sceneAt: iso(T - 60_000) });
    l = applyShowCommand(l, cfg, { action: 'audio-play', cue: 'welcome' }, t0, 'a');
    expect(l.audio).toMatchObject({ cue: 'welcome', seq: 1, startAt: iso(T + 3000) });
    expect(l.scene).toBe('party'); // la bienvenida no cambia las teles por defecto
    l = applyShowCommand(l, cfg, { action: 'audio-play', cue: 'welcome', linkScene: true }, new Date(T + 10_000), 'a');
    expect([l.audio.seq, l.scene, l.sceneAt]).toEqual([2, 'cow', iso(T + 13_000)]);
    // Hasta que empieza el sonido, las teles siguen en la escena anterior.
    expect(resolveShow(cfg, l, T + 11_000).scene).toBe('party');
    expect(resolveShow(cfg, l, T + 13_000).scene).toBe('cow');
    // La celebración cambia las teles por defecto, a la vez que suena.
    l = applyShowCommand(l, cfg, { action: 'audio-play', cue: 'newyear' }, new Date(T + 20_000), 'a');
    expect([l.scene, l.sceneAt, l.audio.startAt]).toEqual(['newyear', iso(T + 23_000), iso(T + 23_000)]);
    expect(resolveShow(cfg, l, T + 21_000).scene).toBe('cow');
    // Las campanadas no tienen escena propia.
    const c = applyShowCommand(l, cfg, { action: 'audio-play', cue: 'chimes', linkScene: true }, new Date(T + 30_000), 'a');
    expect([c.scene, c.audio.cue]).toEqual(['newyear', 'chimes']);
    // Detener reproducción.
    const s = applyShowCommand(c, cfg, { action: 'audio-stop' }, new Date(T + 31_000), 'a');
    expect([s.audio.cue, s.audio.last, s.audio.stoppedAt, s.active]).toEqual([null, 'chimes', iso(T + 31_000), true]);
    // DETENER TODO también corta el sonido.
    const all = applyShowCommand(c, cfg, { action: 'stop' }, new Date(T + 32_000), 'a');
    expect([all.active, all.audio.cue, all.audio.stoppedAt]).toEqual([false, null, iso(T + 32_000)]);
    expect(() => applyShowCommand(l, cfg, { action: 'audio-play' }, t0, 'a')).toThrow();
    // El margen es configurable.
    const lead = applyShowCommand(defaultShowLive(), withAudio(cfg, { leadMs: 6000 }), { action: 'audio-play', cue: 'grapes', linkScene: true }, t0, 'a');
    expect([lead.audio.startAt, lead.scene, lead.active]).toEqual([iso(T + 6000), 'countdown', true]);
    expect(resolveShow(cfg, lead, T + 1000).on).toBe(false); // estaba apagado hasta que empieza
  });

  it('salir de la mascota con otra escena para su voz (sin cortar las automáticas)', () => {
    const m = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'scene', scene: 'mascot' }, t0, 'a');
    expect(m.audio.cue).toBe('mascot');
    for (const cmd of [
      { action: 'scene', scene: 'countdown' },
      { action: 'scene', scene: 'party' },
      { action: 'party' },
      { action: 'celebrate' },
      { action: 'cd-target' },
      { action: 'cd-manual', seconds: 30 },
    ] as const) {
      const n = applyShowCommand(m, cfg, cmd, new Date(T + 5000), 'a');
      expect([n.audio.cue, n.audio.last, n.audio.stoppedAt]).toEqual([null, 'mascot', null]);
    }
    // Volver a pulsar la mascota la relanza; y otra escena sin la mascota sonando no toca el audio.
    expect(applyShowCommand(m, cfg, { action: 'scene', scene: 'mascot' }, new Date(T + 5000), 'a').audio).toMatchObject({ cue: 'mascot', seq: 2 });
    const w = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'audio-play', cue: 'welcome' }, t0, 'a');
    expect(applyShowCommand(w, cfg, { action: 'scene', scene: 'countdown' }, new Date(T + 1000), 'a').audio.cue).toBe('welcome');
    // El paso automático al final del vídeo no es una orden: no toca el audio y la voz termina sola.
    const end = T + 3000 + MASCOT_VIDEO.durationMs + MASCOT_TAIL_MS;
    expect(resolveShow(cfg, m, end + 10).scene).toBe('countdown');
    expect(planAudio(cfg, m, resolveShow(cfg, m, end - 2000), end - 2000).map((x) => x.cue)).toContain('mascot');
  });

  it('la mascota termina y pasa sola a la escena siguiente (configurable)', () => {
    const l = applyShowCommand(defaultShowLive(), cfg, { action: 'scene', scene: 'mascot' }, t0, 'a');
    const start = T + 3000;
    const end = start + MASCOT_VIDEO.durationMs + MASCOT_TAIL_MS;
    expect(resolveShow(cfg, l, end - 1).scene).toBe('mascot');
    const after = resolveShow(cfg, l, end);
    expect([after.scene, after.startedAt, after.key]).toEqual(['countdown', end, `countdown:${end}`]);
    expect(resolveShow({ ...cfg, mascot: { next: 'party' } }, l, end + 10).scene).toBe('party');
    const cow = { ...cfg, mascot: { next: 'cow' as const }, cow: { ...cfg.cow, autoNextSeconds: 30 } };
    expect(resolveShow(cow, l, end + 10).scene).toBe('cow');
    expect(resolveShow(cow, l, end + 31_000).scene).toBe('countdown');
  });

  it('a medianoche la mascota también pasa a la celebración', () => {
    const l = live({ scene: 'mascot', sceneAt: iso(ZERO - 10_000) });
    const r = resolveShow(cfg, l, ZERO + 36_000);
    expect([r.scene, r.startedAt]).toEqual(['newyear', ZERO + 36_000]);
  });
});

describe('planificador del ordenador del DJ', () => {
  const T = ZERO - 3600_000;
  const first = CHIMES_TIMING.firstChimeMs;
  const plan = (c: ShowConfig, l: ShowLive, now: number, played?: Set<string>, started?: Map<string, number>) =>
    planAudio(c, l, resolveShow(c, l, now), now, played, {}, started);
  const M1 = manualKey(1, T + 3000);

  it('pista manual: programada, entrada tardía y fin', () => {
    const l = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'audio-play', cue: 'welcome' }, new Date(T), 'a');
    // Las automáticas de medianoche también aparecen (programadas para dentro de una hora).
    expect(plan(cfg, l, T + 1000).map((x) => x.key)).toEqual([M1, `auto-chimes:${ZERO}`, `auto-ny:${ZERO}`]);
    const c = withAudio(cfg, { autoChimes: false, autoNewYear: false });
    const p = plan(c, l, T + 1000);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ key: M1, cue: 'welcome', source: 'manual', startAtMs: T + 3000, offsetMs: 0, endAtMs: T + 3000 + BUILTIN_AUDIO.welcome.durationMs });
    // Entrada tardía (el ordenador se conecta a mitad).
    expect(plan(c, l, T + 8000)[0].offsetMs).toBe(5000);
    // Demasiado tarde (menos de medio segundo para el final) o ya terminada.
    expect(plan(c, l, T + 3000 + BUILTIN_AUDIO.welcome.durationMs - 400)).toEqual([]);
    expect(plan(c, l, T + 3000 + BUILTIN_AUDIO.welcome.durationMs + 1)).toEqual([]);
    // Ya reproducida en este ordenador: no se repite.
    expect(plan(c, l, T + 8000, new Set([M1]))).toEqual([]);
    // Detenida.
    const s = applyShowCommand(l, c, { action: 'audio-stop' }, new Date(T + 5000), 'a');
    expect(plan(c, s, T + 6000)).toEqual([]);
  });

  it('campanadas automáticas: el primer golpe coincide con el cero de la cuenta atrás', () => {
    const l = live({ scene: 'countdown', sceneAt: iso(T) });
    const p = plan(cfg, l, ZERO - 60_000);
    const chimes = p.find((x) => x.cue === 'chimes')!;
    expect(chimes).toMatchObject({ key: `auto-chimes:${ZERO}`, source: 'auto', startAtMs: ZERO - first });
    const ny = p.find((x) => x.cue === 'newyear')!;
    expect(ny).toMatchObject({ key: `auto-ny:${ZERO}`, startAtMs: ZERO + 36_000 });
    // Si se solapan, manda la que empieza después: las campanadas se funden al empezar la celebración.
    expect(chimes.endAtMs).toBe(Math.min(ZERO - first + BUILTIN_AUDIO.chimes.durationMs, ZERO + 36_000));
    // Apagado o en modo «teles con sonido»: nada automático.
    expect(plan(cfg, { ...l, active: false }, ZERO - 60_000)).toEqual([]);
    expect(plan(withAudio(cfg, { output: 'tv' }), l, ZERO - 60_000)).toEqual([]);
    expect(plan(withAudio(cfg, { autoChimes: false }), l, ZERO - 60_000).map((x) => x.cue)).toEqual(['newyear']);
    expect(plan(withAudio(cfg, { autoNewYear: false }), l, ZERO - 60_000).map((x) => x.cue)).toEqual(['chimes']);
    // Entrada tardía en las campanadas.
    expect(plan(cfg, l, ZERO + 2000).find((x) => x.cue === 'chimes')!.offsetMs).toBe(first + 2000);
  });

  it('con la Puerta del Sol, las campanadas se retrasan lo que va retrasada la emisión', () => {
    const c = { ...cfg, sol: { ...cfg.sol, delaySeconds: 20 } };
    const l = live({ scene: 'sol', sceneAt: iso(T) });
    const p = plan(c, l, ZERO - 60_000);
    expect(p.find((x) => x.cue === 'chimes')!.startAtMs).toBe(ZERO + 20_000 - first);
    expect(p.find((x) => x.cue === 'newyear')!.startAtMs).toBe(ZERO + 56_000);
    // La clave no cambia al pasar la escena a la celebración.
    const later = plan(c, l, ZERO + 57_000);
    expect(later.map((x) => x.key)).toEqual([`auto-ny:${ZERO}`]);
  });

  it('cuenta atrás manual de prueba, pausa y reanudación', () => {
    const t = new Date(T);
    let l = applyShowCommand(defaultShowLive(), cfg, { action: 'cd-manual', seconds: 30 }, t, 'a');
    const zero = T + 30_000;
    expect(plan(cfg, l, T + 1000).find((x) => x.cue === 'chimes')!.startAtMs).toBe(zero - first);
    l = applyShowCommand(l, cfg, { action: 'cd-pause' }, new Date(T + 5000), 'a');
    expect(plan(cfg, l, T + 6000)).toEqual([]); // en pausa: se anulan
    l = applyShowCommand(l, cfg, { action: 'cd-resume' }, new Date(T + 65_000), 'a');
    const p = plan(cfg, l, T + 66_000).find((x) => x.cue === 'chimes')!;
    expect(p.startAtMs).toBe(T + 65_000 + 25_000 - first);
    expect(p.key).toBe(`auto-chimes:${T + 90_000}`);
  });

  it('lo lanzado a mano sustituye a la automática equivalente y «Detener» la corta', () => {
    const base = live({ scene: 'countdown', sceneAt: iso(T) });
    // Campanadas lanzadas a mano 30 s antes de las automáticas: no se duplican.
    const m = applyShowCommand(base, cfg, { action: 'audio-play', cue: 'chimes' }, new Date(ZERO - first - 33_000), 'a');
    const p = plan(cfg, m, ZERO - first - 10_000);
    expect(p.map((x) => x.key)).toEqual([manualKey(1, ZERO - first - 30_000), `auto-ny:${ZERO}`]);
    // Aunque luego se detenga la manual, la automática ya no vuelve.
    const s = applyShowCommand(m, cfg, { action: 'audio-stop' }, new Date(ZERO - first - 20_000), 'a');
    expect(plan(cfg, s, ZERO - first - 10_000).map((x) => x.cue)).toEqual(['newyear']);
    // Celebración lanzada a mano cerca de la hora: sustituye a la automática.
    const ny = applyShowCommand(base, cfg, { action: 'audio-play', cue: 'newyear', linkScene: false }, new Date(ZERO + 30_000), 'a');
    expect(plan(cfg, ny, ZERO + 31_000).filter((x) => x.cue === 'newyear').map((x) => x.key)).toEqual([manualKey(1, ZERO + 33_000)]);
    // Otra pista (bienvenida) a mano durante las campanadas: manda la más reciente.
    const w = applyShowCommand(base, cfg, { action: 'audio-play', cue: 'welcome' }, new Date(ZERO), 'a');
    const pw = plan(cfg, w, ZERO + 1000);
    expect(pw.find((x) => x.cue === 'chimes')!.endAtMs).toBe(ZERO + 3000);
    // «Detener reproducción» con las automáticas sonando: se cortan (la celebración posterior sigue programada).
    const stop = applyShowCommand(base, cfg, { action: 'audio-stop' }, new Date(ZERO + 1000), 'a');
    expect(plan(cfg, stop, ZERO + 1500).map((x) => x.cue)).toEqual(['newyear']);
  });

  it('las claves manuales no se repiten entre canales ni sesiones (ensayo en MODO PRUEBA y luego EN DIRECTO)', () => {
    // Los dos canales numeran desde 1: la misma secuencia con otra hora de inicio es otra reproducción.
    const test = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'audio-play', cue: 'welcome' }, new Date(T), 'a');
    const real = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'audio-play', cue: 'welcome' }, new Date(T + 600_000), 'a');
    expect([test.audio.seq, real.audio.seq]).toEqual([1, 1]);
    const c = withAudio(cfg, { autoChimes: false, autoNewYear: false });
    const playedInTest = new Set(plan(c, test, T + 4000).map((x) => x.key));
    expect(plan(c, real, T + 604_000, playedInTest).map((x) => x.key)).toEqual([manualKey(1, T + 603_000)]);
  });

  it('una pista que ya suena llega hasta su final (la regla de entrada tardía solo vale para las que no han empezado)', () => {
    const c = withAudio(cfg, { autoChimes: false, autoNewYear: false });
    const l = applyShowCommand(live({ scene: 'party' }), c, { action: 'audio-play', cue: 'welcome' }, new Date(T), 'a');
    const end = T + 3000 + BUILTIN_AUDIO.welcome.durationMs;
    const near = end - LATE_JOIN_TAIL_MS + 100;
    expect(plan(c, l, near)).toEqual([]); // no se entra tan tarde…
    const p = plan(c, l, near, new Set(), new Map([[M1, T + 3000]]));
    expect(p.map((x) => [x.key, x.endAtMs])).toEqual([[M1, end]]); // …pero la que suena no se corta antes
    expect(plan(c, l, end, new Set(), new Map([[M1, T + 3000]]))).toEqual([]);
  });

  it('módulo desactivado: el ordenador del DJ no reproduce nada', () => {
    const c = { ...cfg, enabled: false };
    const l = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'audio-play', cue: 'grapes' }, new Date(T), 'a');
    expect(plan(cfg, l, T + 4000).some((x) => x.cue === 'grapes')).toBe(true);
    expect(plan(c, l, T + 4000)).toEqual([]);
    expect(plan(c, live({ scene: 'countdown', sceneAt: iso(T) }), ZERO - 8000)).toEqual([]);
  });

  it('la pista manual anterior sigue sonando hasta que empieza la nueva', () => {
    const c = withAudio(cfg, { autoChimes: false, autoNewYear: false });
    let l = applyShowCommand(live({ scene: 'party' }), c, { action: 'audio-play', cue: 'grapes' }, new Date(T), 'a');
    l = applyShowCommand(l, c, { action: 'audio-play', cue: 'welcome' }, new Date(T + 8000), 'a');
    expect(l.audio.prev).toEqual({ cue: 'grapes', seq: 1, startAt: iso(T + 3000) });
    const p = plan(c, l, T + 9000);
    expect(p.map((x) => [x.key, x.startAtMs, x.endAtMs])).toEqual([
      [manualKey(1, T + 3000), T + 3000, T + 11_000], // se funde justo al empezar la nueva
      [manualKey(2, T + 11_000), T + 11_000, T + 11_000 + BUILTIN_AUDIO.welcome.durationMs],
    ]);
    expect(plan(c, l, T + 11_500).map((x) => x.key)).toEqual([manualKey(2, T + 11_000)]);
    // «Detener reproducción» corta las dos.
    const s = applyShowCommand(l, c, { action: 'audio-stop' }, new Date(T + 9500), 'a');
    expect([s.audio.prev, plan(c, s, T + 10_000)]).toEqual([null, []]);
  });

  it('corregir una pulsación antes de que suene: la equivocada no llega a oírse', () => {
    const c = withAudio(cfg, { autoChimes: false, autoNewYear: false });
    let l = applyShowCommand(live({ scene: 'party' }), c, { action: 'audio-play', cue: 'grapes' }, new Date(T), 'a');
    l = applyShowCommand(l, c, { action: 'audio-play', cue: 'welcome' }, new Date(T + 8000), 'a');
    // Pulsación equivocada (uvas) corregida 1 s después (bienvenida) antes de empezar a sonar.
    l = applyShowCommand(l, c, { action: 'audio-play', cue: 'grapes' }, new Date(T + 9000), 'a');
    l = applyShowCommand(l, c, { action: 'audio-play', cue: 'newyear' }, new Date(T + 10_000), 'a');
    // Lo que sonaba (las uvas de la 1.ª pulsación) sigue hasta que empieza la última; las intermedias no suenan.
    expect(l.audio.prev).toEqual({ cue: 'grapes', seq: 1, startAt: iso(T + 3000) });
    expect(plan(c, l, T + 11_500).map((x) => x.cue)).toEqual(['grapes', 'newyear']);
    expect(plan(c, l, T + 13_500).map((x) => x.cue)).toEqual(['newyear']);
  });

  it('cambiar de escena durante las campanadas (Puerta del Sol con retraso) no las repite ni salta la celebración', () => {
    const c = { ...cfg, sol: { ...cfg.sol, mode: 'youtube' as const, youtube: 'dQw4w9WgXcQ', delaySeconds: 5 } };
    const cd = live({ scene: 'countdown', sceneAt: iso(T) });
    const before = plan(c, cd, ZERO - 8000);
    const chimes = before.find((x) => x.cue === 'chimes')!;
    expect([chimes.key, chimes.startAtMs]).toEqual([`auto-chimes:${ZERO}`, ZERO - first]);
    // A Z−4 s pasan las teles a la Puerta del Sol: misma clave y, como ya suena, misma hora de inicio (sin saltos).
    const sol = applyShowCommand(cd, c, { action: 'scene', scene: 'sol' }, new Date(ZERO - 4000), 'a');
    const started = new Map([[chimes.key, chimes.startAtMs]]);
    const p = plan(c, sol, ZERO - 3000, new Set(), started);
    const ch2 = p.find((x) => x.cue === 'chimes')!;
    expect([ch2.key, ch2.startAtMs, ch2.offsetMs]).toEqual([`auto-chimes:${ZERO}`, ZERO - first, first - 3000]);
    // La celebración (aún no empezada) sigue a la emisión retrasada, igual que las teles.
    const ny = p.find((x) => x.cue === 'newyear')!;
    expect([ny.key, ny.startAtMs]).toEqual([`auto-ny:${ZERO}`, ZERO + 41_000]);
    expect(resolveShow(c, sol, ZERO + 41_000).scene).toBe('newyear');
    expect(resolveShow(c, sol, ZERO + 40_000).scene).toBe('sol');
    // Ya sonando la celebración, el operador pulsa «¡Feliz Año Nuevo!»: no salta dentro del archivo.
    const ny2 = applyShowCommand(sol, c, { action: 'celebrate' }, new Date(ZERO + 43_000), 'a');
    const after = plan(c, ny2, ZERO + 43_500, new Set(), new Map([[`auto-ny:${ZERO}`, ZERO + 41_000]]));
    expect(after.filter((x) => x.cue === 'newyear').map((x) => [x.key, x.startAtMs, x.offsetMs])).toEqual([[`auto-ny:${ZERO}`, ZERO + 41_000, 2500]]);
    // Al revés (Sol → cuenta atrás porque falla la emisión): tampoco cambia la clave de las campanadas.
    const solFirst = live({ scene: 'sol', sceneAt: iso(T) });
    const s0 = plan(c, solFirst, ZERO - 8000).find((x) => x.cue === 'chimes')!;
    expect([s0.key, s0.startAtMs]).toEqual([`auto-chimes:${ZERO}`, ZERO + 5000 - first]);
    const back = applyShowCommand(solFirst, c, { action: 'scene', scene: 'countdown' }, new Date(ZERO), 'a');
    const b = plan(c, back, ZERO + 1000, new Set(), new Map([[s0.key, s0.startAtMs]])).find((x) => x.cue === 'chimes')!;
    expect([b.key, b.startAtMs]).toEqual([`auto-chimes:${ZERO}`, ZERO + 5000 - first]);
  });

  it('usa la duración real de una grabación propia', () => {
    const l = applyShowCommand(live({ scene: 'party' }), cfg, { action: 'audio-play', cue: 'grapes' }, new Date(T), 'a');
    const p = planAudio(cfg, l, resolveShow(cfg, l, T), T, new Set(), { grapes: 5000 });
    expect(p[0].endAtMs).toBe(T + 3000 + 5000);
  });
});

describe('firmas de audio', () => {
  const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(new Array(16).fill(0)));
  it('reconoce MP3, WAV, M4A y OGG; rechaza el resto', () => {
    expect(sniffAudioType(bytes('ID3', [4, 0]))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes([0xff, 0xf3]))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes('RIFF', [1, 2, 3, 4], 'WAVE'))).toBe('audio/wav');
    expect(sniffAudioType(bytes([0, 0, 0, 0x20], 'ftypM4A '))).toBe('audio/mp4');
    expect(sniffAudioType(bytes('OggS'))).toBe('audio/ogg');
    // Cualquier contenedor MP4 (AAC con marca mp42, isom, dash…): decodeAudioData decide al cargarlo.
    expect(sniffAudioType(bytes([0, 0, 0, 0x18], 'ftypmp42'))).toBe('audio/mp4');
    expect(sniffAudioType(bytes([0, 0, 0, 0x18], 'ftypisom'))).toBe('audio/mp4');
    expect(sniffAudioType(bytes([0, 0, 0, 0x18], 'ftypdash'))).toBe('audio/mp4');
    expect(sniffAudioType(bytes('RIFF', [1, 2, 3, 4], 'AVI '))).toBeNull();
    expect(sniffAudioType(bytes('<html>'))).toBeNull();
  });
});

/* ---------------- API ---------------- */
const ORIGIN = 'https://torero.example';
let server: BlobsServer;
let dir: string;
let url: string;
let storeName: string;

function deps(): ApiDeps {
  const mk = (name: string) => getStore({ name, siteID: 'test', token: 't', edgeURL: url, uncachedEdgeURL: url, consistency: 'strong' });
  return {
    content: mk(`${storeName}-content`) as unknown as KV,
    media: mk(`${storeName}-media`) as unknown as BinaryKV,
    auth: async (req) => ((req.headers.get('authorization') ?? '') === 'Bearer tok-admin' ? { id: '1', email: 'admin@torero.es', roles: ['admin'] } : null),
    adminEmails: [],
    purge: async () => undefined,
  };
}
const admin = (p: string, init: RequestInit = {}, opts: { token?: string; csrf?: boolean; origin?: string } = {}) => {
  const h = new Headers(init.headers);
  if (opts.csrf !== false) h.set('X-Torero-Admin', '1');
  h.set('Authorization', `Bearer ${opts.token ?? 'tok-admin'}`);
  h.set('Origin', opts.origin ?? ORIGIN);
  if (typeof init.body === 'string') h.set('Content-Type', 'application/json');
  return createAdminHandler(deps())(new Request(`${ORIGIN}/api/admin${p}`, { ...init, headers: h }));
};
const screen = (p: string) => createScreenHandler(signageDepsOf(deps()))(new Request(`${ORIGIN}${p}`));
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });

async function uploadAudio(head: number[], bytes = 4000): Promise<{ status: number; id: string }> {
  const c = await admin('/signage/videos', post({ name: 'voz.mp3', bytes, kind: 'audio' }));
  const { video } = await c.json();
  const data = new Uint8Array(bytes);
  data.set(head);
  const r = await admin(`/signage/videos/${video.id}/0`, { method: 'PUT', body: new Blob([data]), headers: { 'Content-Type': 'application/octet-stream' } });
  if (r.status !== 200) return { status: r.status, id: video.id };
  const done = await admin(`/signage/videos/${video.id}/complete`, { method: 'POST' });
  return { status: done.status, id: video.id };
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'torero-audio-'));
  server = new BlobsServer({ directory: dir, token: 't' });
  url = `http://localhost:${(await server.start()).port}`;
});
afterAll(async () => {
  await server.stop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  storeName = `a${Math.random().toString(36).slice(2, 8)}`;
});

describe('API: audio del DJ', () => {
  it('órdenes de audio por el canal de las teles', async () => {
    const r = await admin('/signage/show/command', post({ channel: 'test', action: 'audio-play', cue: 'grapes', linkScene: true }));
    expect(r.status).toBe(200);
    const pub = await (await screen('/api/screen/show/test')).json();
    expect(pub.live.audio).toMatchObject({ cue: 'grapes', seq: 1 });
    expect([pub.live.scene, pub.live.active]).toEqual(['countdown', true]);
    expect(pub.config.audio.output).toBe('dj');
    expect((await admin('/signage/show/command', post({ channel: 'test', action: 'audio-play', cue: 'karaoke' }))).status).toBe(400);
    expect((await admin('/signage/show/command', post({ channel: 'test', action: 'audio-stop' }))).status).toBe(200);
    expect((await (await screen('/api/screen/show/test')).json()).live.audio.cue).toBeNull();
    // El canal en directo no se ha tocado.
    expect((await (await screen('/api/screen/show/live')).json()).live.audio.seq).toBe(0);
  });

  it('sube una grabación propia (MP3), la asigna a una pista y no deja borrarla en uso', async () => {
    const up = await uploadAudio([0x49, 0x44, 0x33, 4, 0]); // «ID3»
    expect(up.status).toBe(200);
    const s = await (await admin('/signage/show')).json();
    const item = s.videos.find((v: { id: string }) => v.id === up.id);
    expect(item).toMatchObject({ kind: 'audio', type: 'audio/mpeg', complete: true });
    const config = structuredClone(s.config);
    config.audio.cues.welcome.mediaId = up.id;
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config, baseRevision: s.revision }) })).status).toBe(200);
    const pub = await (await screen('/api/screen/show/live')).json();
    // El canal público solo lleva lo necesario para descargarla (ni el nombre ni quién la subió).
    expect(pub.audioMedia[up.id]).toEqual({ id: up.id, type: 'audio/mpeg', bytes: 4000, chunks: 1, complete: true });
    expect(JSON.stringify(pub)).not.toContain('admin@torero.es');
    expect((await screen(`/api/screen/video/${up.id}/0`)).status).toBe(200);
    expect((await admin(`/signage/videos/${up.id}`, { method: 'DELETE' })).status).toBe(409);
    // Un audio no sirve como vídeo de la Puerta del Sol, ni un vídeo como pista.
    const bad = structuredClone(config);
    bad.sol.videoId = up.id;
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config: bad, baseRevision: s.revision + 1 }) })).status).toBe(422);
    // Al volver a la pista incluida ya se puede borrar.
    config.audio.cues.welcome.mediaId = null;
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config, baseRevision: s.revision + 1 }) })).status).toBe(200);
    expect((await admin(`/signage/videos/${up.id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('acepta WAV, M4A y OGG y rechaza lo que no es audio', async () => {
    const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));
    expect((await uploadAudio([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')])).status).toBe(200);
    expect((await uploadAudio([0, 0, 0, 0x20, ...ascii('ftypM4A ')])).status).toBe(200);
    expect((await uploadAudio(ascii('OggS'))).status).toBe(200);
    expect((await uploadAudio(ascii('<html><body>'))).status).toBe(415);
    expect((await uploadAudio([0, 0, 0, 0x18, ...ascii('ftypmp42')])).status).toBe(200); // M4A con marca mp42
    expect((await uploadAudio([0x1a, 0x45, 0xdf, 0xa3])).status).toBe(415); // WebM: vídeo, no audio
    expect((await admin('/signage/videos', post({ name: 'x.mp3', bytes: 4000, kind: 'texto' }))).status).toBe(400);
    expect((await admin('/signage/videos', post({ name: 'x.mp3', bytes: 70_000_000, kind: 'audio' }))).status).toBe(413);
    // Los vídeos siguen funcionando igual (sin «kind» = vídeo).
    const v = await (await admin('/signage/videos', post({ name: 'sol.mp4', bytes: 2000 }))).json();
    expect(v.video.kind).toBe('video');
    // Una pista no puede apuntar a una grabación inexistente.
    const s = await (await admin('/signage/show')).json();
    const config = structuredClone(s.config);
    config.audio.cues.chimes.mediaId = v.video.id;
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config, baseRevision: s.revision }) })).status).toBe(422);
  });

  it('latido del ordenador del DJ: autenticado, validado y visible en el panel', async () => {
    const beat = { channel: 'test', stationId: 'dj-0123456789abcdef', name: 'Chrome · Windows', device: 'Altavoces (USB Audio CODEC)', ready: true, playing: { cue: 'welcome', seq: 3 } };
    expect((await admin('/signage/show/audio-station', post(beat), { token: 'nadie' })).status).toBe(401);
    expect((await admin('/signage/show/audio-station', post(beat), { csrf: false })).status).toBe(403);
    expect((await admin('/signage/show/audio-station', post(beat), { origin: 'https://malo.example' })).status).toBe(403);
    expect((await admin('/signage/show/audio-station', post({ ...beat, stationId: '../x' }))).status).toBe(422);
    expect((await admin('/signage/show/audio-station', post({ ...beat, playing: { cue: 'otra', seq: 1 } }))).status).toBe(422);
    expect((await admin('/signage/show/audio-station', { method: 'GET' })).status).toBe(405);
    const ok = await admin('/signage/show/audio-station', post(beat));
    expect(ok.status).toBe(200);
    expect((await ok.json()).station).toMatchObject({ stationId: beat.stationId, who: 'admin@torero.es', ready: true });
    await admin('/signage/show/audio-station', post({ ...beat, stationId: 'dj-segundo-ordenador', playing: null }));
    const s = await (await admin('/signage/show')).json();
    expect(s.audioStations.test.map((x: { stationId: string }) => x.stationId).sort()).toEqual(['dj-0123456789abcdef', 'dj-segundo-ordenador']);
    expect(s.audioStations.live).toEqual([]);
  });
});

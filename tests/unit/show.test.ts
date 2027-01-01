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
  chimeAtMs,
  defaultShowConfig,
  defaultShowLive,
  madridToUtcMs,
  parseYouTube,
  resolveShow,
  showConfigSchema,
  VIDEO_CHUNK_BYTES,
  youTubeEmbedUrl,
  type ShowLive,
} from '../../shared/show.ts';
import { PARTY_PRESETS, partySchema } from '../../shared/signage.ts';

const cfg = defaultShowConfig();
const ZERO = Date.parse('2026-12-31T23:00:00Z'); // 00:00 del 1 de enero en Madrid (UTC+1)
const at = (iso: string) => new Date(iso);
const live = (over: Partial<ShowLive> = {}): ShowLive => ({ ...defaultShowLive(), active: true, ...over });

describe('espectáculo de Nochevieja: hora y resolución', () => {
  it('las campanadas son a medianoche de Madrid (invierno y verano)', () => {
    expect(chimeAtMs(cfg)).toBe(ZERO);
    expect(madridToUtcMs('2026-07-01', '12:00:00')).toBe(Date.parse('2026-07-01T10:00:00Z'));
    expect(showConfigSchema.safeParse(cfg).success).toBe(true);
  });

  it('apagado: las teles siguen su programación (salvo piloto automático en su ventana)', () => {
    expect(resolveShow(cfg, defaultShowLive(), ZERO - 60_000).on).toBe(false);
    const auto = { ...cfg, autopilot: { enabled: true, minutesBefore: 5 } };
    expect(resolveShow(auto, defaultShowLive(), ZERO - 6 * 60_000).on).toBe(false);
    const r = resolveShow(auto, defaultShowLive(), ZERO - 4 * 60_000);
    expect([r.on, r.scene, r.source]).toEqual([true, 'countdown', 'autopilot']);
    // «Detener todo» dentro de la ventana desactiva el piloto automático.
    expect(resolveShow(auto, { ...defaultShowLive(), stoppedAt: new Date(ZERO - 3 * 60_000).toISOString() }, ZERO - 2 * 60_000).on).toBe(false);
  });

  it('módulo desactivado: las teles ignoran el espectáculo (modo fiesta, piloto automático) y solo se acepta «detener»', () => {
    const off = { ...cfg, enabled: false, autopilot: { enabled: true, minutesBefore: 5 } };
    // Encendido y en modo fiesta desde Nochevieja: con el módulo desactivado vuelve la programación habitual.
    const party = live({ scene: 'party', sceneAt: new Date(ZERO - 3600_000).toISOString() });
    expect(resolveShow(cfg, party, ZERO + 86_400_000).on).toBe(true);
    expect(resolveShow(off, party, ZERO + 86_400_000).on).toBe(false);
    // Ni el piloto automático.
    expect(resolveShow(off, defaultShowLive(), ZERO - 60_000).on).toBe(false);
    expect(() => applyShowCommand(party, off, { action: 'scene', scene: 'countdown' }, at('2027-01-01T18:00:00Z'), 'a')).toThrow(/desactivado/);
    expect(applyShowCommand(party, off, { action: 'stop' }, at('2027-01-01T18:00:00Z'), 'a').active).toBe(false);
    // Configuraciones guardadas antes de existir el interruptor: se leen como activadas.
    const { enabled: _omit, ...old } = cfg;
    void _omit;
    expect(showConfigSchema.parse(old).enabled).toBe(true);
    expect(showConfigSchema.parse(off).enabled).toBe(false);
  });

  it('a la hora: campanadas → ¡Feliz Año Nuevo! → modo fiesta, sin depender de la red', () => {
    const l = live({ scene: 'countdown', sceneAt: new Date(ZERO - 600_000).toISOString() });
    expect(resolveShow(cfg, l, ZERO - 1000).phase).toBe('before');
    const chimes = resolveShow(cfg, l, ZERO + 10_000);
    expect([chimes.scene, chimes.phase]).toEqual(['countdown', 'chimes']);
    const ny = resolveShow(cfg, l, ZERO + 36_000);
    expect([ny.scene, ny.startedAt]).toEqual(['newyear', ZERO + 36_000]);
    expect(resolveShow(cfg, l, ZERO + 36_000 + 120_000).scene).toBe('party');
    // En la Puerta del Sol, la celebración se retrasa lo que va retrasada la emisión.
    const sol = live({ scene: 'sol', sceneAt: new Date(ZERO - 600_000).toISOString() });
    expect(resolveShow({ ...cfg, sol: { ...cfg.sol, delaySeconds: 20 } }, sol, ZERO + 40_000).scene).toBe('sol');
    expect(resolveShow({ ...cfg, sol: { ...cfg.sol, delaySeconds: 20 } }, sol, ZERO + 57_000).scene).toBe('newyear');
    // La fiesta elegida a mano no se interrumpe.
    expect(resolveShow(cfg, live({ scene: 'party', sceneAt: new Date(ZERO - 600_000).toISOString() }), ZERO + 40_000).scene).toBe('party');
  });

  it('la presentación pasa sola a la cuenta atrás si se configura', () => {
    const c = { ...cfg, cow: { ...cfg.cow, autoNextSeconds: 60 } };
    const l = live({ scene: 'cow', sceneAt: new Date(ZERO - 3_600_000).toISOString() });
    expect(resolveShow(c, l, ZERO - 3_600_000 + 30_000).scene).toBe('cow');
    expect(resolveShow(c, l, ZERO - 3_600_000 + 61_000).scene).toBe('countdown');
  });

  it('órdenes: inicio manual, pausa, reanudar y reiniciar', () => {
    const t0 = at('2026-12-31T20:00:00Z');
    let l = applyShowCommand(defaultShowLive(), cfg, { action: 'cd-manual', seconds: 30 }, t0, 'a');
    expect([l.active, l.scene, l.seq, l.countdown.mode]).toEqual([true, 'countdown', 1, 'manual']);
    expect(resolveShow(cfg, l, t0.getTime() + 10_000).countdown.remainingMs).toBe(20_000);
    l = applyShowCommand(l, cfg, { action: 'cd-pause' }, new Date(t0.getTime() + 10_000), 'a');
    const paused = resolveShow(cfg, l, t0.getTime() + 500_000);
    expect([paused.countdown.running, paused.countdown.remainingMs, paused.scene]).toEqual([false, 20_000, 'countdown']);
    l = applyShowCommand(l, cfg, { action: 'cd-resume' }, new Date(t0.getTime() + 500_000), 'a');
    expect(resolveShow(cfg, l, t0.getTime() + 505_000).countdown.remainingMs).toBe(15_000);
    l = applyShowCommand(l, cfg, { action: 'cd-target' }, new Date(t0.getTime() + 506_000), 'a');
    expect(resolveShow(cfg, l, t0.getTime() + 506_000).countdown.zeroAt).toBe(ZERO);
    l = applyShowCommand(l, cfg, { action: 'stop' }, new Date(t0.getTime() + 507_000), 'a');
    expect([l.active, l.seq]).toEqual([false, 5]);
    expect(() => applyShowCommand(l, cfg, { action: 'cd-manual', seconds: 1 }, t0, 'a')).toThrow();
  });

  it('reconoce enlaces de YouTube (vídeo, directo y canal) y rechaza el resto', () => {
    expect(parseYouTube('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ kind: 'video', id: 'dQw4w9WgXcQ' });
    expect(parseYouTube('https://youtu.be/dQw4w9WgXcQ?t=3')).toEqual({ kind: 'video', id: 'dQw4w9WgXcQ' });
    expect(parseYouTube('https://www.youtube.com/live/dQw4w9WgXcQ')).toEqual({ kind: 'video', id: 'dQw4w9WgXcQ' });
    expect(parseYouTube('https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv')).toEqual({ kind: 'channel', id: 'UCabcdefghijklmnopqrstuv' });
    expect(parseYouTube('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(youTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ', { muted: true, origin: 'https://x.es' })).toMatch(/^https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ\?.*mute=1/);
  });

  it('el modo fiesta acepta configuraciones antiguas (sin láseres) con valores por defecto', () => {
    const { lasers, equalizer, confetti, bpm, ...old } = PARTY_PRESETS['gold-night'].config;
    void [lasers, equalizer, confetti, bpm];
    const p = partySchema.parse(old);
    expect([p.lasers, p.equalizer, p.confetti, p.bpm]).toEqual([0.5, true, 0.3, 120]);
  });
});

/* ---------------- API ---------------- */
const ORIGIN = 'https://torero.example';
let server: BlobsServer;
let dir: string;
let url: string;
let purges: string[][];
let storeName: string;

function deps(): ApiDeps {
  const mk = (name: string) => getStore({ name, siteID: 'test', token: 't', edgeURL: url, uncachedEdgeURL: url, consistency: 'strong' });
  return {
    content: mk(`${storeName}-content`) as unknown as KV,
    media: mk(`${storeName}-media`) as unknown as BinaryKV,
    auth: async (req) => ((req.headers.get('authorization') ?? '') === 'Bearer tok-admin' ? { id: '1', email: 'admin@torero.es', roles: ['admin'] } : null),
    adminEmails: [],
    purge: async (t) => void purges.push(t),
  };
}
const admin = (p: string, init: RequestInit = {}, token = 'tok-admin') => {
  const h = new Headers(init.headers);
  h.set('X-Torero-Admin', '1');
  h.set('Authorization', `Bearer ${token}`);
  h.set('Origin', ORIGIN);
  if (typeof init.body === 'string') h.set('Content-Type', 'application/json');
  return createAdminHandler(deps())(new Request(`${ORIGIN}/api/admin${p}`, { ...init, headers: h }));
};
const screen = (p: string) => createScreenHandler(signageDepsOf(deps()))(new Request(`${ORIGIN}${p}`));

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'torero-show-'));
  server = new BlobsServer({ directory: dir, token: 't' });
  url = `http://localhost:${(await server.start()).port}`;
});
afterAll(async () => {
  await server.stop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  purges = [];
  storeName = `s${Math.random().toString(36).slice(2, 8)}`;
});

describe('API del espectáculo', () => {
  it('las órdenes del panel llegan al canal de las teles y purgan su caché', async () => {
    const before = await screen('/api/screen/show/live');
    expect(before.status).toBe(200);
    expect(before.headers.get('netlify-cache-tag')).toContain('torero-show-live');
    expect((await before.json()).live.active).toBe(false);

    const r = await admin('/signage/show/command', { method: 'POST', body: JSON.stringify({ channel: 'live', action: 'scene', scene: 'sol' }) });
    expect(r.status).toBe(200);
    expect(purges).toContainEqual(['torero-show-live']);
    const after = await (await screen('/api/screen/show/live')).json();
    expect([after.live.active, after.live.scene, after.live.seq]).toEqual([true, 'sol', 1]);
    // El canal de prueba es independiente.
    expect((await (await screen('/api/screen/show/test')).json()).live.active).toBe(false);
    // Sin sesión de administrador, no.
    expect((await admin('/signage/show/command', { method: 'POST', body: JSON.stringify({ channel: 'live', action: 'stop' }) }, 'nadie')).status).toBe(401);
    expect((await admin('/signage/show/command', { method: 'POST', body: JSON.stringify({ channel: 'otro', action: 'stop' }) })).status).toBe(400);
  });

  it('guarda la configuración con control de versiones y la valida', async () => {
    const s = await (await admin('/signage/show')).json();
    const config = { ...s.config, cow: { ...s.config.cow, slogan: 'Eslogan de prueba' } };
    const ok = await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config, baseRevision: s.revision }) });
    expect(ok.status).toBe(200);
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config, baseRevision: s.revision }) })).status).toBe(409);
    const bad = { ...config, chimeTime: '25:00:00' };
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config: bad, baseRevision: s.revision + 1 }) })).status).toBe(422);
    expect((await (await screen('/api/screen/show/live')).json()).config.cow.slogan).toBe('Eslogan de prueba');
  });

  it('hora del servidor sin caché para sincronizar las teles', async () => {
    const r = await screen('/api/screen/time');
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect(Math.abs((await r.json()).now - Date.now())).toBeLessThan(5000);
  });

  it('sube un vídeo por trozos, lo sirve a las teles y no deja borrarlo en uso', async () => {
    const bytes = VIDEO_CHUNK_BYTES + 5000;
    const data = new Uint8Array(bytes);
    data.set([0, 0, 0, 0x18, ...'ftypmp42'.split('').map((c) => c.charCodeAt(0))]);
    const c = await admin('/signage/videos', { method: 'POST', body: JSON.stringify({ name: 'sol.mp4', bytes }) });
    expect(c.status).toBe(201);
    const { video } = await c.json();
    expect(video.chunks).toBe(2);
    const put = (n: number, part: Uint8Array<ArrayBuffer>) => admin(`/signage/videos/${video.id}/${n}`, { method: 'PUT', body: new Blob([part]), headers: { 'Content-Type': 'application/octet-stream' } });
    expect((await put(0, data.slice(0, VIDEO_CHUNK_BYTES))).status).toBe(200);
    expect((await admin(`/signage/videos/${video.id}/complete`, { method: 'POST' })).status).toBe(409);
    expect((await put(1, data.slice(0, 10))).status).toBe(400);
    expect((await put(1, data.slice(VIDEO_CHUNK_BYTES))).status).toBe(200);
    const done = await admin(`/signage/videos/${video.id}/complete`, { method: 'POST' });
    expect((await done.json()).video).toMatchObject({ complete: true, type: 'video/mp4' });

    const chunk = await screen(`/api/screen/video/${video.id}/1`);
    expect(chunk.status).toBe(200);
    expect((await chunk.arrayBuffer()).byteLength).toBe(5000);

    const s = await (await admin('/signage/show')).json();
    const config = { ...s.config, sol: { ...s.config.sol, mode: 'upload', videoId: video.id } };
    expect((await admin('/signage/show/config', { method: 'PUT', body: JSON.stringify({ config, baseRevision: s.revision }) })).status).toBe(200);
    // El canal público de las teles solo lleva lo necesario para descargarlo (ni el nombre ni quién lo subió).
    expect((await (await screen('/api/screen/show/live')).json()).video).toEqual({ id: video.id, type: 'video/mp4', bytes, chunks: 2, complete: true });
    expect((await admin(`/signage/videos/${video.id}`, { method: 'DELETE' })).status).toBe(409);
  });

  it('rechaza archivos que no son vídeo', async () => {
    const { video } = await (await admin('/signage/videos', { method: 'POST', body: JSON.stringify({ name: 'x.mp4', bytes: 2000 }) })).json();
    const r = await admin(`/signage/videos/${video.id}/0`, { method: 'PUT', body: new Blob([new Uint8Array(2000)]), headers: { 'Content-Type': 'application/octet-stream' } });
    expect(r.status).toBe(415);
  });
});

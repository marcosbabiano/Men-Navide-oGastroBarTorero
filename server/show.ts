/**
 * Espectáculo de Nochevieja: almacenamiento y API (mismo store «torero-content» de Netlify Blobs;
 * los vídeos subidos, troceados, en «torero-media»).
 *
 * Claves:
 *   signage/show/config           Configuración del espectáculo (con revisión).
 *   signage/show/live/<canal>     Estado en directo («live» = todas las teles, «test» = pantallas de prueba).
 *   signage/show/videos           Índice de vídeos y audios subidos (`kind`: video | audio).
 *   signage/show/audio-stations/<canal>  Latidos de los ordenadores activados como salida de sonido del DJ.
 *   video/<id>/<n>  (media)       Trozos de 3 MB de cada vídeo o audio.
 *
 * Televisiones (sin sesión; respuestas cacheadas en la CDN y purgadas al instante con cada orden):
 *   GET /api/screen/show/<canal>         Configuración + estado + imágenes necesarias.
 *   GET /api/screen/time                 Hora del servidor (sin caché) para sincronizar el reloj.
 *   GET /api/screen/video/<id>/<n>       Trozo n de un vídeo o audio subido (inmutable).
 *
 * Panel (rol «admin» + CSRF, dentro de /api/admin):
 *   GET    /signage/show                 Configuración, estado de los dos canales, vídeos/audios y ordenadores de sonido.
 *   PUT    /signage/show/config          Guardar { config, baseRevision }.
 *   POST   /signage/show/command         { channel, action, scene?, seconds?, on?, cue?, linkScene? }.
 *   POST   /signage/show/audio-station   Latido del ordenador del DJ { channel, stationId, name, device, ready, playing }.
 *   POST   /signage/videos               Crear { name, bytes, kind? } → { video, chunkBytes }.
 *   PUT    /signage/videos/<id>/<n>      Subir el trozo n (application/octet-stream).
 *   POST   /signage/videos/<id>/complete Comprobar y cerrar la subida.
 *   DELETE /signage/videos/<id>          Borrar (si no está en uso).
 */
import { formatIssues } from '../shared/schema.ts';
import { AUDIO_CUES } from '../shared/show-assets.ts';
import type { MediaAsset } from '../shared/schema.ts';
import { mediaMapForRefs, buildMediaMap } from '../shared/public.ts';
import {
  applyShowCommand,
  audioStationReportSchema,
  AUDIO_MAX_BYTES,
  STATION_FRESH_MS,
  STATION_PRUNE_MS,
  type AudioStation,
  defaultShowConfig,
  MEDIA_KINDS,
  mediaKindOf,
  publicMedia,
  defaultShowLive,
  SHOW_ACTIONS,
  SHOW_CHANNELS,
  SHOW_SCENES,
  showConfigSchema,
  showLiveSchema,
  sniffMediaType,
  VIDEO_CHUNK_BYTES,
  VIDEO_MAX_BYTES,
  type ShowChannel,
  type ShowCommand,
  type ShowConfig,
  type ShowLive,
  type ShowPayload,
  type MediaKind,
  type PublicMedia,
  type ShowVideo,
} from '../shared/show.ts';
import { ApiError, json, noStore, readJson } from './http.ts';
import type { KV } from './repo.ts';
import type { BinaryKV } from './media.ts';

export const showTag = (ch: ShowChannel) => `torero-show-${ch}`;
export const SHOW_CONFIG_TAG = 'torero-show-config';

const STRONG = { type: 'json' as const, consistency: 'strong' as const };
const K = {
  config: 'signage/show/config',
  live: (ch: ShowChannel) => `signage/show/live/${ch}`,
  videos: 'signage/show/videos',
  stations: (ch: ShowChannel) => `signage/show/audio-stations/${ch}`,
  chunk: (id: string, n: number) => `video/${id}/${n}`,
};

export interface ShowConfigDoc {
  config: ShowConfig;
  revision: number;
  updatedAt: string;
  updatedBy: string;
}

function modified(res: { modified: boolean } | void): boolean {
  return res === undefined ? true : res.modified;
}

export function isChannel(v: unknown): v is ShowChannel {
  return typeof v === 'string' && (SHOW_CHANNELS as readonly string[]).includes(v);
}

/** Normaliza el índice (los registros antiguos no tienen `kind`: son vídeos). */
const normalizeMedia = (v: ShowVideo): ShowVideo => ({ ...v, kind: mediaKindOf(v) });
const unsupported = (kind: MediaKind) =>
  new ApiError(415, 'unsupported', kind === 'audio' ? 'Formato no admitido. Usa un audio MP3, WAV, M4A u OGG.' : 'Formato no admitido. Usa un vídeo MP4 (H.264) o WebM.');

export class ShowRepo {
  constructor(
    private kv: KV,
    private bin: BinaryKV | null,
    private now: () => Date = () => new Date(),
  ) {}

  async readConfig(): Promise<ShowConfigDoc> {
    const doc = (await this.kv.get(K.config, STRONG)) as ShowConfigDoc | null;
    if (doc) {
      const parsed = showConfigSchema.safeParse(doc.config);
      if (parsed.success) return { ...doc, config: parsed.data };
      console.warn('[show] Configuración guardada no válida; se usa la inicial.');
    }
    return { config: defaultShowConfig(), revision: 0, updatedAt: '', updatedBy: '' };
  }

  async saveConfig(value: unknown, baseRevision: number, who: string): Promise<ShowConfigDoc> {
    const parsed = showConfigSchema.safeParse(value);
    if (!parsed.success) throw new ApiError(422, 'validation', 'Hay datos no válidos en el espectáculo.', formatIssues(parsed.error));
    if (parsed.data.sol.videoId) {
      const v = await this.getVideo(parsed.data.sol.videoId);
      if (!v?.complete || mediaKindOf(v) !== 'video') throw new ApiError(422, 'validation', 'El vídeo seleccionado no existe o no terminó de subirse.');
    }
    for (const cue of AUDIO_CUES) {
      const id = parsed.data.audio.cues[cue].mediaId;
      if (!id) continue;
      const a = await this.getVideo(id);
      if (!a?.complete || mediaKindOf(a) !== 'audio') throw new ApiError(422, 'validation', 'La grabación elegida para una pista de audio no existe o no terminó de subirse.');
    }
    const current = await this.kv.getWithMetadata(K.config, STRONG);
    const rev = (current?.data as ShowConfigDoc | null)?.revision ?? 0;
    if (rev !== baseRevision) throw new ApiError(409, 'conflict', 'Otra persona ha cambiado el espectáculo. Recarga para ver la última versión.');
    const doc: ShowConfigDoc = { config: parsed.data, revision: rev + 1, updatedAt: this.now().toISOString(), updatedBy: who };
    const opts = current ? (current.etag ? { onlyIfMatch: current.etag } : undefined) : { onlyIfNew: true };
    if (!modified(await this.kv.setJSON(K.config, doc, opts))) {
      throw new ApiError(409, 'conflict', 'Otra persona ha cambiado el espectáculo. Recarga para ver la última versión.');
    }
    return doc;
  }

  async readLive(ch: ShowChannel): Promise<ShowLive> {
    const raw = await this.kv.get(K.live(ch), STRONG);
    const parsed = showLiveSchema.safeParse(raw);
    return parsed.success ? parsed.data : defaultShowLive();
  }

  /** Orden del panel con escritura condicional (si dos personas pulsan a la vez, gana la última sin perder la secuencia). */
  async command(ch: ShowChannel, cmd: ShowCommand, who: string): Promise<ShowLive> {
    const { config } = await this.readConfig();
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await this.kv.getWithMetadata(K.live(ch), STRONG);
      const parsed = showLiveSchema.safeParse(res?.data);
      const cur = parsed.success ? parsed.data : defaultShowLive();
      let next: ShowLive;
      try {
        next = applyShowCommand(cur, config, cmd, this.now(), who);
      } catch (e) {
        throw new ApiError(400, 'bad_command', (e as Error).message);
      }
      if (next === cur) return cur;
      const opts = res ? (res.etag ? { onlyIfMatch: res.etag } : undefined) : { onlyIfNew: true };
      if (modified(await this.kv.setJSON(K.live(ch), next, opts))) return next;
    }
    throw new ApiError(409, 'conflict', 'No se pudo aplicar la orden. Inténtalo de nuevo.');
  }

  /* ---------- vídeos ---------- */
  async listVideos(): Promise<ShowVideo[]> {
    return (((await this.kv.get(K.videos, STRONG)) as ShowVideo[] | null) ?? []).map(normalizeMedia);
  }

  async getVideo(id: string): Promise<ShowVideo | null> {
    if (!/^v-[a-z0-9]{6,40}$/.test(id)) return null;
    return (await this.listVideos()).find((v) => v.id === id) ?? null;
  }

  private async writeVideos(mutate: (list: ShowVideo[]) => ShowVideo[]): Promise<ShowVideo[]> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await this.kv.getWithMetadata(K.videos, STRONG);
      const list = ((res?.data as ShowVideo[] | null) ?? []).slice();
      const next = mutate(list);
      const opts = res ? (res.etag ? { onlyIfMatch: res.etag } : undefined) : { onlyIfNew: true };
      if (modified(await this.kv.setJSON(K.videos, next, opts))) return next;
    }
    throw new ApiError(409, 'conflict', 'No se pudo actualizar la lista de vídeos.');
  }

  private requireBin(): BinaryKV {
    if (!this.bin) throw new ApiError(503, 'unavailable', 'Almacenamiento de vídeo no disponible.');
    return this.bin;
  }

  async createVideo(nameRaw: unknown, bytesRaw: unknown, who: string, kindRaw: unknown = 'video'): Promise<ShowVideo> {
    const name = typeof nameRaw === 'string' ? [...nameRaw].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127).join('').trim().slice(0, 120) : '';
    const bytes = Number(bytesRaw);
    if (!MEDIA_KINDS.includes(kindRaw as never)) throw new ApiError(400, 'bad_request', 'Tipo de archivo no válido.');
    const kind = kindRaw as MediaKind;
    const what = kind === 'audio' ? 'audio' : 'vídeo';
    if (!name) throw new ApiError(400, 'bad_request', `Falta el nombre del ${what}.`);
    if (!Number.isInteger(bytes) || bytes < 1000) throw new ApiError(400, 'bad_request', `Tamaño de ${what} no válido.`);
    if (kind === 'audio' && bytes > AUDIO_MAX_BYTES) throw new ApiError(413, 'payload_too_large', `El audio supera ${Math.round(AUDIO_MAX_BYTES / 1e6)} MB. Expórtalo en MP3 (320 kbps) e inténtalo de nuevo.`);
    if (bytes > VIDEO_MAX_BYTES) throw new ApiError(413, 'payload_too_large', `El vídeo supera ${Math.round(VIDEO_MAX_BYTES / 1e6)} MB. Comprímelo (1080p, H.264) e inténtalo de nuevo.`);
    const rnd = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14);
    const video: ShowVideo = {
      id: `v-${rnd}`,
      kind,
      name,
      type: kind === 'audio' ? 'audio/mpeg' : 'video/mp4',
      bytes,
      chunks: Math.ceil(bytes / VIDEO_CHUNK_BYTES),
      complete: false,
      uploadedAt: this.now().toISOString(),
      uploadedBy: who,
    };
    const list = await this.listVideos();
    if (list.length >= 30) throw new ApiError(409, 'too_many', 'Ya hay 30 archivos subidos. Borra alguno antes de subir otro.');
    await this.writeVideos((l) => [...l, video]);
    return video;
  }

  async putChunk(id: string, n: number, body: ArrayBuffer): Promise<void> {
    const v = await this.getVideo(id);
    if (!v) throw new ApiError(404, 'not_found', 'Ese archivo no existe.');
    if (v.complete) throw new ApiError(409, 'complete', 'Ese archivo ya está completo.');
    if (!Number.isInteger(n) || n < 0 || n >= v.chunks) throw new ApiError(400, 'bad_chunk', 'Trozo no válido.');
    const expected = n === v.chunks - 1 ? v.bytes - n * VIDEO_CHUNK_BYTES : VIDEO_CHUNK_BYTES;
    if (body.byteLength !== expected) throw new ApiError(400, 'bad_chunk', 'El trozo no tiene el tamaño esperado. Vuelve a intentarlo.');
    if (n === 0 && !sniffMediaType(new Uint8Array(body.slice(0, 16)), mediaKindOf(v))) throw unsupported(mediaKindOf(v));
    await this.requireBin().set(K.chunk(id, n), body);
  }

  async completeVideo(id: string): Promise<ShowVideo> {
    const v = await this.getVideo(id);
    if (!v) throw new ApiError(404, 'not_found', 'Ese archivo no existe.');
    const bin = this.requireBin();
    const first = await bin.get(K.chunk(id, 0), { type: 'arrayBuffer' });
    const type = first ? sniffMediaType(new Uint8Array(first.slice(0, 16)), mediaKindOf(v)) : null;
    if (!type) throw unsupported(mediaKindOf(v));
    for (let n = 1; n < v.chunks; n++) {
      const c = await bin.get(K.chunk(id, n), { type: 'arrayBuffer' });
      if (!c) throw new ApiError(409, 'incomplete', `Falta el trozo ${n + 1} de ${v.chunks}. Vuelve a subir el archivo.`);
    }
    const done: ShowVideo = { ...v, type, complete: true };
    await this.writeVideos((l) => l.map((x) => (x.id === id ? done : x)));
    return done;
  }

  async deleteVideo(id: string): Promise<void> {
    const v = await this.getVideo(id);
    if (!v) throw new ApiError(404, 'not_found', 'Ese archivo no existe.');
    const { config } = await this.readConfig();
    if (config.sol.videoId === id) throw new ApiError(409, 'in_use', 'Ese vídeo está seleccionado para la Puerta del Sol. Elige otra fuente antes de borrarlo.');
    if (AUDIO_CUES.some((c) => config.audio.cues[c].mediaId === id)) {
      throw new ApiError(409, 'in_use', 'Esa grabación sustituye a una pista del DJ. Vuelve a la pista incluida (y guarda) antes de borrarla.');
    }
    await this.writeVideos((l) => l.filter((x) => x.id !== id));
    const bin = this.requireBin();
    for (let n = 0; n < v.chunks; n++) await bin.delete(K.chunk(id, n));
  }

  /** Grabaciones propias completas que usan las pistas del DJ (para descargarlas en su ordenador). */
  async audioMediaFor(config: ShowConfig): Promise<Record<string, PublicMedia>> {
    const ids = new Set(AUDIO_CUES.map((c) => config.audio.cues[c].mediaId).filter((x): x is string => !!x));
    if (!ids.size) return {};
    const list = await this.listVideos();
    // Solo lo necesario para descargarlas (sin nombre del archivo ni quién lo subió: el canal es público).
    return Object.fromEntries(list.filter((v) => ids.has(v.id) && v.complete && mediaKindOf(v) === 'audio').map((v) => [v.id, publicMedia(v)]));
  }

  /* ---------- ordenadores de sonido ---------- */
  async stationBeat(report: unknown, who: string): Promise<AudioStation> {
    const parsed = audioStationReportSchema.safeParse(report);
    if (!parsed.success) throw new ApiError(422, 'validation', 'Estado del ordenador de sonido no válido.', formatIssues(parsed.error));
    const { channel, ...rest } = parsed.data;
    const nowMs = this.now().getTime();
    const station: AudioStation = { ...rest, lastSeen: new Date(nowMs).toISOString(), who: who.slice(0, 200) };
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await this.kv.getWithMetadata(K.stations(channel), STRONG);
      const cur = (res?.data as Record<string, AudioStation> | null) ?? {};
      const next: Record<string, AudioStation> = {};
      for (const [id, s] of Object.entries(cur)) if (nowMs - Date.parse(s.lastSeen) <= STATION_PRUNE_MS) next[id] = s;
      next[station.stationId] = station;
      const opts = res ? (res.etag ? { onlyIfMatch: res.etag } : undefined) : { onlyIfNew: true };
      if (modified(await this.kv.setJSON(K.stations(channel), next, opts))) return station;
    }
    throw new ApiError(409, 'conflict', 'No se pudo registrar el ordenador de sonido. Se reintentará.');
  }

  async listStations(ch: ShowChannel): Promise<AudioStation[]> {
    const nowMs = this.now().getTime();
    const map = ((await this.kv.get(K.stations(ch), STRONG)) as Record<string, AudioStation> | null) ?? {};
    return Object.values(map)
      .filter((s) => nowMs - Date.parse(s.lastSeen) <= STATION_FRESH_MS)
      .sort((a, b) => a.stationId.localeCompare(b.stationId));
  }

  async serveChunk(id: string, n: number): Promise<Response> {
    const v = await this.getVideo(id);
    if (!v || !v.complete || !Number.isInteger(n) || n < 0 || n >= v.chunks) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=30' } });
    const data = await this.requireBin().get(K.chunk(id, n), { type: 'arrayBuffer' });
    if (!data) return new Response('Not found', { status: 404 });
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  }
}

/* ---------------- manejadores ---------------- */
export interface ShowDeps {
  content: KV;
  media: BinaryKV | null;
  purge: (tags: string[]) => Promise<void>;
  now?: () => Date;
  readSignageRevision: () => Promise<number>;
  readPublished: () => Promise<{ content: import('../shared/schema.ts').SiteContent } | null>;
  readUploads: () => Promise<MediaAsset[]>;
}

async function tryPurge(deps: ShowDeps, tags: string[]): Promise<boolean> {
  try {
    await deps.purge(tags);
    return true;
  } catch (e) {
    console.warn('[show] No se pudo purgar la caché', e);
    return false;
  }
}

/** Rutas públicas de las televisiones. Devuelve null si la ruta no es del espectáculo. */
export async function handleShowScreen(req: Request, path: string, deps: ShowDeps): Promise<Response | null> {
  const now = deps.now ?? (() => new Date());
  const method = req.method.toUpperCase();

  if (path === '/api/screen/time') {
    if (method !== 'GET') throw new ApiError(405, 'method_not_allowed', 'Usa GET.');
    return json(200, { now: now().getTime() }, noStore());
  }

  const sm = /^\/api\/screen\/show\/(live|test)$/.exec(path);
  if (sm) {
    if (method !== 'GET') throw new ApiError(405, 'method_not_allowed', 'Usa GET.');
    const ch = sm[1] as ShowChannel;
    const repo = new ShowRepo(deps.content, deps.media, now);
    const [doc, live, signageRevision, pub, uploads] = await Promise.all([
      repo.readConfig(),
      repo.readLive(ch),
      deps.readSignageRevision(),
      deps.readPublished(),
      deps.readUploads(),
    ]);
    const refs = [doc.config.cow.photo].filter((r): r is NonNullable<typeof r> => !!r);
    const media = { ...(pub ? buildMediaMap(pub.content, uploads) : {}), ...mediaMapForRefs(refs, uploads) };
    const video = doc.config.sol.videoId ? await repo.getVideo(doc.config.sol.videoId) : null;
    const audioMedia = await repo.audioMediaFor(doc.config);
    const body: ShowPayload = { channel: ch, config: doc.config, configRevision: doc.revision, live, signageRevision, media, video: video?.complete ? publicMedia(video) : null, audioMedia };
    return json(200, body, {
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=600, stale-while-revalidate=5',
      'Netlify-Cache-Tag': [showTag(ch), SHOW_CONFIG_TAG, 'torero-signage', 'torero-content'].join(','),
    });
  }

  const vm = /^\/api\/screen\/video\/(v-[a-z0-9]{6,40})\/(\d{1,4})$/.exec(path);
  if (vm) {
    if (method !== 'GET') throw new ApiError(405, 'method_not_allowed', 'Usa GET.');
    return new ShowRepo(deps.content, deps.media, now).serveChunk(vm[1], Number(vm[2]));
  }
  return null;
}

/** Rutas del panel (la autenticación y CSRF ya se han comprobado). */
export async function handleShowAdmin(req: Request, path: string, who: string, deps: ShowDeps): Promise<Response | null> {
  if (!path.startsWith('/signage/show') && !path.startsWith('/signage/videos')) return null;
  const now = deps.now ?? (() => new Date());
  const repo = new ShowRepo(deps.content, deps.media, now);
  const method = req.method.toUpperCase();

  if (path === '/signage/show') {
    if (method !== 'GET') throw new ApiError(405, 'method_not_allowed', 'Usa GET.');
    const [doc, live, test, videos, stLive, stTest] = await Promise.all([
      repo.readConfig(),
      repo.readLive('live'),
      repo.readLive('test'),
      repo.listVideos(),
      repo.listStations('live'),
      repo.listStations('test'),
    ]);
    return json(200, { ...doc, live, test, videos, audioStations: { live: stLive, test: stTest }, serverTime: now().getTime() }, noStore());
  }

  if (path === '/signage/show/audio-station') {
    if (method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Usa POST.');
    const body = await readJson(req, 4_000);
    const station = await repo.stationBeat(body, who);
    return json(200, { ok: true, station, serverTime: now().getTime() }, noStore());
  }

  if (path === '/signage/show/config') {
    if (method !== 'PUT') throw new ApiError(405, 'method_not_allowed', 'Usa PUT.');
    const body = await readJson<{ config?: unknown; baseRevision?: unknown }>(req, 200_000);
    if (typeof body.baseRevision !== 'number') throw new ApiError(400, 'bad_request', 'Falta la revisión base.');
    const doc = await repo.saveConfig(body.config, body.baseRevision, who);
    const cachePurged = await tryPurge(deps, [SHOW_CONFIG_TAG]);
    return json(200, { revision: doc.revision, updatedAt: doc.updatedAt, updatedBy: doc.updatedBy, cachePurged }, noStore());
  }

  if (path === '/signage/show/command') {
    if (method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Usa POST.');
    const body = await readJson<{ channel?: unknown; action?: unknown; scene?: unknown; seconds?: unknown; on?: unknown; cue?: unknown; linkScene?: unknown }>(req, 2_000);
    if (!isChannel(body.channel)) throw new ApiError(400, 'bad_channel', 'Canal no válido.');
    if (!SHOW_ACTIONS.includes(body.action as never)) throw new ApiError(400, 'bad_command', 'Acción no reconocida.');
    if (body.scene !== undefined && !SHOW_SCENES.includes(body.scene as never)) throw new ApiError(400, 'bad_command', 'Escena no válida.');
    if (body.cue !== undefined && !AUDIO_CUES.includes(body.cue as never)) throw new ApiError(400, 'bad_command', 'Pista de audio no válida.');
    const live = await repo.command(
      body.channel,
      {
        action: body.action as ShowCommand['action'],
        scene: body.scene as ShowCommand['scene'],
        seconds: typeof body.seconds === 'number' ? body.seconds : undefined,
        on: body.on === true,
        cue: body.cue as ShowCommand['cue'],
        linkScene: typeof body.linkScene === 'boolean' ? body.linkScene : undefined,
      },
      who,
    );
    const cachePurged = await tryPurge(deps, [showTag(body.channel)]);
    return json(200, { live, cachePurged, serverTime: now().getTime() }, noStore());
  }

  if (path === '/signage/videos') {
    if (method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Usa POST.');
    const body = await readJson<{ name?: unknown; bytes?: unknown; kind?: unknown }>(req, 2_000);
    const video = await repo.createVideo(body.name, body.bytes, who, body.kind ?? 'video');
    return json(201, { video, chunkBytes: VIDEO_CHUNK_BYTES }, noStore());
  }

  const cm = /^\/signage\/videos\/(v-[a-z0-9]{6,40})\/(\d{1,4})$/.exec(path);
  if (cm) {
    if (method !== 'PUT') throw new ApiError(405, 'method_not_allowed', 'Usa PUT.');
    const len = Number(req.headers.get('content-length') ?? '0');
    if (len > VIDEO_CHUNK_BYTES + 1024) throw new ApiError(413, 'payload_too_large', 'Trozo demasiado grande.');
    const buf = await req.arrayBuffer();
    if (buf.byteLength > VIDEO_CHUNK_BYTES) throw new ApiError(413, 'payload_too_large', 'Trozo demasiado grande.');
    await repo.putChunk(cm[1], Number(cm[2]), buf);
    return json(200, { ok: true }, noStore());
  }

  const fm = /^\/signage\/videos\/(v-[a-z0-9]{6,40})\/complete$/.exec(path);
  if (fm) {
    if (method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Usa POST.');
    const video = await repo.completeVideo(fm[1]);
    await tryPurge(deps, [SHOW_CONFIG_TAG]);
    return json(200, { video }, noStore());
  }

  const dm = /^\/signage\/videos\/(v-[a-z0-9]{6,40})$/.exec(path);
  if (dm) {
    if (method !== 'DELETE') throw new ApiError(405, 'method_not_allowed', 'Usa DELETE.');
    await repo.deleteVideo(dm[1]);
    return json(200, { deleted: dm[1] }, noStore());
  }
  throw new ApiError(404, 'not_found', 'Recurso no encontrado.');
}

/**
 * Salida de sonido del DJ: este ordenador reproduce las pistas del espectáculo por su salida de audio
 * (minijack, interfaz USB…) conectada con un cable a una entrada de LÍNEA de la mesa del DJ.
 *
 * - Sin React: vive mientras la pestaña del panel esté abierta, aunque se cambie de sección.
 * - Consulta el canal del espectáculo cada segundo (igual que las teles) y cada 250 ms decide con el
 *   planificador (shared/audio-plan.ts) qué debe sonar. Las pistas se programan con el reloj de audio
 *   en el instante exacto (hora del servidor), así suenan a la vez que el vídeo de las teles.
 * - Cadena: pista → ganancia de la pista → ajuste general → limitador de seguridad (−1 dBFS) →
 *   medidor estéreo → salida elegida. El panel NUNCA controla la mesa: el DJ conserva sus faders,
 *   su música, sus micrófonos y el volumen general.
 */
import { AUDIO_CUES, BUILTIN_AUDIO, type AudioCue } from '../../../shared/show-assets.ts';
import { planAudio, type PlannedCue } from '../../../shared/audio-plan.ts';
import { resolveShow, type PublicMedia, type ShowChannel, type ShowPayload } from '../../../shared/show.ts';
import { measureClock } from '../../screen/show/sync.ts';
import { adminApi } from '../api.ts';

export const LS_ACTIVE = 'torero-audio-station';
const LS_ID = 'torero-audio-station-id';
const LS_DEVICE = 'torero-audio-device';
const LS_TRIM = 'torero-audio-trim';

export type SinkMode = 'context' | 'element' | 'default';
export type TestKind = 'left' | 'right' | 'both' | 'voice';
export interface OutputDevice {
  deviceId: string;
  label: string;
}
export interface VoiceView {
  key: string;
  cue: AudioCue;
  source: PlannedCue['source'];
  startAtMs: number;
  endAtMs: number;
  durationMs: number;
}

export interface StationSnapshot {
  /** Este ordenador está activado como salida de sonido. */
  active: boolean;
  /** Se activó antes de recargar la página: hace falta un clic para volver a activar el sonido. */
  needsResume: boolean;
  /** Todas las pistas están descargadas y listas. */
  ready: boolean;
  loaded: number;
  total: number;
  loadError: string | null;
  channel: ShowChannel;
  sinkMode: SinkMode;
  deviceId: string;
  deviceLabel: string;
  deviceError: string | null;
  devices: OutputDevice[];
  labelsVisible: boolean;
  trimDb: number;
  clockAccuracyMs: number | null;
  /** Última respuesta del canal del espectáculo (ms locales). */
  lastPollAt: number;
  online: boolean;
  contextState: AudioContextState | null;
  /** Lo que está sonando (la pista que empezó más tarde). */
  playing: VoiceView | null;
  /** Próxima pista programada. */
  upcoming: VoiceView | null;
  test: TestKind | null;
  /** Duración real (ms) de cada pista cargada. */
  durations: Partial<Record<AudioCue, number>>;
}

interface Voice {
  key: string;
  cue: AudioCue;
  source: PlannedCue['source'];
  src: AudioBufferSourceNode;
  gain: GainNode;
  base: number;
  /** Inicio en el reloj de audio (s). */
  when: number;
  /** Instante del reloj de audio (s) que corresponde al principio del archivo (aunque haya entrado tarde). */
  zeroCtx: number;
  /** Latencia de salida usada al programarla: se mantiene fija para no recolocar por cambios del informe. */
  latency: number;
  startAtMs: number;
  endAtMs: number;
  durationMs: number;
}

interface Loaded {
  key: string;
  buffer: AudioBuffer;
}

const dbToGain = (db: number) => Math.pow(10, db / 20);
const FADE_S = 0.3;
/** Fundido corto al recolocar una pista desincronizada. */
const REALIGN_FADE_S = 0.06;
/** Desfase máximo tolerado entre lo que suena y lo que debería sonar antes de recolocar la pista. */
const DRIFT_MAX_S = 0.2;
/** Las pistas se programan en el reloj de audio con esta antelación como máximo. */
const SCHEDULE_AHEAD_MS = 8000;
const POLL_MS = 1000;
const HEARTBEAT_MS = 10_000;

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* sin almacenamiento local */
  }
}

function stationId(): string {
  let id = lsGet(LS_ID);
  if (!id || !/^[a-z0-9-]{8,40}$/.test(id)) {
    id = `dj-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    lsSet(LS_ID, id);
  }
  return id;
}

function computerName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'ordenador';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'navegador';
  return `${br} · ${os}`;
}

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };
type SinkElement = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

class AudioStation {
  private listeners = new Set<() => void>();
  private snap: StationSnapshot;
  private ctx: SinkContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analysers: [AnalyserNode, AnalyserNode] | null = null;
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  private elementDest: MediaStreamAudioDestinationNode | null = null;
  private sinkEl: SinkElement | null = null;
  private buffers = new Map<AudioCue, Loaded>();
  private loading = new Map<AudioCue, string>();
  private voices = new Map<string, Voice>();
  private played = new Set<string>();
  private testNodes: AudioScheduledSourceNode[] = [];
  private payload: ShowPayload | null = null;
  private offset = 0;
  private worker: Worker | null = null;
  private fallbackTimer = 0;
  private lastPoll = 0;
  private lastBeat = 0;
  private lastClock = 0;
  private polling = false;
  /** No se programa nada hasta la primera medida del reloj del servidor (si no, sonaría con la hora del PC). */
  private clockReady = false;
  private stationId = '';

  constructor() {
    this.snap = {
      active: false,
      needsResume: typeof window !== 'undefined' && lsGet(LS_ACTIVE) !== null,
      ready: false,
      loaded: 0,
      total: AUDIO_CUES.length,
      loadError: null,
      channel: (lsGet(LS_ACTIVE) as ShowChannel | null) === 'test' ? 'test' : 'live',
      sinkMode: 'default',
      deviceId: lsGet(LS_DEVICE) ?? '',
      deviceLabel: '',
      deviceError: null,
      devices: [],
      labelsVisible: false,
      trimDb: Math.min(0, Math.max(-20, Number(lsGet(LS_TRIM) ?? '0') || 0)),
      clockAccuracyMs: null,
      lastPollAt: 0,
      online: true,
      contextState: null,
      playing: null,
      upcoming: null,
      test: null,
      durations: {},
    };
  }

  /* ---------- suscripción (useSyncExternalStore) ---------- */
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;
  private set(patch: Partial<StationSnapshot>) {
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      if (JSON.stringify((this.snap as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v)) changed = true;
    }
    if (!changed) return;
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  /** Hora del servidor (ms). */
  serverNow = () => Date.now() + this.offset;

  /** Canal que sigue (el destino elegido en el panel: EN DIRECTO / MODO PRUEBA). */
  setChannel(ch: ShowChannel) {
    if (ch === this.snap.channel) return;
    this.set({ channel: ch });
    if (this.snap.active) {
      lsSet(LS_ACTIVE, ch);
      for (const key of [...this.voices.keys()]) this.stopVoice(key, false);
      // Cada canal tiene su propia numeración: lo reproducido en el otro no cuenta aquí.
      this.played.clear();
      this.payload = null;
      this.lastPoll = 0;
      void this.poll();
      void this.beat();
    }
  }

  /* ---------- activación (requiere un clic: los navegadores no dejan sonar sin interacción) ---------- */
  async activate(channel: ShowChannel): Promise<void> {
    const changed = channel !== this.snap.channel;
    if (changed) {
      for (const key of [...this.voices.keys()]) this.stopVoice(key, false);
      this.payload = null;
    }
    // Al (re)activar se empieza de cero: lo que esté en curso entra en su punto exacto.
    this.played.clear();
    this.set({ channel });
    if (this.ctx) {
      await this.ctx.resume().catch(() => undefined);
      lsSet(LS_ACTIVE, channel);
      this.set({ contextState: this.ctx.state, active: true, needsResume: false });
      if (changed) {
        this.lastPoll = 0;
        void this.poll();
      }
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) {
      this.set({ loadError: 'Este navegador no permite reproducir sonido programado. Usa Google Chrome actualizado.' });
      return;
    }
    const ctx = new AC({ latencyHint: 'playback' }) as SinkContext;
    this.ctx = ctx;
    this.stationId = stationId();
    // Cadena: ajuste general → limitador de seguridad → medidor y salida.
    this.master = ctx.createGain();
    this.master.gain.value = dbToGain(this.snap.trimDb);
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -1;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.002;
    lim.release.value = 0.1;
    this.limiter = lim;
    this.master.connect(lim);
    const split = ctx.createChannelSplitter(2);
    lim.connect(split);
    const aL = ctx.createAnalyser();
    const aR = ctx.createAnalyser();
    aL.fftSize = aR.fftSize = 2048;
    split.connect(aL, 0);
    split.connect(aR, 1);
    this.analysers = [aL, aR];
    this.meterBuf = new Float32Array(new ArrayBuffer(2048 * 4));
    lim.connect(ctx.destination);
    ctx.onstatechange = () => this.set({ contextState: ctx.state });
    await ctx.resume().catch(() => undefined);
    lsSet(LS_ACTIVE, channel);
    this.set({ active: true, needsResume: false, contextState: ctx.state });

    navigator.mediaDevices?.addEventListener?.('devicechange', this.onDeviceChange);
    await this.refreshDevices();
    await this.applySink(this.snap.deviceId);
    this.loadBuiltins();
    this.startTicking();
    this.clockReady = false;
    void this.syncClock();
    void this.poll();
  }

  /** Está sonando algo en este ordenador o va a sonar dentro de `withinMs` (para avisar antes de cambiar de canal). */
  isBusy(withinMs = 60_000): boolean {
    if (!this.snap.active) return false;
    if (this.voices.size || this.snap.playing) return true;
    const next = this.snap.upcoming;
    return !!next && next.startAtMs - this.serverNow() <= withinMs;
  }

  /** Desactiva este ordenador como salida de sonido (corta lo que esté sonando). */
  async deactivate(): Promise<void> {
    lsSet(LS_ACTIVE, null);
    this.stopTicking();
    for (const key of [...this.voices.keys()]) this.stopVoice(key, false);
    this.stopTest();
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.onDeviceChange);
    const ctx = this.ctx;
    this.ctx = null;
    this.master = this.limiter = null;
    this.analysers = null;
    this.elementDest = null;
    if (this.sinkEl) {
      this.sinkEl.pause();
      this.sinkEl.srcObject = null;
      this.sinkEl = null;
    }
    this.buffers.clear();
    this.loading.clear();
    this.voices.clear();
    this.played.clear();
    this.clockReady = false;
    this.payload = null;
    if (ctx) await ctx.close().catch(() => undefined);
    this.set({ active: false, needsResume: false, ready: false, loaded: 0, playing: null, upcoming: null, contextState: null, test: null, durations: {} });
  }

  /** «Ahora no»: olvida la activación anterior sin activar. */
  dismissResume() {
    lsSet(LS_ACTIVE, null);
    this.set({ needsResume: false });
  }

  /* ---------- salida de audio ---------- */
  private onDeviceChange = () => void this.refreshDevices();

  async refreshDevices(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const outs = all.filter((d) => d.kind === 'audiooutput' && d.deviceId);
      const devices = outs.map((d, i) => ({ deviceId: d.deviceId, label: d.label || (d.deviceId === 'default' ? 'Salida predeterminada del sistema' : `Salida de audio ${i + 1}`) }));
      const labelsVisible = outs.some((d) => !!d.label);
      const cur = this.snap.deviceId;
      const found = !cur || devices.some((d) => d.deviceId === cur);
      this.set({
        devices,
        labelsVisible,
        deviceLabel: cur ? (devices.find((d) => d.deviceId === cur)?.label ?? this.snap.deviceLabel) : 'Salida predeterminada del sistema',
        deviceError: found ? (this.snap.deviceError === 'missing' ? null : this.snap.deviceError) : 'missing',
      });
    } catch {
      /* sin acceso a la lista de dispositivos */
    }
  }

  /**
   * Muestra los nombres reales de las salidas: Chrome solo los da si la página tiene permiso de micrófono.
   * Se pide y se cierra al instante: no se graba ni se envía nada.
   */
  async revealLabels(): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      await this.refreshDevices();
      return true;
    } catch {
      return false;
    }
  }

  async setDevice(deviceId: string): Promise<void> {
    lsSet(LS_DEVICE, deviceId || null);
    this.set({ deviceId, deviceError: null });
    await this.applySink(deviceId);
    await this.refreshDevices();
    void this.beat();
  }

  private async applySink(deviceId: string): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.limiter) return;
    const id = deviceId === 'default' ? '' : deviceId;
    try {
      if (typeof ctx.setSinkId === 'function') {
        if ((ctx as SinkContext & { sinkId?: unknown }).sinkId !== id) await ctx.setSinkId(id);
        this.set({ sinkMode: 'context', deviceError: null });
        return;
      }
      const el = document.createElement('audio') as SinkElement;
      if (typeof el.setSinkId === 'function') {
        if (!this.elementDest) {
          // Ruta alternativa: el audio sale por un elemento <audio> oculto con la salida elegida.
          this.elementDest = ctx.createMediaStreamDestination();
          this.limiter.disconnect(ctx.destination);
          this.limiter.connect(this.elementDest);
          this.sinkEl = el;
          el.srcObject = this.elementDest.stream;
          el.autoplay = true;
        }
        await this.sinkEl!.setSinkId!(id);
        await this.sinkEl!.play().catch(() => undefined);
        this.set({ sinkMode: 'element', deviceError: null });
        return;
      }
      this.set({ sinkMode: 'default', deviceError: id ? 'unsupported' : null });
    } catch {
      this.set({ deviceError: id ? 'missing' : 'unsupported' });
    }
  }

  setTrim(db: number) {
    const v = Math.min(0, Math.max(-20, Math.round(db)));
    lsSet(LS_TRIM, String(v));
    this.set({ trimDb: v });
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(dbToGain(v), this.ctx.currentTime, 0.05);
  }

  /** Picos (dBFS) de cada canal en la salida, después del limitador. */
  readPeaks(): [number, number] {
    if (!this.analysers || !this.meterBuf) return [-Infinity, -Infinity];
    return this.analysers.map((a) => {
      a.getFloatTimeDomainData(this.meterBuf!);
      let peak = 0;
      for (let i = 0; i < this.meterBuf!.length; i++) peak = Math.max(peak, Math.abs(this.meterBuf![i]));
      return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
    }) as [number, number];
  }

  /* ---------- carga de pistas ---------- */
  private desiredKey(cue: AudioCue): { key: string; media: PublicMedia | null } {
    const id = this.payload?.config.audio.cues[cue].mediaId ?? null;
    const media = id ? (this.payload?.audioMedia?.[id] ?? null) : null;
    return media ? { key: `media:${media.id}`, media } : { key: BUILTIN_AUDIO[cue].src, media: null };
  }

  private loadBuiltins() {
    for (const cue of AUDIO_CUES) void this.ensureBuffer(cue);
  }

  private async fetchBytes(key: string, media: PublicMedia | null): Promise<ArrayBuffer> {
    const get = async (url: string) => {
      for (let attempt = 0; ; attempt++) {
        try {
          const res = await fetch(url, { cache: url === BUILTIN_AUDIO.mascot.src ? 'no-cache' : 'force-cache' });
          if (!res.ok) throw new Error(String(res.status));
          return await res.arrayBuffer();
        } catch (e) {
          if (attempt >= 3) throw e;
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
    };
    if (!media) return get(key);
    const parts: ArrayBuffer[] = [];
    for (let n = 0; n < media.chunks; n++) parts.push(await get(`/api/screen/video/${media.id}/${n}`));
    return new Blob(parts).arrayBuffer();
  }

  /** Archivos descargados que el navegador no sabe decodificar (no se reintentan). */
  private undecodable = new Set<string>();

  private async ensureBuffer(cue: AudioCue): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    const { key, media } = this.desiredKey(cue);
    if (this.buffers.get(cue)?.key === key || this.loading.get(cue) === key) return;
    this.loading.set(cue, key);
    try {
      if (this.undecodable.has(key)) throw new Error('formato');
      const bytes = await this.fetchBytes(key, media);
      let buffer: AudioBuffer;
      try {
        buffer = await ctx.decodeAudioData(bytes);
      } catch (e) {
        // Se descargó bien pero no es audio válido: no se vuelve a intentar con este archivo.
        this.undecodable.add(key);
        throw e;
      }
      if (this.ctx !== ctx || this.loading.get(cue) !== key) return;
      this.buffers.set(cue, { key, buffer });
      this.set({ loadError: this.snap.loadError && this.buffers.size === AUDIO_CUES.length ? null : this.snap.loadError });
    } catch {
      if (this.ctx !== ctx) return;
      const what = media ? `la grabación propia de «${BUILTIN_AUDIO[cue].label}» (se usa la pista incluida)` : `«${BUILTIN_AUDIO[cue].label}»`;
      this.set({
        loadError: this.undecodable.has(key)
          ? `No se puede reproducir ${what}: el archivo no tiene un formato de audio válido. Sube otro (MP3 o WAV).`
          : `No se pudo cargar ${what}. Comprueba la conexión; se reintentará.`,
      });
      if (media && this.buffers.get(cue)?.key !== BUILTIN_AUDIO[cue].src) {
        // Respaldo: la pista incluida.
        try {
          const buffer = await ctx.decodeAudioData(await this.fetchBytes(BUILTIN_AUDIO[cue].src, null));
          if (this.ctx === ctx) this.buffers.set(cue, { key: BUILTIN_AUDIO[cue].src, buffer });
        } catch {
          /* se reintenta en la próxima consulta */
        }
      }
    } finally {
      if (this.loading.get(cue) === key) this.loading.delete(cue);
      this.updateLoaded();
    }
  }

  private updateLoaded() {
    const durations: Partial<Record<AudioCue, number>> = {};
    for (const [cue, l] of this.buffers) durations[cue] = Math.round(l.buffer.duration * 1000);
    const ready = AUDIO_CUES.every((c) => this.buffers.has(c));
    this.set({ loaded: this.buffers.size, ready, durations });
  }

  /* ---------- bucle ---------- */
  private startTicking() {
    this.stopTicking();
    try {
      this.worker = new Worker(new URL('./tick.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = () => this.tick();
      this.worker.postMessage({ cmd: 'start', ms: 250 });
    } catch {
      this.worker = null;
      this.fallbackTimer = window.setInterval(() => this.tick(), 250);
    }
  }

  private stopTicking() {
    if (this.worker) {
      this.worker.postMessage({ cmd: 'stop' });
      this.worker.terminate();
      this.worker = null;
    }
    clearInterval(this.fallbackTimer);
  }

  private tick() {
    if (!this.ctx) return;
    // Si el sistema suspende el audio (cambio de dispositivo…), se intenta reanudar sin esperar a un clic.
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    const t = Date.now();
    if (t - this.lastPoll >= POLL_MS) void this.poll();
    if (t - this.lastBeat >= HEARTBEAT_MS) void this.beat();
    if (t - this.lastClock >= 5 * 60_000) void this.syncClock();
    this.reconcile();
  }

  private async syncClock() {
    this.lastClock = Date.now();
    const ctx = this.ctx;
    const r = await measureClock();
    if (this.ctx !== ctx) return;
    if (r) {
      this.offset = r.offset;
      this.set({ clockAccuracyMs: Math.round(r.accuracy) });
    }
    // Aunque falle (sin conexión), se sigue con el reloj del PC en lugar de no sonar nunca.
    if (!this.clockReady) {
      this.clockReady = true;
      this.reconcile();
    }
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    this.lastPoll = Date.now();
    const ch = this.snap.channel;
    const ctrl = new AbortController();
    const abort = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(`/api/screen/show/${ch}`, { cache: 'no-store', signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as ShowPayload;
      if (ch !== this.snap.channel || !this.ctx) return;
      this.payload = body;
      this.set({ lastPollAt: Date.now(), online: true });
      for (const cue of AUDIO_CUES) void this.ensureBuffer(cue);
      this.reconcile();
    } catch {
      // Sin conexión: se sigue con la última información (las campanadas automáticas suenan igual).
      if (Date.now() - this.snap.lastPollAt > 5000) this.set({ online: false });
    } finally {
      clearTimeout(abort);
      this.polling = false;
    }
  }

  private async beat() {
    if (!this.ctx) return;
    this.lastBeat = Date.now();
    const playing = this.snap.playing;
    try {
      await adminApi.audioStation({
        channel: this.snap.channel,
        stationId: this.stationId,
        name: computerName(),
        device: (this.snap.deviceId ? this.snap.deviceLabel : 'Salida predeterminada del sistema').slice(0, 160),
        ready: this.snap.ready,
        playing: playing ? { cue: playing.cue, seq: playing.source === 'manual' ? (this.payload?.live.audio.seq ?? 0) : 0 } : null,
      });
    } catch {
      /* se reintenta en el siguiente latido */
    }
  }

  /** Compara lo que debe sonar con lo que suena y programa / funde lo necesario. */
  private reconcile() {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (!this.payload || !this.clockReady) return this.publishVoices([]);
    const now = this.serverNow();
    const { config, live } = this.payload;
    const resolved = resolveShow(config, live, now);
    // Las que ya suenan conservan su hora de inicio (no saltan dentro del archivo si cambia la escena).
    const started = new Map([...this.voices.values()].filter((v) => ctx.currentTime >= v.when).map((v) => [v.key, v.startAtMs] as const));
    const plan = planAudio(config, live, resolved, now, this.played, this.snap.durations, started);
    const planned = new Map(plan.map((p) => [p.key, p]));
    for (const key of [...this.voices.keys()]) if (!planned.has(key)) this.stopVoice(key, true);
    for (const p of plan) {
      const v = this.voices.get(p.key);
      if (v) {
        const notYet = ctx.currentTime < v.when;
        if (notYet && Math.abs(v.startAtMs - p.startAtMs) > 20) {
          // Aún no ha empezado y ha cambiado su hora: se vuelve a programar.
          this.stopVoice(p.key, false, false);
          this.startVoice(p, now);
        } else if (this.drifted(v, now)) {
          // Desincronizada (reloj corregido, audio reanudado tras una pausa del sistema…): se recoloca.
          this.stopVoice(p.key, true, false, REALIGN_FADE_S);
          this.startVoice(p, now);
        } else if (Math.abs(v.endAtMs - p.endAtMs) > 20) this.scheduleEnd(v, p.endAtMs, now);
        continue;
      }
      if (p.startAtMs - now > SCHEDULE_AHEAD_MS) continue;
      this.startVoice(p, now);
    }
    this.publishVoices(plan);
  }

  /** La pista suena más de DRIFT_MAX_S adelantada o atrasada respecto a la hora del servidor. */
  private drifted(v: Voice, now: number): boolean {
    const ctx = this.ctx!;
    if (ctx.state !== 'running') return false;
    const expectedZero = ctx.currentTime + (v.startAtMs - now) / 1000 - v.latency;
    if (Math.abs(v.zeroCtx - expectedZero) <= DRIFT_MAX_S) return false;
    // Cerca del final no merece la pena recolocarla.
    const remaining = Math.min(v.endAtMs, v.startAtMs + v.durationMs) - now;
    return remaining > 600;
  }

  private latency(): number {
    const ctx = this.ctx!;
    return (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
  }

  private startVoice(p: PlannedCue, now: number) {
    const ctx = this.ctx!;
    const loaded = this.buffers.get(p.cue);
    if (!loaded) return;
    const buffer = loaded.buffer;
    const latency = this.latency();
    const delay = (p.startAtMs - now) / 1000 - latency;
    const zeroCtx = ctx.currentTime + delay;
    const when = ctx.currentTime + Math.max(0, delay);
    const offset = delay < 0 ? -delay : 0;
    if (offset >= buffer.duration - 0.5) {
      this.played.add(p.key);
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    const base = dbToGain(this.payload?.config.audio.cues[p.cue].gainDb ?? 0);
    if (offset > 0) {
      // Entrada tardía: fundido corto para que no haya chasquido.
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(base, when + 0.05);
    } else gain.gain.setValueAtTime(base, when);
    src.connect(gain);
    gain.connect(this.master!);
    src.start(when, offset);
    const voice: Voice = { key: p.key, cue: p.cue, source: p.source, src, gain, base, when, zeroCtx, latency, startAtMs: p.startAtMs, endAtMs: p.startAtMs + p.durationMs, durationMs: p.durationMs };
    src.onended = () => {
      // Solo el final natural la marca como reproducida (una recolocada sigue sonando con otra fuente).
      if (this.voices.get(p.key) === voice) {
        this.voices.delete(p.key);
        this.played.add(p.key);
      }
      try {
        gain.disconnect();
      } catch {
        /* ya desconectado */
      }
      this.publishVoices(null);
    };
    this.voices.set(p.key, voice);
    this.scheduleEnd(voice, p.endAtMs, now);
  }

  /** Programa el final: natural, o fundido de 0,3 s cuando empieza la pista siguiente. */
  private scheduleEnd(v: Voice, endAtMs: number, now: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const natural = v.startAtMs + v.durationMs;
    v.gain.gain.cancelScheduledValues(Math.max(t, v.when + 0.06));
    if (endAtMs < natural - 20) {
      const endCtx = Math.max(t, t + (endAtMs - now) / 1000 - this.latency());
      v.gain.gain.setValueAtTime(v.base, endCtx);
      v.gain.gain.linearRampToValueAtTime(0, endCtx + FADE_S);
      v.src.stop(endCtx + FADE_S + 0.02);
    } else {
      v.gain.gain.setValueAtTime(v.base, Math.max(t, v.when + 0.06));
      v.src.stop(v.when + (v.src.buffer?.duration ?? v.durationMs / 1000) + 0.05);
    }
    v.endAtMs = endAtMs;
  }

  private stopVoice(key: string, fade: boolean, markPlayed = true, fadeS = FADE_S) {
    const v = this.voices.get(key);
    if (!v || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (markPlayed && t >= v.when) this.played.add(key);
    this.voices.delete(key);
    try {
      v.gain.gain.cancelScheduledValues(t);
      if (fade && t >= v.when) {
        v.gain.gain.setValueAtTime(v.gain.gain.value, t);
        v.gain.gain.linearRampToValueAtTime(0, t + fadeS);
        v.src.stop(t + fadeS + 0.02);
      } else {
        v.gain.gain.setValueAtTime(0, t);
        v.src.stop(t);
      }
    } catch {
      /* ya detenida */
    }
  }

  private publishVoices(plan: PlannedCue[] | null) {
    const now = this.serverNow();
    const view = (v: { key: string; cue: AudioCue; source: PlannedCue['source']; startAtMs: number; endAtMs: number; durationMs: number }): VoiceView => ({
      key: v.key,
      cue: v.cue,
      source: v.source,
      startAtMs: v.startAtMs,
      endAtMs: v.endAtMs,
      durationMs: v.durationMs,
    });
    const sounding = [...this.voices.values()].filter((v) => v.startAtMs <= now + 30 && now < v.endAtMs).sort((a, b) => b.startAtMs - a.startAtMs)[0];
    const source = plan ?? [...this.voices.values()];
    const next = source.filter((p) => p.startAtMs > now + 30).sort((a, b) => a.startAtMs - b.startAtMs)[0];
    this.set({ playing: sounding ? view(sounding) : null, upcoming: next ? view(next) : null });
  }

  /* ---------- pruebas locales (no se envían a nada más) ---------- */
  /** Tono de 1 kHz a −18 dBFS durante 1,5 s (fundidos de 20 ms) por la izquierda, la derecha o ambos. */
  playTone(kind: Exclude<TestKind, 'voice'>) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.stopTest();
    const t = ctx.currentTime + 0.05;
    const osc = ctx.createOscillator();
    osc.frequency.value = 1000;
    const g = ctx.createGain();
    const level = dbToGain(-18);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.02);
    g.gain.setValueAtTime(level, t + 1.48);
    g.gain.linearRampToValueAtTime(0, t + 1.5);
    const merger = ctx.createChannelMerger(2);
    osc.connect(g);
    if (kind !== 'right') g.connect(merger, 0, 0);
    if (kind !== 'left') g.connect(merger, 0, 1);
    merger.connect(this.master);
    osc.start(t);
    osc.stop(t + 1.52);
    this.trackTest(osc, kind);
  }

  /** «Probar con voz»: la locución de bienvenida solo en este ordenador (no se envía a las teles ni al panel). */
  playVoiceTest() {
    const ctx = this.ctx;
    const loaded = this.buffers.get('welcome');
    if (!ctx || !this.master || !loaded) return;
    this.stopTest();
    const src = ctx.createBufferSource();
    src.buffer = loaded.buffer;
    const g = ctx.createGain();
    g.gain.value = dbToGain(this.payload?.config.audio.cues.welcome.gainDb ?? 0);
    src.connect(g);
    g.connect(this.master);
    src.start(ctx.currentTime + 0.05);
    this.trackTest(src, 'voice');
  }

  private trackTest(node: AudioScheduledSourceNode, kind: TestKind) {
    this.testNodes.push(node);
    this.set({ test: kind });
    node.onended = () => {
      this.testNodes = this.testNodes.filter((n) => n !== node);
      if (!this.testNodes.length) this.set({ test: null });
    };
  }

  stopTest() {
    for (const n of this.testNodes) {
      try {
        n.stop();
      } catch {
        /* ya detenido */
      }
    }
    this.testNodes = [];
    this.set({ test: null });
  }
}

/** Única instancia: sobrevive a los cambios de sección del panel mientras la pestaña esté abierta. */
export const audioStation = new AudioStation();

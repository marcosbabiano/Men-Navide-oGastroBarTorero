/**
 * Conexión de las televisiones con el espectáculo de Nochevieja:
 *  - Reloj sincronizado con el servidor (varias muestras, se queda la de menor latencia).
 *  - Consulta del canal cada 2 s (respuesta cacheada en la CDN y purgada con cada orden del panel),
 *    con reintentos y copia local para seguir funcionando si se cae la conexión.
 *  - Descarga anticipada del vídeo subido (por trozos) y del vídeo de la mascota para reproducirlos sin cortes.
 *  - Desbloqueo del sonido y efectos sintetizados (sin archivos de audio externos).
 */
import { useEffect, useRef, useState } from 'react';
import type { PublicMedia, ShowChannel, ShowPayload } from '../../../shared/show.ts';

const LS_KEY = (ch: ShowChannel) => `torero-show-${ch}`;

/** Mide la diferencia con el reloj del servidor. Devuelve null si no hay conexión. */
export async function measureClock(samples = 5): Promise<{ offset: number; accuracy: number } | null> {
  let best: { offset: number; accuracy: number } | null = null;
  for (let i = 0; i < samples; i++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const t0 = performance.now();
      const wall0 = Date.now();
      const res = await fetch('/api/screen/time', { cache: 'no-store', signal: ctrl.signal });
      const body = (await res.json()) as { now?: number };
      clearTimeout(timer);
      const rtt = performance.now() - t0;
      if (!res.ok || typeof body.now !== 'number') continue;
      const offset = body.now - (wall0 + rtt / 2);
      if (!best || rtt / 2 < best.accuracy) best = { offset, accuracy: rtt / 2 };
    } catch {
      /* se reintenta en la siguiente muestra */
    }
  }
  return best;
}

/** Sincroniza `offset` (ms) con el servidor al empezar y cada 5 minutos. */
export function useServerClock(offset: React.MutableRefObject<number>) {
  const accuracy = useRef<number | null>(null);
  useEffect(() => {
    let alive = true;
    const run = async () => {
      const r = await measureClock();
      if (!alive || !r) return;
      offset.current = r.offset;
      accuracy.current = Math.round(r.accuracy);
    };
    void run();
    const id = window.setInterval(() => void run(), 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [offset]);
  return accuracy;
}

function readCached(ch: ShowChannel): ShowPayload | null {
  try {
    const raw = localStorage.getItem(LS_KEY(ch));
    return raw ? (JSON.parse(raw) as ShowPayload) : null;
  } catch {
    return null;
  }
}

/** Estado del canal del espectáculo (se consulta cada `intervalMs`, con reintentos progresivos). */
export function useShowChannel(channel: ShowChannel, intervalMs = 2000): { payload: ShowPayload | null; online: boolean; lastOk: number } {
  const [payload, setPayload] = useState<ShowPayload | null>(() => readCached(channel));
  const [online, setOnline] = useState(true);
  const [lastOk, setLastOk] = useState(0);
  const stamp = useRef('');
  useEffect(() => {
    let alive = true;
    let timer = 0;
    let failures = 0;
    const tick = async () => {
      const ctrl = new AbortController();
      const abort = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(`/api/screen/show/${channel}`, { cache: 'no-store', signal: ctrl.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as ShowPayload;
        if (!alive) return;
        const key = `${body.live.seq}|${body.configRevision}|${body.signageRevision}|${body.video?.id ?? ''}|${Object.keys(body.media).length}`;
        if (key !== stamp.current) {
          stamp.current = key;
          setPayload(body);
          try {
            localStorage.setItem(LS_KEY(channel), JSON.stringify(body));
          } catch {
            /* almacenamiento lleno: se sigue sin copia */
          }
        }
        failures = 0;
        setOnline(true);
        setLastOk(Date.now());
      } catch {
        failures++;
        if (failures >= 2) setOnline(false);
      } finally {
        clearTimeout(abort);
        if (alive) timer = window.setTimeout(() => void tick(), failures ? Math.min(intervalMs * 2 ** failures, 15_000) : intervalMs);
      }
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [channel, intervalMs]);
  return { payload, online, lastOk };
}

/** Descarga un vídeo subido (por trozos) y lo deja listo en memoria como URL local. */
export function useVideoBlob(video: PublicMedia | null, enabled: boolean): { url: string | null; progress: number; failed: boolean } {
  const [state, setState] = useState<{ id: string | null; url: string | null; progress: number; failed: boolean }>({ id: null, url: null, progress: 0, failed: false });
  const id = enabled && video?.complete ? video.id : null;
  useEffect(() => {
    if (!id || !video) return;
    let alive = true;
    let url: string | null = null;
    const run = async () => {
      const parts: ArrayBuffer[] = [];
      for (let n = 0; n < video.chunks; n++) {
        let ok = false;
        for (let attempt = 0; attempt < 5 && !ok && alive; attempt++) {
          try {
            const res = await fetch(`/api/screen/video/${video.id}/${n}`);
            if (!res.ok) throw new Error(String(res.status));
            parts.push(await res.arrayBuffer());
            ok = true;
          } catch {
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          }
        }
        if (!alive) return;
        if (!ok) {
          setState({ id, url: null, progress: n / video.chunks, failed: true });
          return;
        }
        setState({ id, url: null, progress: (n + 1) / video.chunks, failed: false });
      }
      url = URL.createObjectURL(new Blob(parts, { type: video.type }));
      if (alive) setState({ id, url, progress: 1, failed: false });
    };
    void run();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, video]);
  return state.id === id ? state : { url: null, progress: 0, failed: false };
}

/**
 * Precarga un archivo estático (p. ej. el vídeo de la mascota) en memoria como URL local, para que se
 * reproduzca sin cortes aunque falle la red. Mientras tanto, o si la descarga falla, devuelve la URL original.
 */
export function useStaticBlob(src: string | null): { url: string | null; loaded: boolean } {
  const [state, setState] = useState<{ src: string | null; url: string | null }>({ src: null, url: null });
  useEffect(() => {
    if (!src) return;
    let alive = true;
    let url: string | null = null;
    const run = async () => {
      for (let attempt = 0; attempt < 4 && alive; attempt++) {
        try {
          const res = await fetch(src);
          if (!res.ok) throw new Error(String(res.status));
          const blob = await res.blob();
          if (!alive) return;
          url = URL.createObjectURL(blob);
          setState({ src, url });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
    };
    void run();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  if (!src) return { url: null, loaded: false };
  return state.src === src && state.url ? { url: state.url, loaded: true } : { url: src, loaded: false };
}

/* ---------------- Sonido ---------------- */
let audioCtx: AudioContext | null = null;
const listeners = new Set<(on: boolean) => void>();
let unlocked = false;

function ctx(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    audioCtx = new AC();
  } catch {
    return null;
  }
  return audioCtx;
}

function setUnlocked(on: boolean) {
  if (unlocked === on) return;
  unlocked = on;
  for (const l of listeners) l(on);
}

/** Intenta activar el audio: funciona tras un clic/tecla en la tele o si Chrome se abrió con autoplay permitido. */
export function tryUnlockAudio() {
  const c = ctx();
  if (!c) return;
  if (c.state === 'running') return setUnlocked(true);
  void c.resume().then(() => setUnlocked(c.state === 'running'), () => undefined);
}

/** ¿El navegador permite sonido? Se actualiza al primer clic o tecla. */
export function useAudioUnlocked(): boolean {
  const [on, setOn] = useState(unlocked);
  useEffect(() => {
    listeners.add(setOn);
    tryUnlockAudio();
    const onGesture = () => tryUnlockAudio();
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    const id = window.setInterval(() => !unlocked && tryUnlockAudio(), 10_000);
    return () => {
      listeners.delete(setOn);
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
      clearInterval(id);
    };
  }, []);
  return on;
}

function envGain(c: AudioContext, at: number, peak: number, decay: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  g.connect(c.destination);
  return g;
}

export const sfx = {
  /** Tic suave de los últimos segundos. */
  tick(strong = false) {
    const c = ctx();
    if (!c || !unlocked) return;
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(strong ? 1320 : 990, t);
    o.connect(envGain(c, t, strong ? 0.22 : 0.12, 0.18));
    o.start(t);
    o.stop(t + 0.2);
  },
  /** Campanada sintetizada (parciales inarmónicos de campana). */
  bell() {
    const c = ctx();
    if (!c || !unlocked) return;
    const t = c.currentTime;
    const base = 196;
    for (const [ratio, amp, decay] of [
      [0.5, 0.18, 4.5],
      [1, 0.28, 3.8],
      [1.19, 0.12, 2.8],
      [1.56, 0.1, 2.2],
      [2.0, 0.12, 2.0],
      [2.74, 0.06, 1.4],
      [3.0, 0.05, 1.2],
    ] as const) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(base * ratio, t);
      o.connect(envGain(c, t, amp, decay));
      o.start(t);
      o.stop(t + decay + 0.1);
    }
  },
  /** Estallido de fuegos artificiales (ruido filtrado). */
  boom() {
    const c = ctx();
    if (!c || !unlocked) return;
    const t = c.currentTime;
    const len = Math.floor(c.sampleRate * 1.2);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900 + Math.random() * 900, t);
    src.connect(f);
    f.connect(envGain(c, t, 0.35, 1.2));
    src.start(t);
  },
};

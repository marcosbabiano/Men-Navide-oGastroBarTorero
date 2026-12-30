/**
 * Escenas del espectáculo de Nochevieja (lienzo lógico 1920×1080, sin botones ni menús):
 *   A · Presentación de la vaca (foto original subida desde el panel, revelado cinematográfico).
 *   · Presentación de la mascota: vídeo original de la mascota, sincronizado con la hora del servidor
 *     (en modo DJ, en silencio: la voz suena a la vez por el equipo del DJ).
 *   B · Cuenta atrás de lujo sincronizada con el servidor (y las 12 uvas durante las campanadas).
 *   C · Puerta del Sol: emisión de YouTube, enlace de vídeo o vídeo subido, con escena propia de respaldo.
 *   D · ¡Feliz Año Nuevo!: fuegos, confeti y luces doradas; después vuelve solo al modo fiesta.
 *   · Modo fiesta premium (láseres, haces, ecualizador, confeti).
 */
import { Fragment, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { MASCOT_VIDEO } from '../../../shared/show-assets.ts';
import { madridOffsetMs, type ResolvedShow, type ShowConfig, type ShowScene, splitCountdown, youTubeEmbedUrl, directVideoUrl } from '../../../shared/show.ts';
import { Logo, Photo, type RenderQuality } from '../common.tsx';
import type { SceneData } from '../engine.ts';
import { GalaLight, PartyLights } from '../lights.tsx';
import { Pyro } from './pyro.tsx';
import { sfx } from './sync.ts';
import './show.css';

export interface ShowStageProps {
  config: ShowConfig;
  resolved: ResolvedShow;
  /** Hora sincronizada con el servidor (ms). */
  now: () => number;
  data: SceneData;
  /** Vídeo subido ya descargado (URL local) para la Puerta del Sol. */
  videoUrl: string | null;
  /** Vídeo de la mascota precargado (URL local); sin él se usa la URL pública. */
  mascotUrl?: string | null;
  solFallback: boolean;
  quality: RenderQuality;
  /** Las teles pueden sonar: el navegador lo permite y el sonido NO sale por el equipo del DJ. */
  audio: boolean;
  /** Vista previa del panel: muestra huecos pendientes y nunca suena. */
  preview?: boolean;
  /** Informa del estado de la emisión de la Puerta del Sol. */
  onSolStatus?: (s: SolStatus) => void;
}

export type SolStatus = 'idle' | 'loading' | 'playing' | 'fallback';

const GOLD: readonly [string, string, string] = ['#f2c879', '#fff1d6', '#b3263a'];

/** Re-renderiza en cada cambio de segundo alineado con `anchor` (o cada `fastMs`). */
function useTick(now: () => number, anchor: number | null, fastMs = 0): number {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let t = 0;
    const loop = () => {
      force();
      const ms = now();
      const wait = fastMs || ((((anchor ?? 0) - ms) % 1000) + 1000) % 1000 + 12;
      t = window.setTimeout(loop, wait);
    };
    loop();
    return () => clearTimeout(t);
  }, [now, anchor, fastMs]);
  return now();
}

/* ======================= Escenario con transiciones ======================= */
interface Layer {
  key: string;
  scene: ShowScene;
  startedAt: number;
  exiting: boolean;
}

export function ShowStage(props: ShowStageProps) {
  const { resolved } = props;
  const [layers, setLayers] = useState<Layer[]>(() => [{ key: resolved.key, scene: resolved.scene, startedAt: resolved.startedAt, exiting: false }]);
  useEffect(() => {
    setLayers((ls) => {
      if (ls.some((l) => l.key === resolved.key && !l.exiting)) return ls;
      return [...ls.filter((l) => !l.exiting).map((l) => ({ ...l, exiting: true })), { key: resolved.key, scene: resolved.scene, startedAt: resolved.startedAt, exiting: false }].slice(-2);
    });
    const t = window.setTimeout(() => setLayers((ls) => ls.filter((l) => !l.exiting)), 1600);
    return () => clearTimeout(t);
  }, [resolved.key, resolved.scene, resolved.startedAt]);

  return (
    <div className="show" data-scene={resolved.scene} data-testid="show-stage">
      {layers.map((l) => (
        <div key={l.key} className={`show__layer ${l.exiting ? 'is-exit' : 'is-live'} t-${l.scene}`}>
          <SceneSwitch {...props} scene={l.scene} startedAt={l.startedAt} active={!l.exiting} />
        </div>
      ))}
    </div>
  );
}

type SceneArgs = ShowStageProps & { scene: ShowScene; startedAt: number; active: boolean };

function SceneSwitch(p: SceneArgs) {
  switch (p.scene) {
    case 'cow':
      return <CowScene {...p} />;
    case 'mascot':
      return <MascotScene {...p} />;
    case 'countdown':
      return <CountdownScene {...p} />;
    case 'sol':
      return <SolScene {...p} />;
    case 'newyear':
      return <NewYearScene {...p} />;
    default:
      return <ClubParty party={p.config.party} data={p.data} running={p.active} quality={p.quality} />;
  }
}

/* ======================= Piezas comunes ======================= */
/** Chispas doradas que ascienden (CSS, deterministas). */
function Embers({ count = 40, seed = 3 }: { count?: number; seed?: number }) {
  const items = useMemo(() => {
    let s = seed * 7919;
    const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    return Array.from({ length: count }, (_, i) => ({ i, x: rnd() * 100, drift: (rnd() - 0.5) * 260, d: 7 + rnd() * 9, delay: -rnd() * 16, size: 2 + rnd() * 5 }));
  }, [count, seed]);
  return (
    <div className="nv-embers" aria-hidden="true">
      {items.map((e) => (
        <span key={e.i} style={{ left: `${e.x}%`, width: e.size, height: e.size, animationDuration: `${e.d}s`, animationDelay: `${e.delay}s`, ['--drift' as string]: `${e.drift}px` }} />
      ))}
    </div>
  );
}

/** Texto revelado palabra a palabra; la última frase (si hay varias) se destaca en oro. */
function WordsReveal({ text, delay = 0, step = 0.075 }: { text: string; delay?: number; step?: number }) {
  const sentences = text.trim().split(/(?<=[.!?…])\s+/).filter(Boolean);
  let i = 0;
  return (
    <p className="nv-words" aria-label={text}>
      {sentences.map((s, k) => {
        const highlight = sentences.length > 1 && k === sentences.length - 1;
        return (
          <span key={k} className={`nv-sentence ${highlight ? 'is-highlight' : ''}`} aria-hidden="true">
            {s.split(/\s+/).map((w, j) => (
              <Fragment key={j}>
                <span className="nv-word" style={{ animationDelay: `${delay + i++ * step}s` }}>
                  {w}
                </span>{' '}
              </Fragment>
            ))}
          </span>
        );
      })}
    </p>
  );
}

function madridParts(ms: number): { h: number; m: number; s: number; ms: number } {
  const local = ms + madridOffsetMs(ms);
  const day = ((local % 86_400_000) + 86_400_000) % 86_400_000;
  return { h: Math.floor(day / 3_600_000), m: Math.floor((day % 3_600_000) / 60_000), s: Math.floor((day % 60_000) / 1000), ms: day % 1000 };
}

/* ======================= A · Presentación de la vaca ======================= */
function CowScene({ config, data, quality, active, preview }: SceneArgs) {
  const cow = config.cow;
  const hasPhoto = !!cow.photo && !!data.media[cow.photo.asset];
  return (
    <div className="nv nv-cow">
      <GalaLight colors={GOLD} focus={[0.25, 0.52]} rays={1.1} revealMs={3200} running={active} quality={quality} />
      <div className="nv-cow__spot" aria-hidden="true" />
      <div className="nv-cow__halo" aria-hidden="true" />
      <figure className={`nv-cow__frame ${hasPhoto ? '' : 'is-empty'}`}>
        <div className="nv-cow__photo">
          {hasPhoto ? (
            <Photo image={cow.photo} data={data} width={1280} className="nv-cow__img" />
          ) : preview ? (
            <div className="nv-cow__placeholder">
              <span>Foto original de la vaca</span>
              <small>Súbela en el panel · Presentación</small>
            </div>
          ) : (
            <div className="nv-cow__logo">
              <Logo content={data.content} data={data} scale={0.62} />
            </div>
          )}
        </div>
        <span className="nv-cow__sweep" aria-hidden="true" />
        <span className="nv-cow__rim" aria-hidden="true" />
      </figure>
      <div className="nv-cow__text">
        {cow.eyebrow && (
          <p className="nv-eyebrow nv-in" style={{ animationDelay: '1.4s' }}>
            <span className="nv-eyebrow__line" />
            {cow.eyebrow}
            <span className="nv-eyebrow__line" />
          </p>
        )}
        {cow.slogan ? (
          <p className="nv-slogan nv-in" style={{ animationDelay: '1.9s' }}>
            {cow.slogan}
          </p>
        ) : (
          preview && <p className="nv-slogan nv-slogan--empty">Espacio reservado para el eslogan original</p>
        )}
        <WordsReveal text={cow.text} delay={2.6} />
      </div>
      <div className="nv-cow__brand nv-in" style={{ animationDelay: '3.2s' }}>
        <Logo content={data.content} data={data} scale={0.32} />
      </div>
      <Embers count={quality === 'low' ? 18 : 40} />
    </div>
  );
}

/* ======================= Presentación de la mascota (vídeo) ======================= */
type VideoState = 'waiting' | 'playing' | 'ended';

/**
 * Vídeo original de la mascota a pantalla completa. Antes de la hora de inicio se ve su primer fotograma;
 * a la hora exacta (reloj del servidor) arranca y cada segundo se corrige la deriva: más de 0,25 s → salto;
 * si no, se ajusta la velocidad entre 0,97 y 1,03 para alcanzar al sonido sin que se note. Al terminar,
 * se queda en el último fotograma hasta que pase a la escena siguiente. Nunca muestra controles.
 */
function MascotScene({ now, startedAt, active, audio, preview, mascotUrl }: SceneArgs) {
  const ref = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<VideoState>(() => (now() < startedAt ? 'waiting' : 'playing'));
  const wantSound = audio && !preview;
  const [muted, setMuted] = useState(!wantSound);
  useEffect(() => setMuted(!wantSound), [wantSound]);
  useEffect(() => {
    const v = ref.current;
    if (v) v.muted = muted;
  }, [muted]);
  // La copia local precargada solo sustituye a la URL pública mientras el vídeo aún no ha arrancado:
  // cambiar la fuente en plena reproducción lo reiniciaría (salto visible) y cortaría la reproducción.
  const wanted = mascotUrl || MASCOT_VIDEO.src;
  const [src, setSrc] = useState(wanted);
  useEffect(() => {
    if (wanted !== src && (!active || now() < startedAt - 1000)) setSrc(wanted);
  }, [wanted, src, active, now, startedAt]);

  useEffect(() => {
    const v = ref.current;
    if (!v || !active) return;
    let timer = 0;
    let alive = true;
    const play = () => {
      v.play().catch((e: unknown) => {
        // Sin permiso para sonar: se reproduce en silencio antes que quedarse parado. Otros fallos
        // (p. ej. una reproducción interrumpida) no quitan el sonido: se reintenta en el siguiente paso.
        if (alive && !v.muted && (e as { name?: string } | null)?.name === 'NotAllowedError') {
          v.muted = true;
          setMuted(true);
          void v.play().catch(() => undefined);
        }
      });
    };
    const step = () => {
      if (!alive) return;
      const target = (now() - startedAt) / 1000;
      const end = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : MASCOT_VIDEO.durationMs / 1000;
      let wait = 1000;
      if (target < 0) {
        if (!v.paused) v.pause();
        if (v.readyState >= 1 && v.currentTime > 0.01) v.currentTime = 0;
        setState('waiting');
        wait = Math.max(10, Math.min(1000, -target * 1000));
      } else if (target >= end - 0.03) {
        // Se queda el último fotograma.
        if (!v.paused) v.pause();
        if (v.readyState >= 1 && v.currentTime < end - 0.1) v.currentTime = Math.max(0, end - 0.04);
        setState('ended');
      } else {
        if (v.paused) {
          if (v.readyState >= 1) v.currentTime = target;
          v.playbackRate = 1;
          play();
          wait = 400;
        } else {
          const diff = v.currentTime - target;
          if (Math.abs(diff) > 0.25) {
            v.currentTime = target;
            v.playbackRate = 1;
          } else {
            v.playbackRate = Math.abs(diff) < 0.02 ? 1 : Math.min(1.03, Math.max(0.97, 1 - diff));
          }
        }
        setState('playing');
      }
      timer = window.setTimeout(step, wait);
    };
    step();
    const onMeta = () => step();
    v.addEventListener('loadedmetadata', onMeta);
    return () => {
      alive = false;
      clearTimeout(timer);
      v.removeEventListener('loadedmetadata', onMeta);
    };
  }, [active, now, startedAt, src]);

  return (
    <div className="nv nv-mascot" data-testid="mascot-scene">
      {/* Vídeo de presentación sin diálogo escrito: la locución sale por el equipo de sonido. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={ref}
        className="nv-mascot__video"
        src={src}
        poster={MASCOT_VIDEO.poster}
        muted={muted}
        playsInline
        preload="auto"
        disablePictureInPicture
        controlsList="nodownload nofullscreen noremoteplayback"
        tabIndex={-1}
        data-testid="mascot-video"
        data-video-state={state}
        data-muted={muted ? 'true' : 'false'}
      />
      <img className={`nv-mascot__poster ${state === 'waiting' ? 'is-on' : ''}`} src={MASCOT_VIDEO.poster} alt="" aria-hidden="true" />
    </div>
  );
}

/* ======================= B · Cuenta atrás ======================= */
const pad = (n: number) => String(n).padStart(2, '0');

function Digit({ value }: { value: string }) {
  return (
    <span className="nv-digit">
      <span key={value} className="nv-digit__v">
        {value}
      </span>
    </span>
  );
}

function Grapes({ lit, current }: { lit: number; current: number }) {
  return (
    <div className="nv-grapes" aria-label={`Campanada ${current} de 12`}>
      {Array.from({ length: 12 }, (_, i) => (
        <span key={i} className={`nv-grape ${i < lit ? 'is-lit' : ''} ${i === lit - 1 ? 'is-now' : ''}`}>
          <span className="nv-grape__n">{i + 1}</span>
        </span>
      ))}
    </div>
  );
}

/** Cuenta atrás (también se usa superpuesta y en la escena propia de la Puerta del Sol). */
function useCountdownView(p: SceneArgs, sounds: boolean) {
  const { resolved, now } = p;
  const cd = resolved.countdown;
  const ms = useTick(now, cd.zeroAt);
  const remaining = cd.running && cd.zeroAt !== null ? cd.zeroAt - ms : cd.remainingMs;
  const parts = splitCountdown(remaining);
  const chimesOn = cd.running && cd.zeroAt !== null && ms >= cd.zeroAt;
  const chime = chimesOn && cd.zeroAt !== null ? Math.min(12, Math.floor((ms - cd.zeroAt) / 3000) + 1) : 0;
  const allow = sounds && p.audio && !p.preview && p.active;
  const lastTick = useRef(-1);
  useEffect(() => {
    if (!allow || !cd.running || chimesOn) return;
    if (parts.totalSeconds > 0 && parts.totalSeconds <= 10 && lastTick.current !== parts.totalSeconds) {
      lastTick.current = parts.totalSeconds;
      sfx.tick(parts.totalSeconds <= 3);
    }
  }, [allow, cd.running, chimesOn, parts.totalSeconds]);
  const lastChime = useRef(0);
  useEffect(() => {
    if (!allow || !chime || chime === lastChime.current) return;
    lastChime.current = chime;
    sfx.bell();
  }, [allow, chime]);
  return { ms, remaining, parts, chimesOn, chime, running: cd.running };
}

function CountdownScene(p: SceneArgs) {
  const { config, data, quality, active } = p;
  const v = useCountdownView(p, config.countdown.sound);
  const { parts } = v;
  const final = v.running && !v.chimesOn && parts.totalSeconds <= 60 && parts.totalSeconds > 0;
  const showGrapes = v.chimesOn && config.countdown.grapes;
  return (
    <div className={`nv nv-cd ${v.running ? '' : 'is-paused'} ${final ? 'is-final' : ''} ${showGrapes ? 'is-chimes' : ''}`}>
      <GalaLight colors={GOLD} focus={[0.5, 0.5]} rays={1.25} running={active} quality={quality} />
      <div className="nv-rays" aria-hidden="true" />
      <header className="nv-cd__head nv-in">
        <Logo content={data.content} data={data} scale={0.34} />
        {config.countdown.title && <p className="nv-eyebrow">{config.countdown.title}</p>}
      </header>

      {showGrapes ? (
        <div className="nv-chimes">
          <p className="nv-chimes__title nv-shine">¡Las campanadas!</p>
          <p key={v.chime} className="nv-chimes__n">
            {v.chime}
          </p>
          <Grapes lit={v.chime} current={v.chime} />
        </div>
      ) : final ? (
        <div className="nv-final">
          <svg className="nv-final__ring" viewBox="0 0 700 700" aria-hidden="true">
            <circle cx="350" cy="350" r="320" className="nv-final__track" />
            <circle cx="350" cy="350" r="320" className="nv-final__bar" style={{ strokeDashoffset: 2010.6 * (1 - parts.totalSeconds / 60) }} />
          </svg>
          {parts.totalSeconds <= 10 && <span key={`w${parts.totalSeconds}`} className="nv-final__wave" aria-hidden="true" />}
          <span key={parts.totalSeconds} className={`nv-final__n ${parts.totalSeconds <= 10 ? 'is-last' : ''}`}>
            {parts.totalSeconds}
          </span>
        </div>
      ) : (
        <div className="nv-clock" role="timer" aria-label={`Faltan ${parts.days ? `${parts.days} días, ` : ''}${parts.h} horas, ${parts.m} minutos y ${parts.s} segundos`}>
          {parts.days > 0 && <p className="nv-clock__days">{parts.days === 1 ? '1 día' : `${parts.days} días`} y</p>}
          <div className="nv-clock__row">
            {[
              [pad(parts.h), 'Horas'],
              [pad(parts.m), 'Minutos'],
              [pad(parts.s), 'Segundos'],
            ].map(([val, label], i) => (
              <Fragment key={label}>
                {i > 0 && <span className="nv-colon">:</span>}
                <div className="nv-unit">
                  <div className="nv-unit__digits">
                    <Digit value={val[0]} />
                    <Digit value={val[1]} />
                  </div>
                  <span className="nv-unit__label">{label}</span>
                </div>
              </Fragment>
            ))}
          </div>
        </div>
      )}
      {config.countdown.subtitle && !showGrapes && <p className="nv-cd__sub nv-in">{config.countdown.subtitle}</p>}
      <Embers count={quality === 'low' ? 14 : 30} seed={9} />
    </div>
  );
}

/* ======================= C · Puerta del Sol ======================= */
function SolFallback(p: SceneArgs & { dim: boolean }) {
  const { config, data, quality, active, now, dim } = p;
  const v = useCountdownView(p, config.countdown.sound && !dim);
  const face = useRef<SVGGElement>(null);
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      const t = madridParts(now());
      const g = face.current;
      if (g) {
        const sec = t.s + t.ms / 1000;
        const min = t.m + sec / 60;
        const hr = (t.h % 12) + min / 60;
        (g.querySelector('.h') as SVGElement | null)?.setAttribute('transform', `rotate(${hr * 30} 300 300)`);
        (g.querySelector('.m') as SVGElement | null)?.setAttribute('transform', `rotate(${min * 6} 300 300)`);
        (g.querySelector('.s') as SVGElement | null)?.setAttribute('transform', `rotate(${sec * 6} 300 300)`);
      }
      raf = requestAnimationFrame(frame);
    };
    if (active && !dim) raf = requestAnimationFrame(frame);
    else frame();
    return () => cancelAnimationFrame(raf);
  }, [now, active, dim]);
  // La bola baja en los últimos 15 s (como en la Puerta del Sol).
  const drop = v.running && !v.chimesOn ? Math.max(0, Math.min(1, 1 - v.remaining / 15000)) : v.chimesOn ? 1 : 0;
  const numerals = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  const showGrapes = v.chimesOn && config.countdown.grapes;
  return (
    <div className="nv nv-sol nv-solfb">
      <GalaLight colors={GOLD} focus={[0.5, 0.48]} rays={1.1} running={active && !dim} quality={quality} />
      <div className="nv-solfb__brand nv-in">
        <p className="nv-eyebrow">Campanadas {config.newyear.year}</p>
      </div>
      <div className="nv-solfb__logo nv-in">
        <Logo content={data.content} data={data} scale={0.3} />
      </div>
      <div className="nv-tower" aria-hidden="true">
        <span className="nv-tower__mast" />
        <span className="nv-tower__ball" style={{ transform: `translate(-50%, ${drop * 150}px)` }} />
      </div>
      <svg className="nv-sclock" viewBox="0 0 600 600" role="img" aria-label="Reloj con la hora de Madrid">
        <defs>
          <radialGradient id="nvFace" cx="50%" cy="45%" r="60%">
            <stop offset="0" stopColor="#1e1712" />
            <stop offset="1" stopColor="#070504" />
          </radialGradient>
          <linearGradient id="nvGold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff2cf" />
            <stop offset=".45" stopColor="#e2b765" />
            <stop offset="1" stopColor="#9c7236" />
          </linearGradient>
        </defs>
        <circle cx="300" cy="300" r="292" fill="none" stroke="url(#nvGold)" strokeWidth="10" />
        <circle cx="300" cy="300" r="276" fill="url(#nvFace)" stroke="url(#nvGold)" strokeWidth="2" />
        {Array.from({ length: 60 }, (_, i) => (
          <line key={i} x1="300" y1={i % 5 ? 36 : 30} x2="300" y2={i % 5 ? 46 : 62} stroke="url(#nvGold)" strokeWidth={i % 5 ? 2 : 6} transform={`rotate(${i * 6} 300 300)`} />
        ))}
        {numerals.map((n, i) => {
          const a = (i * 30 * Math.PI) / 180;
          return (
            <text key={n} x={300 + Math.sin(a) * 196} y={300 - Math.cos(a) * 196 + 16} textAnchor="middle" className="nv-sclock__num">
              {n}
            </text>
          );
        })}
        <g ref={face}>
          <rect className="h" x="292" y="150" width="16" height="170" rx="8" fill="url(#nvGold)" />
          <rect className="m" x="295" y="80" width="10" height="240" rx="5" fill="url(#nvGold)" />
          <g className="s">
            <rect x="298.5" y="60" width="3" height="280" rx="1.5" fill="#ff6a5c" />
          </g>
        </g>
        <circle cx="300" cy="300" r="14" fill="url(#nvGold)" />
      </svg>
      <div className="nv-solfb__bottom">
        {showGrapes ? (
          <Grapes lit={v.chime} current={v.chime} />
        ) : (
          <p className={`nv-solfb__cd ${v.running ? '' : 'is-paused'}`}>
            {v.parts.days > 0 && <small>{v.parts.days} d </small>}
            {pad(v.parts.h)}:{pad(v.parts.m)}:{pad(v.parts.s)}
          </p>
        )}
      </div>
      <Embers count={quality === 'low' ? 12 : 26} seed={21} />
    </div>
  );
}

function YouTubeFrame({ src, onState }: { src: string; onState: (s: 'playing' | 'error') => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const cb = useRef(onState);
  useEffect(() => {
    cb.current = onState;
  });
  useEffect(() => {
    let heard = false;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || !/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
      let d: { event?: string; info?: unknown } | null = null;
      try {
        d = typeof e.data === 'string' ? (JSON.parse(e.data) as { event?: string; info?: unknown }) : (e.data as { event?: string; info?: unknown });
      } catch {
        return;
      }
      heard = true;
      if (d?.event === 'onError') cb.current('error');
      const state = d?.event === 'onStateChange' ? d.info : d?.event === 'infoDelivery' || d?.event === 'initialDelivery' ? (d.info as { playerState?: number } | null)?.playerState : undefined;
      if (state === 1) cb.current('playing');
    };
    window.addEventListener('message', onMsg);
    // Protocolo del reproductor embebido: se anuncia que escuchamos hasta recibir respuesta.
    const id = window.setInterval(() => {
      if (heard) return;
      ref.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
    }, 1000);
    return () => {
      window.removeEventListener('message', onMsg);
      clearInterval(id);
    };
  }, [src]);
  return <iframe ref={ref} className="nv-sol__media" src={src} title="Emisión de las campanadas" allow="autoplay; encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" />;
}

function SolScene(p: SceneArgs) {
  const { config, videoUrl, solFallback, audio, preview, active, onSolStatus } = p;
  const sol = config.sol;
  const wantSound = sol.sound && audio && !preview;
  const [attempt, setAttempt] = useState(0);
  const [muted, setMuted] = useState(!wantSound);
  // Si cambia la salida del sonido (p. ej. a «Por el equipo del DJ»), la emisión se silencia al momento.
  useEffect(() => setMuted(!wantSound), [wantSound]);
  const [status, setStatus] = useState<SolStatus>('loading');
  const source = useMemo(() => {
    if (solFallback || sol.mode === 'fallback') return null;
    if (sol.mode === 'youtube') {
      const src = youTubeEmbedUrl(sol.youtube, { muted, origin: location.origin });
      return src ? { kind: 'youtube' as const, src } : null;
    }
    if (sol.mode === 'url') {
      const src = directVideoUrl(sol.url);
      return src ? { kind: 'video' as const, src } : null;
    }
    return videoUrl ? { kind: 'video' as const, src: videoUrl } : null;
  }, [solFallback, sol.mode, sol.youtube, sol.url, videoUrl, muted]);

  useEffect(() => setStatus(source ? 'loading' : 'fallback'), [source, attempt]);
  // Sin respuesta a tiempo: primero se prueba sin sonido y después se pasa a la escena propia.
  useEffect(() => {
    if (!source || status !== 'loading') return;
    const unmutedTry = !muted ? 8000 : sol.fallbackAfterSeconds * 1000;
    const t = window.setTimeout(() => {
      if (!muted) setMuted(true);
      else setStatus('fallback');
    }, unmutedTry);
    return () => clearTimeout(t);
  }, [source, status, muted, sol.fallbackAfterSeconds]);
  // En respaldo por fallo, se reintenta la emisión cada 90 s sin quitar la escena propia.
  useEffect(() => {
    if (!source || status !== 'fallback' || !active) return;
    const t = window.setTimeout(() => setAttempt((a) => a + 1), 90_000);
    return () => clearTimeout(t);
  }, [source, status, active]);
  useEffect(() => onSolStatus?.(source ? status : 'fallback'), [onSolStatus, source, status]);

  const playing = status === 'playing';
  return (
    <div className="nv nv-sol">
      <SolFallback {...p} dim={playing} />
      {source && (
        <div key={`${source.src}#${attempt}#${muted ? 'm' : 's'}`} className={`nv-sol__wrap ${playing ? 'is-on' : ''}`}>
          {source.kind === 'youtube' ? (
            <YouTubeFrame src={source.src} onState={(s) => setStatus(s === 'playing' ? 'playing' : 'fallback')} />
          ) : (
            // Emisión de fondo en la tele del local: no hay subtítulos disponibles.
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video
              className="nv-sol__media"
              src={source.src}
              autoPlay
              playsInline
              loop
              muted={muted}
              onPlaying={() => setStatus('playing')}
              onError={() => setStatus('fallback')}
            />
          )}
        </div>
      )}
      {playing && sol.overlay && <SolOverlay {...p} />}
    </div>
  );
}

function SolOverlay(p: SceneArgs) {
  const v = useCountdownView(p, false);
  if (v.chimesOn || !v.running) return null;
  return (
    <div className="nv-sol__overlay">
      <span>Faltan</span> {pad(v.parts.h)}:{pad(v.parts.m)}:{pad(v.parts.s)}
    </div>
  );
}

/* ======================= D · ¡Feliz Año Nuevo! ======================= */
function NewYearScene({ config, data, quality, active, audio, preview }: SceneArgs) {
  const ny = config.newyear;
  useEffect(() => {
    if (!active || preview || !audio || !ny.sound) return;
    let n = 0;
    let t = 0;
    const loop = () => {
      sfx.boom();
      if (++n < 30) t = window.setTimeout(loop, 700 + Math.random() * 1500);
    };
    t = window.setTimeout(loop, 400);
    return () => clearTimeout(t);
  }, [active, preview, audio, ny.sound]);
  const words = ny.title.split(/\s+/);
  const split = Math.ceil(words.length / 2);
  return (
    <div className="nv nv-ny">
      <GalaLight colors={GOLD} focus={[0.5, 0.45]} rays={1.4} running={active} quality={quality} />
      <div className="nv-ny__flash" aria-hidden="true" />
      <Pyro fireworks={quality === 'low' ? 0.9 : 1.6} confetti={quality === 'low' ? 20 : 38} opening running={active} quality={quality} />
      {ny.year && <p className="nv-ny__year" aria-hidden="true">{ny.year}</p>}
      <h1 className="nv-ny__title">
        {[words.slice(0, split).join(' '), words.slice(split).join(' ')].filter(Boolean).map((line, li) => (
          <span key={li} className="nv-ny__line">
            {[...line].map((ch, i) => (
              <span key={i} className="nv-ny__ch" style={{ animationDelay: `${0.5 + li * 0.35 + i * 0.05}s` }}>
                {ch === ' ' ? '\u00a0' : ch}
              </span>
            ))}
          </span>
        ))}
      </h1>
      {ny.subtitle && <p className="nv-ny__sub nv-in" style={{ animationDelay: '2.2s' }}>{ny.subtitle}</p>}
      <div className="nv-ny__logo nv-in" style={{ animationDelay: '2.6s' }}>
        <Logo content={data.content} data={data} scale={0.26} />
      </div>
    </div>
  );
}

/* ======================= Modo fiesta premium ======================= */
export function ClubParty({ party, data, running, quality }: { party: ShowConfig['party']; data: SceneData; running: boolean; quality: RenderQuality }) {
  return (
    <div className="nv nv-club" style={{ background: party.background }}>
      <PartyLights party={party} running={running} quality={quality} />
      {party.confetti > 0 && <Pyro burstEvery={Math.round(70 - party.confetti * 45)} running={running} quality={quality} />}
      <div className="nv-club__center" style={{ transform: `translateY(${-party.logoY * 1080}px)` }}>
        <div className="nv-club__logo">
          <Logo content={data.content} data={data} scale={party.logoScale} />
        </div>
        {party.text && <p className="nv-club__text">{party.text}</p>}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PartyConfig } from '../../shared/signage.ts';
import { hexToRgb, PROFILES, useShaderCanvas } from './gl.ts';
import { AMBIENT_FRAG, CLUB_FRAG, GALA_FRAG } from './shaders.ts';
import type { RenderQuality } from './common.tsx';

const MOODS = {
  warm: { c: ['#c98a3e', '#f2c879', '#7a3a24'], bg: '#0d0807', snow: 0 },
  christmas: { c: ['#d9b46a', '#b3263a', '#5a2533'], bg: '#0b0607', snow: 1 },
  night: { c: ['#3d5bd9', '#9a7cff', '#1b2a5a'], bg: '#04050c', snow: 0 },
} as const;

/** Fondo de respaldo (sin WebGL o si el contexto falla): degradado estático, nunca negro vacío. */
function Fallback({ colors, bg }: { colors: readonly string[]; bg: string }) {
  return (
    <div
      className="sc-glFallback"
      style={{ background: `radial-gradient(60% 70% at 50% 45%, ${colors[0]}55, transparent 70%), radial-gradient(40% 50% at 20% 20%, ${colors[1]}33, transparent), ${bg}` }}
    />
  );
}

/** Luz ambiental (bokeh y nieve) con colores libres: la usa el sorteo. */
export function AmbientLight({ colors, bg, snow, running, quality }: { colors: readonly [string, string, string]; bg: string; snow: number; running: boolean; quality: RenderQuality }) {
  const [failed, setFailed] = useState(false);
  const uniforms = useCallback(
    () => ({
      uC0: hexToRgb(colors[0]),
      uC1: hexToRgb(colors[1]),
      uC2: hexToRgb(colors[2]),
      uBg: hexToRgb(bg),
      uParticles: quality === 'low' ? 0.6 : 1,
      uQuality: quality === 'low' ? 0 : 1,
      uSnow: snow,
    }),
    [colors, bg, snow, quality],
  );
  const ref = useShaderCanvas({ frag: AMBIENT_FRAG, uniforms, running, profile: { ...PROFILES[quality], fps: Math.min(PROFILES[quality].fps, 40) }, onError: () => setFailed(true) });
  if (failed) return <Fallback colors={colors} bg={bg} />;
  return <canvas ref={ref} className="sc-gl" aria-hidden="true" />;
}

export function LogoLight({ mood, particles, running, quality }: { mood: keyof typeof MOODS; particles: boolean; running: boolean; quality: RenderQuality }) {
  const m = MOODS[mood];
  const [failed, setFailed] = useState(false);
  const uniforms = useCallback(
    () => ({
      uC0: hexToRgb(m.c[0]),
      uC1: hexToRgb(m.c[1]),
      uC2: hexToRgb(m.c[2]),
      uBg: hexToRgb(m.bg),
      uParticles: particles ? (quality === 'low' ? 0.6 : 1) : 0,
      uQuality: quality === 'low' ? 0 : 1,
      uSnow: m.snow,
    }),
    [m, particles, quality],
  );
  const ref = useShaderCanvas({ frag: AMBIENT_FRAG, uniforms, running, profile: { ...PROFILES[quality], fps: Math.min(PROFILES[quality].fps, 40) }, onError: () => setFailed(true) });
  if (failed) return <Fallback colors={m.c} bg={m.bg} />;
  return <canvas ref={ref} className="sc-gl" aria-hidden="true" />;
}

export function PartyLights({ party, running, quality }: { party: PartyConfig; running: boolean; quality: RenderQuality }) {
  const [failed, setFailed] = useState(false);
  const uniforms = useCallback(() => {
    const cols = party.colors.map(hexToRgb);
    const at = (i: number) => cols[i % cols.length];
    const lowBeams = quality === 'low' ? Math.min(party.beams, 6) : party.beams;
    return {
      uC0: at(0),
      uC1: at(1),
      uC2: at(2),
      uC3: at(3),
      uCount: cols.length,
      uBeams: lowBeams,
      uSpeed: party.speed,
      uIntensity: party.intensity,
      uMotion: party.motion,
      uHaze: party.haze,
      uParticles: quality === 'low' ? party.particles * 0.5 : party.particles,
      uLogoY: party.logoY,
      uQuality: quality === 'low' ? 0 : 1,
      uBg: hexToRgb(party.background),
      uLasers: quality === 'low' ? party.lasers * 0.6 : party.lasers,
      uEq: party.equalizer ? 1 : 0,
      uBpm: party.bpm,
    };
  }, [party, quality]);
  const ref = useShaderCanvas({ frag: CLUB_FRAG, uniforms, running, profile: PROFILES[quality], onError: () => setFailed(true) });
  if (failed) return <Fallback colors={party.colors} bg={party.background} />;
  return <canvas ref={ref} className="sc-gl" aria-hidden="true" />;
}

/** Fondo de gala del espectáculo de Nochevieja (rayos dorados, foco, bokeh y destellos). */
export function GalaLight({
  colors = ['#f2c879', '#fff1d6', '#b3263a'],
  bg = '#070504',
  reveal = 1,
  revealMs = 0,
  rays = 1,
  focus = [0.5, 0.55],
  bokeh = 1,
  running,
  quality,
}: {
  colors?: readonly [string, string, string];
  bg?: string;
  reveal?: number;
  /** Entrada progresiva de la luz durante N ms desde el montaje. */
  revealMs?: number;
  rays?: number;
  focus?: readonly [number, number];
  bokeh?: number;
  running: boolean;
  quality: RenderQuality;
}) {
  const [failed, setFailed] = useState(false);
  const born = useRef(0);
  useEffect(() => {
    born.current = performance.now();
  }, []);
  const uniforms = useCallback(
    () => ({
      uC0: hexToRgb(colors[0]),
      uC1: hexToRgb(colors[1]),
      uC2: hexToRgb(colors[2]),
      uBg: hexToRgb(bg),
      uReveal: revealMs > 0 ? reveal * Math.min(1, Math.pow((performance.now() - born.current) / revealMs, 1.6)) : reveal,
      uRays: rays,
      uFocusX: focus[0],
      uFocusY: focus[1],
      uBokeh: quality === 'low' ? bokeh * 0.6 : bokeh,
      uQuality: quality === 'low' ? 0 : 1,
    }),
    [colors, bg, reveal, revealMs, rays, focus, bokeh, quality],
  );
  const ref = useShaderCanvas({ frag: GALA_FRAG, uniforms, running, profile: { ...PROFILES[quality], fps: Math.min(PROFILES[quality].fps, 50) }, onError: () => setFailed(true) });
  if (failed) return <Fallback colors={colors} bg={bg} />;
  return <canvas ref={ref} className="sc-gl" aria-hidden="true" />;
}

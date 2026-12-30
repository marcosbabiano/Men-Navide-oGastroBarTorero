/**
 * Fuegos artificiales y confeti en un lienzo 2D transparente (1920×1080 lógicos).
 *
 * - Fuegos: cohetes que suben y estallan en peonía, anillo, sauce dorado o purpurina.
 * - Confeti: tiras doradas, marfil y burdeos que giran en 3D (escala del eje) y caen con vaivén.
 * - Límite de partículas por calidad; el bucle se detiene al pausar, al ocultar la pestaña o al desmontar.
 * Sin destellos de pantalla completa: solo luz local de cada estallido (WCAG 2.3.1).
 */
import { useEffect, useRef } from 'react';
import type { RenderQuality } from '../common.tsx';

const W = 1920;
const H = 1080;
const GOLD = ['#ffd987', '#fff3d6', '#f2b950', '#ffe9b0'];
const FIRE_COLORS = [GOLD, ['#ffffff', '#fff3d6', '#ffe1a6'], ['#ff5a6e', '#ffd987', '#ffb199'], ['#ffb35c', '#ffd987', '#fff3d6'], ['#e9d8ff', '#ffd987', '#ffffff']];
const CONFETTI = ['#f2c879', '#ffe7a8', '#c9a96e', '#fff6e4', '#b3263a', '#e8b34f'];

interface Spark {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
  drag: number;
  gravity: number;
  glitter: boolean;
}
interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  colors: string[];
  kind: number;
  trail: number;
}
interface Paper {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  flip: number;
  vf: number;
  w: number;
  h: number;
  color: string;
  sway: number;
}

export interface PyroProps {
  /** Cohetes por segundo (0 = sin fuegos). */
  fireworks?: number;
  /** Confeti continuo: piezas por segundo (0 = sin confeti continuo). */
  confetti?: number;
  /** Ráfagas de confeti cada N segundos (modo fiesta). 0 = desactivado. */
  burstEvery?: number;
  /** Ráfaga inicial grande al montar. */
  opening?: boolean;
  running: boolean;
  quality: RenderQuality;
}

export function Pyro({ fireworks = 0, confetti = 0, burstEvery = 0, opening = false, running, quality }: PyroProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const runningRef = useRef(running);
  useEffect(() => {
    runningRef.current = running;
  });

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const res = quality === 'high' ? 1 : quality === 'balanced' ? 0.8 : 0.6;
    canvas.width = Math.round(W * res);
    canvas.height = Math.round(H * res);
    const maxSparks = quality === 'high' ? 2200 : quality === 'balanced' ? 1300 : 600;
    const maxPaper = quality === 'high' ? 420 : quality === 'balanced' ? 260 : 140;
    const sparks: Spark[] = [];
    const rockets: Rocket[] = [];
    const papers: Paper[] = [];
    let raf = 0;
    let last = 0;
    let rocketAcc = 0;
    let paperAcc = 0;
    let burstAcc = burstEvery ? burstEvery * 0.6 : 0;
    let disposed = false;
    let seed = 12345;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

    const launch = (x = 200 + rnd() * (W - 400)) => {
      if (rockets.length > 8) return;
      const targetY = 140 + rnd() * 360;
      rockets.push({ x, y: H + 10, vx: (rnd() - 0.5) * 120, vy: -(900 + rnd() * 260), targetY, colors: pick(FIRE_COLORS), kind: Math.floor(rnd() * 4), trail: 0 });
    };

    const explode = (r: Rocket) => {
      const budget = Math.max(0, maxSparks - sparks.length);
      const n = Math.min(budget, quality === 'low' ? 60 : 90 + Math.floor(rnd() * 60));
      const speed = 260 + rnd() * 200;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rnd() * 0.08;
        let v = speed * (r.kind === 1 ? 1 : 0.35 + Math.sqrt(rnd()) * 0.75);
        if (r.kind === 2) v *= 0.8;
        sparks.push({
          x: r.x,
          y: r.y,
          px: r.x,
          py: r.y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life: 0,
          max: r.kind === 2 ? 2.8 + rnd() : 1.4 + rnd() * 0.8,
          color: pick(r.colors),
          size: r.kind === 3 ? 1.6 : 2.4,
          drag: r.kind === 2 ? 1.6 : 2.2,
          gravity: r.kind === 2 ? 160 : 110,
          glitter: r.kind === 3 || rnd() < 0.15,
        });
      }
    };

    const addPaper = (x: number, y: number, vx: number, vy: number) => {
      if (papers.length >= maxPaper) return;
      papers.push({
        x,
        y,
        vx,
        vy,
        rot: rnd() * Math.PI,
        vr: (rnd() - 0.5) * 6,
        flip: rnd() * Math.PI,
        vf: 4 + rnd() * 7,
        w: 10 + rnd() * 12,
        h: 5 + rnd() * 6,
        color: pick(CONFETTI),
        sway: rnd() * Math.PI * 2,
      });
    };

    const burst = (count: number) => {
      for (let i = 0; i < count; i++) {
        const fromLeft = i % 2 === 0;
        addPaper(fromLeft ? -20 : W + 20, H * (0.55 + rnd() * 0.3), (fromLeft ? 1 : -1) * (500 + rnd() * 700), -(500 + rnd() * 600));
      }
    };

    if (opening) {
      burst(quality === 'low' ? 80 : 180);
      for (let i = 0; i < 4; i++) launch(300 + i * 440 + rnd() * 80);
    }

    const step = (dt: number) => {
      if (fireworks > 0) {
        rocketAcc += dt * fireworks;
        while (rocketAcc >= 1) {
          rocketAcc -= 1;
          launch();
        }
      }
      if (confetti > 0) {
        paperAcc += dt * confetti;
        while (paperAcc >= 1) {
          paperAcc -= 1;
          addPaper(rnd() * W, -20, (rnd() - 0.5) * 60, 60 + rnd() * 80);
        }
      }
      if (burstEvery > 0) {
        burstAcc += dt;
        if (burstAcc >= burstEvery) {
          burstAcc = 0;
          burst(quality === 'low' ? 60 : 130);
        }
      }
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.vy += 260 * dt;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.trail += dt;
        if (r.y <= r.targetY || r.vy >= -120) {
          explode(r);
          rockets.splice(i, 1);
        }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.px = s.x;
        s.py = s.y;
        const k = Math.exp(-s.drag * dt);
        s.vx *= k;
        s.vy = s.vy * k + s.gravity * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.life += dt;
        if (s.life >= s.max) sparks.splice(i, 1);
      }
      for (let i = papers.length - 1; i >= 0; i--) {
        const p = papers[i];
        p.vx *= Math.exp(-1.4 * dt);
        p.vy = p.vy * Math.exp(-1.2 * dt) + 420 * dt;
        if (p.vy > 140) p.vy = 140;
        p.sway += dt * 2.2;
        p.x += (p.vx + Math.sin(p.sway) * 40) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        p.flip += p.vf * dt;
        if (p.y > H + 40) papers.splice(i, 1);
      }
    };

    const draw = () => {
      ctx.setTransform(res, 0, 0, res, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      for (const r of rockets) {
        const g = ctx.createLinearGradient(r.x, r.y, r.x - r.vx * 0.08, r.y - r.vy * 0.08);
        g.addColorStop(0, 'rgba(255,240,200,0.95)');
        g.addColorStop(1, 'rgba(255,200,120,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(r.x, r.y);
        ctx.lineTo(r.x - r.vx * 0.08, r.y - r.vy * 0.08);
        ctx.stroke();
      }
      for (const s of sparks) {
        const t = s.life / s.max;
        let a = (1 - t) * (1 - t);
        if (s.glitter) a *= 0.45 + 0.55 * Math.abs(Math.sin(s.life * 22 + s.x));
        if (a < 0.02) continue;
        ctx.globalAlpha = a;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.size;
        ctx.beginPath();
        ctx.moveTo(s.px - (s.x - s.px) * 2, s.py - (s.y - s.py) * 2);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      for (const p of papers) {
        ctx.setTransform(res, 0, 0, res, p.x * res, p.y * res);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.cos(p.flip));
        ctx.fillStyle = p.color;
        ctx.globalAlpha = 0.92;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.globalAlpha = 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const frame = (now: number) => {
      raf = 0;
      if (disposed) return;
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0.016;
      last = now;
      if (runningRef.current) step(dt);
      draw();
      schedule();
    };
    const schedule = () => {
      if (disposed || raf || document.hidden) return;
      raf = requestAnimationFrame(frame);
    };
    const onVis = () => {
      last = 0;
      schedule();
    };
    document.addEventListener('visibilitychange', onVis);
    schedule();
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [fireworks, confetti, burstEvery, opening, quality]);

  return <canvas ref={ref} className="pyro" aria-hidden="true" />;
}

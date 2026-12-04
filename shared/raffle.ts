/**
 * Sorteo (Baúl de Navidad): reparto en diapositivas y textos derivados. Lo comparten el
 * reproductor de pantallas, el panel y las plantillas de redes sociales.
 */
import { formatPrice } from './format.ts';
import { madridTime, RAFFLE_PARTS, type RaffleItem, type RafflePart, type Scene } from './signage.ts';

export type RaffleScene = Extract<Scene, { type: 'raffle' }>;
export type RaffleData = Omit<RaffleScene, 'id' | 'name' | 'status' | 'updatedAt' | 'type' | 'duration' | 'transition'>;

export interface RafflePage {
  kind: RafflePart | 'single';
  /** Productos de esta diapositiva (solo en «lot»). */
  items: RaffleItem[];
  /** Parte del lote (1…n) cuando el contenido ocupa varias diapositivas. */
  part: number;
  parts: number;
}

/** Productos con nombre (los vacíos no se muestran). */
export const lotItems = (r: Pick<RaffleData, 'lotItems'>) => r.lotItems.filter((i) => i.name.trim());

/** Diapositivas que se reproducen, en orden. Sin productos, «Contenido del lote» es un avance «por desvelar». */
export function rafflePages(r: RaffleData): RafflePage[] {
  if (r.layout === 'single') return [{ kind: 'single', items: lotItems(r), part: 1, parts: 1 }];
  const parts = r.parts.filter((p, i) => RAFFLE_PARTS.includes(p) && r.parts.indexOf(p) === i);
  const out: RafflePage[] = [];
  for (const p of parts.length ? parts : (['hero'] as RafflePart[])) {
    if (p !== 'lot') {
      out.push({ kind: p, items: [], part: 1, parts: 1 });
      continue;
    }
    const items = lotItems(r);
    const per = Math.max(1, r.lotPerSlide);
    const n = Math.max(1, Math.ceil(items.length / per));
    for (let i = 0; i < n; i++) out.push({ kind: 'lot', items: items.slice(i * per, (i + 1) * per), part: i + 1, parts: n });
  }
  return out;
}

/** ¿Ya pasó el sorteo? (en Madrid; el mismo día del sorteo todavía se anuncia). */
export function raffleFinished(r: Pick<RaffleData, 'drawDate' | 'autoHide'>, at: Date): boolean {
  return r.autoHide && !!r.drawDate && madridTime(at).date > r.drawDate;
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export interface RaffleTexts {
  prize: string | null;
  price: string | null;
  numbers: string;
  /** «las 3 últimas cifras» / «la última cifra». */
  digits: string;
  draw: string;
  /** «6 de enero» (vacío si no hay fecha). */
  date: string;
  /** «Juegas con las 3 últimas cifras del Sorteo del Niño». */
  rule: string;
  /** Bloque de números correlativos de ejemplo (decorativo) para los boletos. */
  sample: string[];
}

export function raffleTexts(r: RaffleData): RaffleTexts {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(r.drawDate) ? `${Number(r.drawDate.slice(8, 10))} de ${MONTHS[Number(r.drawDate.slice(5, 7)) - 1]}` : '';
  const digits = r.digits === 1 ? 'la última cifra' : `las ${r.digits} últimas cifras`;
  const draw = r.drawName.trim();
  const rule = `Juegas con ${digits}${draw ? ` del ${draw.replace(/^(el|del)\s+/i, '')}` : ''}`;
  // Los números son correlativos (p. ej. 120, 121, 122, 123, 124): ejemplo decorativo de un bloque.
  const max = 10 ** r.digits;
  const count = Math.min(r.numbersPerEntry, 20, max);
  const start = Math.min(Math.floor(max * 0.12), max - count);
  const sample = Array.from({ length: count }, (_, i) => String(start + i).padStart(r.digits, '0'));
  return {
    prize: r.prizeValue === null ? null : formatPrice(r.prizeValue),
    price: r.price === null ? null : formatPrice(r.price),
    numbers: r.numbersPerEntry === 1 ? '1 número' : `${r.numbersPerEntry} números correlativos`,
    digits,
    draw,
    date,
    rule,
    sample,
  };
}

import { describe, expect, it } from 'vitest';
import { defaultRaffle, defaultSignage, signageConfigSchema, type Scene } from '../../shared/signage.ts';
import { raffleFinished, rafflePages, raffleTexts } from '../../shared/raffle.ts';
import { designSchema } from '../../shared/studio.ts';
import { createDesignFromTemplate, findTemplate } from '../../shared/studio-templates.ts';
import { sceneSteps } from '../../src/screen/engine.ts';
import { createSeedContent } from '../../shared/seed.ts';

const raffle = (over: Partial<ReturnType<typeof defaultRaffle>> = {}) =>
  ({ ...defaultRaffle(), id: 'sorteo', name: 'Sorteo', status: 'published', updatedAt: '', ...over }) as Extract<Scene, { type: 'raffle' }>;
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p-${i}`, name: `Producto ${i + 1}`, detail: '' }));

describe('sorteo del Baúl de Navidad', () => {
  it('los datos iniciales son los acordados y la configuración inicial es válida', () => {
    const r = defaultRaffle();
    expect([r.prizeValue, r.price, r.numbersPerEntry, r.digits, r.drawName]).toEqual([400, 2, 5, 3, 'Sorteo del Niño']);
    expect(r.lotItems).toEqual([]);
    const cfg = defaultSignage();
    expect(signageConfigSchema.safeParse(cfg).success).toBe(true);
    expect(cfg.playlists.find((p) => p.id === 'programa-navidad')!.items.some((i) => i.sceneId === 'escena-sorteo')).toBe(true);
  });

  it('una sola diapositiva o varias, en el orden elegido', () => {
    expect(rafflePages(raffle({ layout: 'single' })).map((p) => p.kind)).toEqual(['single']);
    expect(rafflePages(raffle()).map((p) => p.kind)).toEqual(['hero', 'how', 'lot', 'cta']);
    expect(rafflePages(raffle({ parts: ['cta', 'hero'] })).map((p) => p.kind)).toEqual(['cta', 'hero']);
    // Partes repetidas no duplican diapositivas.
    expect(rafflePages(raffle({ parts: ['hero', 'hero'] })).length).toBe(1);
  });

  it('el contenido del lote se reparte en varias diapositivas y sin productos queda «por desvelar»', () => {
    const empty = rafflePages(raffle({ parts: ['lot'] }));
    expect(empty).toHaveLength(1);
    expect(empty[0].items).toEqual([]);
    const many = rafflePages(raffle({ parts: ['lot'], lotItems: items(17), lotPerSlide: 8 }));
    expect(many.map((p) => p.items.length)).toEqual([8, 8, 1]);
    expect(many.map((p) => `${p.part}/${p.parts}`)).toEqual(['1/3', '2/3', '3/3']);
    // Los productos sin nombre no se muestran.
    expect(rafflePages(raffle({ parts: ['lot'], lotItems: [{ id: 'x', name: '  ', detail: 'a' }] }))[0].items).toEqual([]);
  });

  it('textos: premio, precio, números y regla del sorteo', () => {
    const t = raffleTexts(raffle());
    expect(t.prize).toBe('400 €');
    expect(t.price).toBe('2 €');
    expect(t.numbers).toBe('5 números correlativos');
    expect(t.sample.map(Number).every((n, i, a) => i === 0 || n === a[i - 1] + 1)).toBe(true);
    expect(t.rule).toBe('Juegas con las 3 últimas cifras del Sorteo del Niño');
    expect(t.date).toBe('6 de enero');
    expect(t.sample).toHaveLength(5);
    expect(t.sample.every((n) => /^\d{3}$/.test(n))).toBe(true);
    expect(raffleTexts(raffle({ price: 2.5, prizeValue: null, digits: 1 }))).toMatchObject({ price: '2,50 €', prize: null, digits: 'la última cifra' });
  });

  it('deja de mostrarse en las pantallas al día siguiente del sorteo (hora de Madrid)', () => {
    const data = { content: createSeedContent(), media: {}, events: [] };
    const r = raffle();
    expect(raffleFinished(r, new Date('2027-01-06T22:30:00Z'))).toBe(false); // 23:30 del día 6 en Madrid
    expect(raffleFinished(r, new Date('2027-01-06T23:30:00Z'))).toBe(true); // 00:30 del día 7
    expect(sceneSteps(r, data, new Date('2026-12-20T12:00:00Z'))).toBe(4);
    expect(sceneSteps(r, data, new Date('2027-01-08T12:00:00Z'))).toBe(0);
    expect(sceneSteps(raffle({ autoHide: false }), data, new Date('2027-01-08T12:00:00Z'))).toBe(4);
  });

  it('las plantillas de historia y publicación generan diseños válidos con los datos del sorteo', () => {
    const content = createSeedContent();
    const ctx = { menus: content.menus, theme: content.campaign.theme, year: 2026, businessName: 'GastroBar Torero', heroAsset: null, photoAsset: null, raffle: raffle({ lotItems: items(10) }) };
    for (const id of ['sorteo-historia', 'sorteo-post', 'sorteo-lote']) {
      const d = createDesignFromTemplate(findTemplate(id)!, ctx, { id: `d-${id}`, now: '2026-12-04T00:00:00.000Z' });
      const ok = designSchema.safeParse(d);
      expect(ok.success, `${id}: ${ok.success ? '' : JSON.stringify(ok.error.issues.slice(0, 2))}`).toBe(true);
      const texts = d.elements.flatMap((e) => (e.type === 'text' ? [e.text] : []));
      expect(texts.join(' ')).toContain('El Baúl de Navidad');
      if (id !== 'sorteo-lote') expect(texts.join(' ')).toContain('400 €');
      else expect(texts).toContain('Producto 10');
    }
    // Sin sorteo guardado, se usan los datos iniciales.
    const d = createDesignFromTemplate(findTemplate('sorteo-post')!, { ...ctx, raffle: null }, { id: 'd-x', now: '' });
    expect(d.elements.some((e) => e.type === 'text' && e.text.includes('2 € la participación'))).toBe(true);
  });
});

/** Editor del sorteo (Baúl de Navidad): datos, diapositivas, contenido del lote, estilo y redes. */
import { useEffect, useId, useState } from 'react';
import type { Draft } from 'immer';
import { newId } from '../../../shared/ids.ts';
import { RAFFLE_MOOD_LABEL, RAFFLE_MOODS, RAFFLE_PART_LABEL, RAFFLE_PARTS, type RafflePart, type Scene } from '../../../shared/signage.ts';
import { rafflePages, raffleFinished, type RaffleScene } from '../../../shared/raffle.ts';
import { Card, TextArea, TextField, Toggle } from '../ui.tsx';
import { ImagePicker } from '../media.tsx';
import { navigate } from '../router.ts';
import { fmtDuration, NumberField } from './helpers.tsx';
import { DateField } from './Scenes.tsx';
import { useSignage } from './state.tsx';

const PAGE_LABEL: Record<RafflePart | 'single', string> = { ...RAFFLE_PART_LABEL, single: 'Todo en una' };

/** Importe en euros con decimales; vacío = no se muestra. */
function EuroField({ label, value, onChange, hint }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string }) {
  const id = useId();
  const [text, setText] = useState(value === null ? '' : String(value).replace('.', ','));
  useEffect(() => {
    const n = text.trim() === '' ? null : Number(text.replace(',', '.'));
    if (n !== value && !(n === null && value === null)) setText(value === null ? '' : String(value).replace('.', ','));
    // Solo se sincroniza cuando cambia el valor desde fuera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="input-affix">
        <input
          id={id}
          className="input"
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            const v = e.target.value.replace(/[^\d.,]/g, '');
            setText(v);
            if (v.trim() === '') return onChange(null);
            const n = Number(v.replace(',', '.'));
            if (Number.isFinite(n) && n >= 0 && n <= 100000) onChange(Math.round(n * 100) / 100);
          }}
        />
        <span className="input-affix__suffix">€</span>
      </div>
      {hint && <p className="field__hint">{hint}</p>}
    </div>
  );
}

export function RaffleEditor({ scene, set, previewStep, onPreviewStep }: { scene: RaffleScene; set: (fn: (s: Draft<Scene>) => void) => void; previewStep: number | null; onPreviewStep: (n: number | null) => void }) {
  const { dirty, save } = useSignage();
  const r = (fn: (s: Draft<RaffleScene>) => void) => set((s) => void (s.type === 'raffle' && fn(s as Draft<RaffleScene>)));
  const pages = rafflePages(scene);
  const finished = raffleFinished(scene, new Date());

  const togglePart = (p: RafflePart, on: boolean) =>
    r((s) => {
      const cur = s.parts.filter((x) => x !== p);
      if (on) {
        // Respeta el orden natural de las partes.
        s.parts = RAFFLE_PARTS.filter((x) => x === p || cur.includes(x));
      } else if (cur.length) s.parts = cur;
    });
  const movePart = (i: number, d: -1 | 1) =>
    r((s) => {
      const j = i + d;
      if (j < 0 || j >= s.parts.length) return;
      [s.parts[i], s.parts[j]] = [s.parts[j], s.parts[i]];
    });
  const moveItem = (i: number, d: -1 | 1) =>
    r((s) => {
      const j = i + d;
      if (j < 0 || j >= s.lotItems.length) return;
      [s.lotItems[i], s.lotItems[j]] = [s.lotItems[j], s.lotItems[i]];
    });

  const toStudio = async (template: string) => {
    if (dirty && !(await save())) return;
    navigate(`#/estudio/nuevo?t=${template}&r=${encodeURIComponent(scene.id)}`);
  };

  return (
    <>
      <Card title="Sorteo" description="Estos datos se usan en las pantallas y en las plantillas de historia y publicación.">
        <TextField label="Antetítulo" value={scene.eyebrow} max={80} onChange={(v) => r((s) => void (s.eyebrow = v))} hint="Por ejemplo: «Gran sorteo de Navidad»." />
        <TextField label="Título" value={scene.title} max={80} onChange={(v) => r((s) => void (s.title = v))} />
        <div className="grid-2">
          <EuroField label="Premio valorado en" value={scene.prizeValue} onChange={(v) => r((s) => void (s.prizeValue = v))} hint="Vacío = no se muestra." />
          <EuroField label="Precio de cada participación" value={scene.price} onChange={(v) => r((s) => void (s.price = v))} hint="Vacío = no se muestra." />
          <NumberField label="Números por participación" value={scene.numbersPerEntry} min={1} max={20} onChange={(v) => r((s) => void (s.numbersPerEntry = v))} />
          <NumberField label="Cifras que juegan" value={scene.digits} min={1} max={5} onChange={(v) => r((s) => void (s.digits = v))} hint="3 = las tres últimas cifras del número premiado." />
          <TextField label="Sorteo de referencia" value={scene.drawName} max={80} onChange={(v) => r((s) => void (s.drawName = v))} />
          <DateField label="Fecha del sorteo" value={scene.drawDate} onChange={(v) => r((s) => void (s.drawDate = v))} />
        </div>
        <Toggle
          label="Dejar de mostrarlo en las pantallas después del sorteo"
          checked={scene.autoHide}
          onChange={(v) => r((s) => void (s.autoHide = v))}
          hint={finished ? 'El sorteo ya pasó: las pantallas lo están saltando.' : 'Al día siguiente de la fecha del sorteo, la escena se salta sola.'}
        />
        <TextField label="Llamada a la acción" value={scene.cta} max={160} onChange={(v) => r((s) => void (s.cta = v))} hint="Por ejemplo: «Pide tus números en barra»." />
        <TextArea label="Letra pequeña (opcional)" value={scene.legal} max={300} rows={2} onChange={(v) => r((s) => void (s.legal = v))} hint="Por ejemplo, dónde consultar las bases. Vacío = no se muestra." />
      </Card>

      <Card title="Diapositivas" description="Muestra el sorteo en una sola diapositiva o repártelo en varias, cada una con su animación.">
        <div className="chips" role="radiogroup" aria-label="Formato">
          {(['split', 'single'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={scene.layout === l} className={`chip ${scene.layout === l ? 'is-on' : ''}`} onClick={() => r((s) => void (s.layout = l))}>
              {l === 'single' ? 'Una sola diapositiva' : 'Varias diapositivas'}
            </button>
          ))}
        </div>
        {scene.layout === 'split' && (
          <>
            <ul className="rparts" aria-label="Diapositivas y orden">
              {scene.parts.map((p, i) => (
                <li key={p}>
                  <span className="rparts__n">{i + 1}</span>
                  <span className="rparts__name">{RAFFLE_PART_LABEL[p]}</span>
                  <button type="button" className="abtn abtn--text abtn--small" aria-label={`Subir ${RAFFLE_PART_LABEL[p]}`} disabled={i === 0} onClick={() => movePart(i, -1)}>
                    ↑
                  </button>
                  <button type="button" className="abtn abtn--text abtn--small" aria-label={`Bajar ${RAFFLE_PART_LABEL[p]}`} disabled={i === scene.parts.length - 1} onClick={() => movePart(i, 1)}>
                    ↓
                  </button>
                  <button type="button" className="abtn abtn--text abtn--small danger" disabled={scene.parts.length === 1} onClick={() => togglePart(p, false)}>
                    Quitar
                  </button>
                </li>
              ))}
            </ul>
            {RAFFLE_PARTS.some((p) => !scene.parts.includes(p)) && (
              <div className="chips">
                {RAFFLE_PARTS.filter((p) => !scene.parts.includes(p)).map((p) => (
                  <button key={p} type="button" className="chip" onClick={() => togglePart(p, true)}>
                    + {RAFFLE_PART_LABEL[p]}
                  </button>
                ))}
              </div>
            )}
            <NumberField
              label="Productos por diapositiva del lote"
              value={scene.lotPerSlide}
              min={3}
              max={12}
              onChange={(v) => r((s) => void (s.lotPerSlide = v))}
              hint="Si el lote tiene más productos, se reparten en varias diapositivas."
            />
          </>
        )}
        <p className="field__hint">
          Ahora: <strong>{pages.length} {pages.length === 1 ? 'diapositiva' : 'diapositivas'}</strong> de {fmtDuration(scene.duration)} · {fmtDuration(scene.duration * pages.length)} en total.
        </p>
        <div className="chips" role="group" aria-label="Diapositiva de la vista previa">
          <button type="button" className={`chip ${previewStep === null ? 'is-on' : ''}`} aria-pressed={previewStep === null} onClick={() => onPreviewStep(null)}>
            Vista previa automática
          </button>
          {pages.length > 1 &&
            pages.map((p, i) => (
              <button key={i} type="button" className={`chip ${previewStep === i ? 'is-on' : ''}`} aria-pressed={previewStep === i} onClick={() => onPreviewStep(i)}>
                {i + 1}. {PAGE_LABEL[p.kind]}
                {p.parts > 1 ? ` (${p.part}/${p.parts})` : ''}
              </button>
            ))}
        </div>
      </Card>

      <Card title="Contenido del lote" description="Mientras no añadas productos, las pantallas muestran «Contenido por desvelar». Puedes completarlo cuando lo tengas.">
        <TextArea label="Presentación del lote" value={scene.lotIntro} max={240} rows={2} onChange={(v) => r((s) => void (s.lotIntro = v))} />
        {scene.lotItems.length > 0 && (
          <ol className="rlotedit">
            {scene.lotItems.map((it, i) => (
              <li key={it.id}>
                <div className="grid-2">
                  <TextField label={`Producto ${i + 1}`} value={it.name} max={100} onChange={(v) => r((s) => void (s.lotItems[i].name = v))} />
                  <TextField label="Detalle (opcional)" value={it.detail} max={140} onChange={(v) => r((s) => void (s.lotItems[i].detail = v))} hint="Marca, formato, origen…" />
                </div>
                <div className="sscene__actions">
                  <button type="button" className="abtn abtn--text abtn--small" disabled={i === 0} onClick={() => moveItem(i, -1)} aria-label={`Subir producto ${i + 1}`}>
                    ↑ Subir
                  </button>
                  <button type="button" className="abtn abtn--text abtn--small" disabled={i === scene.lotItems.length - 1} onClick={() => moveItem(i, 1)} aria-label={`Bajar producto ${i + 1}`}>
                    ↓ Bajar
                  </button>
                  <button type="button" className="abtn abtn--text abtn--small danger" onClick={() => r((s) => void s.lotItems.splice(i, 1))}>
                    Quitar
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
        <button
          type="button"
          className="abtn abtn--ghost abtn--small"
          disabled={scene.lotItems.length >= 40}
          onClick={() => r((s) => void s.lotItems.push({ id: newId('producto'), name: '', detail: '' }))}
        >
          + Añadir producto
        </button>
        <ImagePicker
          label="Foto del baúl (opcional)"
          value={scene.photo}
          nullable
          onChange={(v) => r((s) => void (s.photo = v))}
        />
        <p className="field__hint">Sin foto se muestra un baúl dorado ilustrado que se abre y desprende luz. Con foto, aparece enmarcada en un arco dorado.</p>
      </Card>

      <Card title="Estilo">
        <div className="chips" role="radiogroup" aria-label="Paleta">
          {RAFFLE_MOODS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={scene.mood === m} className={`chip ${scene.mood === m ? 'is-on' : ''}`} onClick={() => r((s) => void (s.mood = m))}>
              {RAFFLE_MOOD_LABEL[m]}
            </button>
          ))}
        </div>
        <Toggle label="Mostrar logotipo" checked={scene.showLogo} onChange={(v) => r((s) => void (s.showLogo = v))} />
      </Card>

      <Card title="Redes sociales" description="Crea una historia o una publicación con estos mismos datos en el Estudio Creativo. Allí puedes retocarla y descargarla en PNG o JPG.">
        <div className="sscene__actions">
          <button type="button" className="abtn abtn--primary abtn--small" onClick={() => void toStudio('sorteo-historia')}>
            Crear historia 9:16
          </button>
          <button type="button" className="abtn abtn--ghost abtn--small" onClick={() => void toStudio('sorteo-post')}>
            Crear publicación 4:5
          </button>
          <button type="button" className="abtn abtn--ghost abtn--small" onClick={() => void toStudio('sorteo-lote')}>
            Publicación 4:5 del lote
          </button>
        </div>
        {dirty && <p className="field__hint">Se guardarán antes los cambios pendientes.</p>}
      </Card>
    </>
  );
}

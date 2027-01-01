/**
 * Control del espectáculo de Nochevieja (/admin/pantallas/nochevieja).
 *
 * Arriba, la mesa de control: lo que ven ahora las televisiones (PROGRAMA), la escena preparada
 * (VISTA PREVIA) y los botones grandes. Las órdenes se aplican al instante en el servidor y las
 * televisiones las recogen en ~2 s sin recargar. Debajo, la configuración (con «Guardar»).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { produce, type Draft } from 'immer';
import {
  chimeAtMs,
  DEFAULT_COW_TEXT,
  MASCOT_NEXT,
  mediaKindOf,
  parseYouTube,
  resolveShow,
  SHOW_SCENE_LABEL,
  SHOW_SCENES,
  showConfigSchema,
  SOL_MODE_LABEL,
  SOL_MODES,
  splitCountdown,
  VIDEO_MAX_BYTES,
  type ShowChannel,
  type ShowCommand,
  type ShowConfig,
  type ShowLive,
  type ShowScene,
  type ShowVideo,
} from '../../../shared/show.ts';
import { formatIssues } from '../../../shared/schema.ts';
import { isOnline, TZ } from '../../../shared/signage.ts';
import { ShowStage } from '../../screen/show/ShowStage.tsx';
import { adminApi, HttpError, type ShowState } from '../api.ts';
import { ImagePicker } from '../media.tsx';
import { Badge, Card, Select, TextArea, TextField, Toggle, useConfirm, useToast } from '../ui.tsx';
import { AUDIO_CUES, MASCOT_VIDEO } from '../../../shared/show-assets.ts';
import { ago, NumberField } from './helpers.tsx';
import { PartyEditor } from './Scenes.tsx';
import { useSignage } from './state.tsx';
import { AudioControl } from './AudioControl.tsx';
import { audioStation } from '../audio/station.ts';
import { uploadChunked } from './upload.ts';

const SCENE_ICON: Record<ShowScene, string> = { cow: '🐮', mascot: '🐂', countdown: '⏱', sol: '🔔', newyear: '🎆', party: '✨' };
const SCENE_HINT: Record<ShowScene, string> = {
  cow: 'Precampanadas: foto de la vaca, eslogan y mensaje animado.',
  mascot: 'Vídeo de la mascota en las teles (en silencio) con su voz por el equipo del DJ.',
  countdown: 'Reloj de lujo sincronizado hasta las campanadas.',
  sol: 'Emisión de la Puerta del Sol con escena propia de respaldo.',
  newyear: 'Fuegos, confeti y luces. Después, modo fiesta.',
  party: 'Láseres, focos y ecualizador para toda la noche.',
};

const fmtMadrid = (ms: number, withDate = false) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', ...(withDate ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : {}) }).format(ms);
const pad = (n: number) => String(n).padStart(2, '0');

/* ---------------- estado ---------------- */
function useShowState() {
  const toast = useToast();
  const [state, setState] = useState<{ config: ShowConfig; revision: number; live: ShowLive; test: ShowLive; videos: ShowVideo[]; audioStations: ShowState['audioStations'] } | null>(null);
  const [draft, setDraft] = useState<ShowConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const offset = useRef(0);
  const dirtyRef = useRef(false);
  const dirty = !!state && !!draft && JSON.stringify(state.config) !== JSON.stringify(draft);
  useEffect(() => {
    dirtyRef.current = dirty;
  });

  const load = useCallback(async (full: boolean) => {
    try {
      const t0 = Date.now();
      const s = await adminApi.show();
      const t1 = Date.now();
      offset.current = s.serverTime - (t0 + t1) / 2;
      setState((prev) => {
        if (full || !prev || (!dirtyRef.current && prev.revision !== s.revision)) setDraft(s.config);
        return { config: s.config, revision: s.revision, live: s.live, test: s.test, videos: s.videos, audioStations: s.audioStations ?? { live: [], test: [] } };
      });
      setError(null);
      setOnline(true);
    } catch (e) {
      if (full) setError(e instanceof HttpError ? e.message : 'No se pudo cargar el espectáculo.');
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    const id = window.setInterval(() => !document.hidden && void load(false), 2500);
    return () => clearInterval(id);
  }, [load]);

  const issues = useMemo(() => {
    if (!draft) return [];
    const r = showConfigSchema.safeParse(draft);
    return r.success ? [] : formatIssues(r.error);
  }, [draft]);

  const update = useCallback((fn: (d: Draft<ShowConfig>) => void) => setDraft((c) => (c ? produce(c, fn) : c)), []);

  const save = useCallback(async () => {
    if (!draft || !state) return false;
    if (issues.length) {
      toast.show({ kind: 'error', title: 'Revisa los datos', text: issues[0].message });
      return false;
    }
    setSaving(true);
    try {
      const r = await adminApi.saveShow(draft, state.revision);
      setState({ ...state, config: draft, revision: r.revision });
      toast.show({ kind: 'success', title: 'Espectáculo guardado', text: 'Las televisiones lo recibirán en unos segundos.' });
      // Las grabaciones propias que se acaban de sustituir (o quitar) ya no las usa nada: se borran.
      const inUse = (c: ShowConfig) => new Set(AUDIO_CUES.map((cue) => c.audio.cues[cue].mediaId).filter((x): x is string => !!x));
      const now = inUse(draft);
      const orphans = [...inUse(state.config)].filter((id) => !now.has(id));
      if (orphans.length) {
        // El servidor no deja borrar nada que siga en uso (409): en ese caso, simplemente se conserva.
        await Promise.all(orphans.map((id) => adminApi.deleteVideo(id).catch(() => undefined)));
        void load(false);
      }
      return true;
    } catch (e) {
      toast.show({ kind: 'error', title: 'No se pudo guardar', text: (e as Error).message });
      return false;
    } finally {
      setSaving(false);
    }
  }, [draft, state, issues, toast, load]);

  const send = useCallback(
    async (channel: ShowChannel, cmd: ShowCommand, okText: string) => {
      setBusy(true);
      try {
        const r = await adminApi.showCommand(channel, cmd);
        setState((s) => (s ? { ...s, [channel]: r.live } : s));
        toast.show({ kind: 'success', title: okText, text: channel === 'live' ? 'Las televisiones cambian en unos 2 segundos.' : 'Solo en las pantallas de prueba (/pantalla?canal=prueba).' });
        return true;
      } catch (e) {
        toast.show({ kind: 'error', title: 'No se pudo enviar', text: (e as Error).message });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );

  /**
   * Interruptor general del módulo. Al desactivarlo se detiene todo (teles y sonido del DJ, en directo y en prueba)
   * y las televisiones vuelven a su programación habitual. Solo cambia `enabled`: no guarda otros cambios pendientes.
   */
  const setModule = useCallback(
    async (enabled: boolean) => {
      if (!state) return false;
      setBusy(true);
      try {
        if (!enabled) {
          for (const ch of ['live', 'test'] as const) {
            const r = await adminApi.showCommand(ch, { action: 'stop' });
            setState((s) => (s ? { ...s, [ch]: r.live } : s));
          }
        }
        const fresh = await adminApi.show();
        const config = { ...fresh.config, enabled };
        const r = await adminApi.saveShow(config, fresh.revision);
        setState((s) => (s ? { ...s, config, revision: r.revision } : s));
        setDraft((d) => (d ? { ...d, enabled } : d));
        toast.show({
          kind: 'success',
          title: enabled ? 'Módulo de Nochevieja activado' : 'Módulo de Nochevieja desactivado',
          text: enabled ? 'Ya puedes usar el espectáculo. Las teles siguen con su programación hasta que pulses una escena.' : 'Las televisiones vuelven a su programación habitual en unos segundos.',
        });
        return true;
      } catch (e) {
        toast.show({ kind: 'error', title: 'No se pudo cambiar el módulo', text: (e as Error).message });
        void load(true);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [state, toast, load],
  );

  const now = useCallback(() => Date.now() + offset.current, []);
  return { now, setModule, state, draft, error, saving, busy, online, dirty, issues, update, save, send, reload: () => load(true), refresh: () => load(false), discard: () => state && setDraft(state.config), offset };
}

export type ShowStateApi = ReturnType<typeof useShowState>;

function useTick(ms = 250) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const id = window.setInterval(force, ms);
    return () => clearInterval(id);
  }, [ms]);
}

/* ---------------- vista previa escalada ---------------- */
function ShowPreview({ config, live, nowRef, label, data }: { config: ShowConfig; live: ShowLive | null; nowRef: () => number; label: string; data: ReturnType<typeof useSignage>['data'] }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / 1920));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useTick(500);
  const resolved = live ? resolveShow(config, live, nowRef()) : null;
  return (
    <div className="nvc-preview" ref={box} role="img" aria-label={label}>
      {resolved?.on ? (
        <div className="nvc-preview__stage" style={{ transform: `scale(${scale})` }}>
          <ShowStage config={config} resolved={resolved} now={nowRef} data={data} videoUrl={null} solFallback={live?.solFallback ?? false} quality="low" audio={false} preview />
        </div>
      ) : (
        <div className="nvc-preview__off">
          <strong>Programación normal</strong>
          <span>Las televisiones muestran sus escenas habituales.</span>
        </div>
      )}
    </div>
  );
}

/* ---------------- panel ---------------- */
export function ShowControl() {
  const st = useShowState();
  const { data, screens, config: signageConfig } = useSignage();
  const confirm = useConfirm();
  // Si este ordenador ya es la salida de sonido del DJ, el panel abre en su mismo canal.
  const [channel, setChannel] = useState<ShowChannel>(() => (audioStation.getSnapshot().active ? audioStation.getSnapshot().channel : 'live'));
  useEffect(() => audioStation.setChannel(channel), [channel]);
  // En el ordenador del DJ, cambiar de canal corta su sonido: se pide confirmación si suena algo (o va a sonar en < 1 min).
  const switchChannel = async (next: ShowChannel) => {
    if (next === channel) return;
    const snap = audioStation.getSnapshot();
    if (snap.active && snap.channel !== next && audioStation.isBusy(60_000)) {
      const ok = await confirm({
        title: `¿Cambiar a ${next === 'live' ? 'EN DIRECTO' : 'MODO PRUEBA'}?`,
        text: `Este ordenador es la salida de sonido del DJ y está sonando (o va a sonar en menos de un minuto) una pista de ${channel === 'live' ? 'EN DIRECTO' : 'MODO PRUEBA'}. Si cambias de canal, el sonido del DJ se cortará y este ordenador pasará a seguir ${next === 'live' ? 'EN DIRECTO' : 'MODO PRUEBA'}.`,
        confirmLabel: 'Cambiar y cortar el sonido',
        danger: true,
      });
      if (!ok) return;
    }
    setChannel(next);
  };
  const [selected, setSelected] = useState<ShowScene>('cow');
  const [previewAt, setPreviewAt] = useState(() => Date.now());
  const [manualSeconds, setManualSeconds] = useState(30);
  useTick(500);
  const nowRef = st.now;

  if (st.error && !st.state) {
    return (
      <Card tone="danger">
        <p>{st.error}</p>
        <button type="button" className="abtn abtn--primary" onClick={() => void st.reload()}>
          Reintentar
        </button>
      </Card>
    );
  }
  if (!st.state || !st.draft) return <p className="muted">Cargando el espectáculo de Nochevieja…</p>;

  const { config } = st.state;
  const draft = st.draft;

  if (config.enabled === false) {
    return (
      <div className="nvc nvc--disabled">
        <Card>
          <p className="nvc-head__eyebrow">Nochevieja · Módulo desactivado</p>
          <h1 className="nvc-head__title">El módulo de Nochevieja está desactivado</h1>
          <p>
            Las televisiones muestran su programación habitual (Programaciones y Escenas). No se enciende nada de Nochevieja: ni el espectáculo, ni el
            piloto automático, ni el sonido del ordenador del DJ. La configuración se conserva para la próxima vez.
          </p>
          <button type="button" className="abtn abtn--primary" disabled={st.busy} onClick={() => void st.setModule(true)}>
            Activar el módulo de Nochevieja
          </button>
        </Card>
      </div>
    );
  }

  const live = st.state[channel];
  const now = nowRef();
  const resolved = resolveShow(config, live, now);
  const cd = resolved.countdown;
  const cdParts = splitCountdown(cd.remainingMs);
  const chimeAt = chimeAtMs(config);
  const previewLive: ShowLive = { ...live, active: true, scene: selected, sceneAt: new Date(previewAt + st.offset.current).toISOString() };
  const isLive = channel === 'live';
  const target = isLive ? 'todas las teles' : 'las pantallas de prueba';
  const go = (cmd: ShowCommand, ok: string) => void st.send(channel, cmd, ok);
  const paired = screens;
  const acked = paired.filter((s) => s.status && s.status.showSeq === live.seq).length;

  return (
    <div className={`nvc ${isLive ? 'is-live' : 'is-test'}`}>
      <header className="nvc-head">
        <div>
          <p className="nvc-head__eyebrow">Nochevieja 2026 · Control del espectáculo</p>
          <h1 className="nvc-head__title">{resolved.on ? `En pantalla: ${SHOW_SCENE_LABEL[resolved.scene]}` : 'Espectáculo apagado'}</h1>
          <p className="nvc-head__sub">
            {resolved.on ? (resolved.source === 'autopilot' ? 'Encendido por el piloto automático.' : `Orden enviada ${ago(live.updatedAt, now)}${live.updatedBy ? ` por ${live.updatedBy}` : ''}.`) : 'Las televisiones muestran su programación habitual.'}{' '}
            {!st.online && <strong className="nvc-warn">Sin conexión con el servidor: reintentando…</strong>}
          </p>
        </div>
        <button
          type="button"
          className="abtn abtn--small nvc-module-off"
          disabled={st.busy}
          onClick={async () => {
            if (
              await confirm({
                title: '¿Desactivar el módulo de Nochevieja?',
                text: 'Se detiene todo (teles y sonido del DJ, en directo y en prueba) y las televisiones vuelven a su programación habitual. La configuración se conserva y puedes volver a activarlo cuando quieras.',
                confirmLabel: 'Desactivar módulo',
                danger: true,
              })
            )
              void st.setModule(false);
          }}
        >
          Desactivar módulo
        </button>
        <div className="nvc-channel" role="radiogroup" aria-label="Destino de las órdenes">
          <button type="button" role="radio" aria-checked={isLive} className={isLive ? 'is-on' : ''} onClick={() => void switchChannel('live')}>
            <strong>EN DIRECTO</strong>
            <span>Todas las teles</span>
          </button>
          <button type="button" role="radio" aria-checked={!isLive} className={!isLive ? 'is-on' : ''} onClick={() => void switchChannel('test')}>
            <strong>MODO PRUEBA</strong>
            <span>/pantalla?canal=prueba</span>
          </button>
        </div>
      </header>

      <section className="nvc-desk">
        <div className="nvc-monitor nvc-monitor--program">
          <p className="nvc-monitor__label">
            <span className={`nvc-dot ${resolved.on ? 'is-on' : ''}`} /> PROGRAMA · lo que ven {target}
          </p>
          <ShowPreview config={config} live={live} nowRef={nowRef} data={data} label="Lo que se ve ahora en las televisiones" />
        </div>
        <div className="nvc-monitor nvc-monitor--preview">
          <p className="nvc-monitor__label">
            VISTA PREVIA · {SHOW_SCENE_LABEL[selected]}
            <button type="button" className="abtn abtn--text abtn--small" onClick={() => setPreviewAt(Date.now())}>
              ↻ Repetir
            </button>
          </p>
          <ShowPreview key={`${selected}-${previewAt}`} config={draft} live={previewLive} nowRef={nowRef} data={data} label={`Vista previa: ${SHOW_SCENE_LABEL[selected]}`} />
          <div className="nvc-scenes" role="radiogroup" aria-label="Escena preparada">
            {SHOW_SCENES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={selected === s}
                className={`nvc-scene ${selected === s ? 'is-on' : ''} ${resolved.on && resolved.scene === s ? 'is-air' : ''}`}
                onClick={() => {
                  setSelected(s);
                  setPreviewAt(Date.now());
                }}
                title={SCENE_HINT[s]}
              >
                <span aria-hidden="true">{SCENE_ICON[s]}</span>
                {SHOW_SCENE_LABEL[s]}
              </button>
            ))}
          </div>
          <button type="button" className="nvc-big nvc-big--send" disabled={st.busy} onClick={() => go({ action: 'scene', scene: selected }, `«${SHOW_SCENE_LABEL[selected]}» enviada`)}>
            {isLive ? 'ENVIAR A TODAS LAS TELES' : 'ENVIAR A LAS PANTALLAS DE PRUEBA'}
          </button>
          {st.dirty && <p className="nvc-note">La vista previa usa los cambios sin guardar. Guarda la configuración para que las teles los reciban.</p>}
        </div>
      </section>

      <section className="nvc-actions" aria-label="Acciones rápidas">
        <button type="button" className="nvc-big nvc-big--gold" disabled={st.busy} onClick={() => go({ action: 'start' }, 'Espectáculo iniciado')}>
          <span>🐮</span>INICIAR ESPECTÁCULO<small>Precampanadas con la vaca</small>
        </button>
        <button
          type="button"
          className="nvc-big nvc-big--mascot"
          disabled={st.busy}
          onClick={() => go({ action: 'scene', scene: 'mascot' }, config.audio.output === 'dj' ? 'Mascota: vídeo en las teles y voz por el DJ' : 'Mascota en las teles (con su sonido)')}
        >
          <span>🐂</span>PRESENTAR MASCOTA<small>{config.audio.output === 'dj' ? 'Vídeo en las teles + voz por el DJ' : 'Vídeo con sonido en las teles'}</small>
        </button>
        <button type="button" className="nvc-big" disabled={st.busy} onClick={() => go({ action: 'cd-target' }, 'Cuenta atrás iniciada')}>
          <span>⏱</span>INICIAR CUENTA ATRÁS<small>Hasta las {config.chimeTime}</small>
        </button>
        <button type="button" className="nvc-big nvc-big--red" disabled={st.busy} onClick={() => go({ action: 'scene', scene: 'sol' }, 'Puerta del Sol en pantalla')}>
          <span>🔔</span>INICIAR CAMPANADAS<small>{SOL_MODE_LABEL[config.sol.mode]}</small>
        </button>
        <button type="button" className="nvc-big" disabled={st.busy} onClick={() => go({ action: 'celebrate' }, '¡Feliz Año Nuevo!')}>
          <span>🎆</span>¡FELIZ AÑO NUEVO!<small>Celebración ahora</small>
        </button>
        <button type="button" className="nvc-big nvc-big--club" disabled={st.busy} onClick={() => go({ action: 'party' }, 'Modo fiesta')}>
          <span>✨</span>MODO FIESTA<small>Toda la noche</small>
        </button>
        <button
          type="button"
          className="nvc-big nvc-big--stop"
          disabled={st.busy}
          onClick={async () => {
            if (await confirm({ title: '¿Detener todo?', text: `${isLive ? 'Las televisiones' : 'Las pantallas de prueba'} vuelven a su programación habitual.`, confirmLabel: 'Detener todo', danger: true })) go({ action: 'stop' }, 'Espectáculo detenido');
          }}
        >
          <span>■</span>DETENER TODO<small>Volver a la programación</small>
        </button>
      </section>

      <AudioControl st={st} channel={channel} />

      <section className="nvc-row">
        <Card title="Cuenta atrás" description={`Campanadas: ${fmtMadrid(chimeAt, true)} (hora de Madrid). Hora del servidor ahora: ${fmtMadrid(now)}.`}>
          <p className={`nvc-cd ${cd.running ? '' : 'is-paused'}`} aria-live="off">
            {cd.remainingMs <= 0 && cd.running ? '00:00:00' : `${cdParts.days ? `${cdParts.days} d ` : ''}${pad(cdParts.h)}:${pad(cdParts.m)}:${pad(cdParts.s)}`}
            <small>{cd.mode === 'target' ? 'hacia la hora oficial' : cd.running ? 'cuenta atrás manual' : 'EN PAUSA'}</small>
          </p>
          <div className="nvc-btns">
            <button type="button" className="abtn abtn--primary" disabled={st.busy} onClick={() => go({ action: 'cd-target' }, 'Cuenta atrás hacia la hora oficial')}>
              Hora oficial (automática)
            </button>
            {cd.running ? (
              <button type="button" className="abtn abtn--ghost" disabled={st.busy} onClick={() => go({ action: 'cd-pause' }, 'Cuenta atrás en pausa')}>
                ❚❚ Pausar
              </button>
            ) : (
              <button type="button" className="abtn abtn--ghost" disabled={st.busy} onClick={() => go({ action: 'cd-resume' }, 'Cuenta atrás reanudada')}>
                ▶ Reanudar
              </button>
            )}
            <button type="button" className="abtn abtn--ghost" disabled={st.busy} onClick={() => go({ action: 'cd-target' }, 'Cuenta atrás reiniciada')}>
              ↺ Reiniciar
            </button>
          </div>
          <div className="nvc-manual">
            <NumberField label="Inicio manual (prueba)" value={manualSeconds} min={3} max={86400} onChange={setManualSeconds} suffix="segundos" />
            <button type="button" className="abtn abtn--ghost" disabled={st.busy} onClick={() => go({ action: 'cd-manual', seconds: manualSeconds }, `Cuenta atrás de ${manualSeconds} s`)}>
              Iniciar desde {manualSeconds} s
            </button>
          </div>
          <p className="field__hint">
            Al llegar a cero suenan las 12 campanadas (uvas en pantalla) y {config.celebrateAfterSeconds} s después empieza «¡Feliz Año Nuevo!»; {config.newYearSeconds} s más tarde, modo fiesta. Todo ocurre solo en cada tele aunque se corte internet.
          </p>
        </Card>

        <Card title="Puerta del Sol" description={SOL_MODE_LABEL[config.sol.mode]}>
          <Toggle
            label="Forzar la escena propia de Nochevieja"
            checked={live.solFallback}
            onChange={(v) => go({ action: 'sol-fallback', on: v }, v ? 'Escena propia activada' : 'Volviendo a la emisión')}
            hint="Úsalo si la emisión falla o se corta. Si la emisión no arranca en unos segundos, las teles lo hacen solas."
          />
          <div className="nvc-btns">
            <button type="button" className="abtn abtn--primary" disabled={st.busy} onClick={() => go({ action: 'scene', scene: 'sol' }, 'Vídeo lanzado')}>
              ▶ Lanzar el vídeo seleccionado
            </button>
          </div>
        </Card>

        <Card title={`Televisiones (${paired.length})`} description={paired.length ? `${acked} de ${paired.length} confirman la última orden.` : 'Ninguna tele vinculada: las que abran /pantalla también siguen el espectáculo, pero no informan de su estado.'}>
          <ul className="nvc-tvs">
            {paired.map((s) => {
              const on = isOnline(s.status, signageConfig.settings.heartbeatSeconds);
              const ok = s.status?.showSeq === live.seq;
              return (
                <li key={s.id}>
                  <span className={`nvc-dot ${on ? 'is-on' : 'is-off'}`} />
                  <strong>{s.name}</strong>
                  <Badge tone={!on ? 'danger' : ok ? 'ok' : 'warn'}>{!on ? 'Sin conexión' : ok ? 'Al día' : 'Pendiente'}</Badge>
                  {s.status?.showScene && <span className="muted">{SHOW_SCENE_LABEL[s.status.showScene as ShowScene] ?? s.status.showScene}</span>}
                  {s.status && <span className="muted">{s.status.audio === 'dj-muted' ? '🔇 Silencio (sonido por el DJ)' : s.status.audio ? '🔊 sonido' : '🔇 sin sonido'}</span>}
                  {typeof s.status?.clockMs === 'number' && <span className="muted">reloj ±{s.status.clockMs} ms</span>}
                </li>
              );
            })}
          </ul>
          <p className="field__hint">
            Abrir en una tele: <code>/pantalla</code> (pulsa F para pantalla completa{config.audio.output === 'tv' ? ' y haz un clic para activar el sonido' : ''}). Ensayo: <code>/pantalla?canal=prueba</code>.
            {config.audio.output === 'dj' && ' Las teles están en silencio: el sonido sale por el equipo del DJ.'}
          </p>
        </Card>
      </section>

      <ShowSettings st={st} />
    </div>
  );
}

/* ---------------- configuración ---------------- */
function ShowSettings({ st }: { st: ReturnType<typeof useShowState> }) {
  const draft = st.draft!;
  const u = st.update;
  const yt = parseYouTube(draft.sol.youtube);
  return (
    <section className="nvc-settings">
      <div className={`nvc-savebar ${st.dirty ? 'is-dirty' : ''}`}>
        <span>{st.dirty ? 'Hay cambios sin guardar en la configuración del espectáculo.' : 'Configuración guardada.'}</span>
        {st.issues.length > 0 && <span className="nvc-warn">{st.issues[0].message}</span>}
        <button type="button" className="abtn abtn--ghost" disabled={!st.dirty || st.saving} onClick={st.discard}>
          Descartar
        </button>
        <button type="button" className="abtn abtn--primary" disabled={!st.dirty || st.saving} onClick={() => void st.save()}>
          {st.saving ? 'Guardando…' : 'Guardar configuración'}
        </button>
      </div>

      <div className="nvc-grid">
        <Card title="Fecha y hora de las campanadas" description="Hora oficial de Madrid. Las televisiones sincronizan su reloj con el servidor.">
          <div className="grid-2">
            <label className="field">
              <span className="field__label">Día</span>
              <input className="input" type="date" value={draft.chimeDate} onChange={(e) => e.target.value && u((d) => void (d.chimeDate = e.target.value))} />
            </label>
            <label className="field">
              <span className="field__label">Hora exacta (HH:MM:SS)</span>
              <input
                className="input"
                type="time"
                step={1}
                value={draft.chimeTime}
                onChange={(e) => {
                  const v = e.target.value;
                  if (/^\d{2}:\d{2}$/.test(v)) u((d) => void (d.chimeTime = `${v}:00`));
                  else if (/^\d{2}:\d{2}:\d{2}$/.test(v)) u((d) => void (d.chimeTime = v));
                }}
              />
            </label>
            <NumberField label="Celebración tras la primera campanada" value={draft.celebrateAfterSeconds} min={0} max={300} suffix="s" onChange={(v) => u((d) => void (d.celebrateAfterSeconds = v))} hint="36 s = las 12 campanadas (una cada 3 s)." />
            <NumberField label="Duración de «¡Feliz Año Nuevo!»" value={draft.newYearSeconds} min={10} max={1800} suffix="s" onChange={(v) => u((d) => void (d.newYearSeconds = v))} hint="Después, modo fiesta automáticamente." />
          </div>
          <Toggle
            label="Piloto automático"
            checked={draft.autopilot.enabled}
            onChange={(v) => u((d) => void (d.autopilot.enabled = v))}
            hint="Si nadie ha encendido el espectáculo, las teles pasan solas a la cuenta atrás unos minutos antes (y después a la celebración y al modo fiesta)."
          />
          {draft.autopilot.enabled && <NumberField label="Minutos antes" value={draft.autopilot.minutesBefore} min={1} max={120} suffix="min" onChange={(v) => u((d) => void (d.autopilot.minutesBefore = v))} />}
        </Card>

        <Card title="A · Presentación de la vaca" description="Usa la fotografía original de la vaca (no se genera ninguna imagen). Sin foto, la tele muestra el logotipo en el marco.">
          <ImagePicker label="Foto original de la vaca" value={draft.cow.photo} nullable mode="photo" onChange={(v) => u((d) => void (d.cow.photo = v))} />
          <TextField label="Antetítulo" value={draft.cow.eyebrow} max={60} onChange={(v) => u((d) => void (d.cow.eyebrow = v))} />
          <TextField
            label="Eslogan corporativo"
            value={draft.cow.slogan}
            max={160}
            onChange={(v) => u((d) => void (d.cow.slogan = v))}
            hint="Espacio reservado para vuestro eslogan original. Vacío = no se muestra."
          />
          <TextArea label="Texto animado" value={draft.cow.text} max={500} rows={4} onChange={(v) => u((d) => void (d.cow.text = v))} hint="La última frase se destaca en dorado." />
          {draft.cow.text !== DEFAULT_COW_TEXT && (
            <button type="button" className="abtn abtn--text abtn--small" onClick={() => u((d) => void (d.cow.text = DEFAULT_COW_TEXT))}>
              Restaurar el texto original
            </button>
          )}
          <NumberField label="Pasar sola a la cuenta atrás tras" value={draft.cow.autoNextSeconds} min={0} max={3600} suffix="s" onChange={(v) => u((d) => void (d.cow.autoNextSeconds = v))} hint="0 = se queda hasta que cambies de escena." />
        </Card>

        <Card title="B · Cuenta atrás">
          <TextField label="Título" value={draft.countdown.title} max={80} onChange={(v) => u((d) => void (d.countdown.title = v))} />
          <TextField label="Subtítulo" value={draft.countdown.subtitle} max={120} onChange={(v) => u((d) => void (d.countdown.subtitle = v))} />
          <Toggle label="Mostrar las 12 uvas durante las campanadas" checked={draft.countdown.grapes} onChange={(v) => u((d) => void (d.countdown.grapes = v))} />
          <Toggle
            label="Sonido (tic de los últimos 10 s y campanadas)"
            checked={draft.countdown.sound}
            onChange={(v) => u((d) => void (d.countdown.sound = v))}
            hint={draft.audio.output === 'dj' ? 'Ahora las teles están en silencio: las campanadas suenan por el equipo del DJ (CONTROL DE AUDIO).' : undefined}
          />
        </Card>

        <Card title="C · Puerta del Sol" description="Elige la fuente. Si falla o no permite reproducirse insertada, la tele muestra sola la escena propia (reloj dorado, bola y uvas).">
          <div className="chips" role="radiogroup" aria-label="Fuente">
            {SOL_MODES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={draft.sol.mode === m} className={`chip ${draft.sol.mode === m ? 'is-on' : ''}`} onClick={() => u((d) => void (d.sol.mode = m))}>
                {SOL_MODE_LABEL[m]}
              </button>
            ))}
          </div>
          {draft.sol.mode === 'youtube' && (
            <TextField
              label="Enlace de YouTube"
              value={draft.sol.youtube}
              max={400}
              onChange={(v) => u((d) => void (d.sol.youtube = v.trim()))}
              error={draft.sol.youtube && !yt ? 'Enlace no reconocido. Pega la dirección del vídeo o del directo (youtube.com/watch?v=…, youtu.be/…, youtube.com/live/…).' : undefined}
              hint={
                yt
                  ? `✓ ${yt.kind === 'channel' ? 'Directo actual del canal' : 'Vídeo o directo'} reconocido.`
                  : 'Pega el enlace del directo oficial de las campanadas (por ejemplo, el de la cadena en su canal de YouTube). Solo se reproducen los que el propietario permite insertar.'
              }
            />
          )}
          {draft.sol.mode === 'url' && (
            <TextField label="Enlace directo al vídeo (https)" value={draft.sol.url} max={600} onChange={(v) => u((d) => void (d.sol.url = v.trim()))} hint="Archivo MP4 o WebM accesible públicamente por https." />
          )}
          {draft.sol.mode === 'upload' && <VideoLibrary st={st} />}
          <div className="grid-2">
            <NumberField label="Retraso de la emisión" value={draft.sol.delaySeconds} min={0} max={120} suffix="s" onChange={(v) => u((d) => void (d.sol.delaySeconds = v))} hint="Si la emisión va por detrás del reloj real, retrasa la celebración en esta escena." />
            <NumberField label="Esperar antes de la escena propia" value={draft.sol.fallbackAfterSeconds} min={8} max={120} suffix="s" onChange={(v) => u((d) => void (d.sol.fallbackAfterSeconds = v))} />
          </div>
          <Toggle
            label="Con sonido (si la tele lo permite)"
            checked={draft.sol.sound}
            onChange={(v) => u((d) => void (d.sol.sound = v))}
            hint={
              draft.audio.output === 'dj'
                ? 'Con el sonido por el equipo del DJ, la emisión se ve en silencio en las teles (las campanadas las pone el DJ a la hora oficial + el retraso de la emisión).'
                : 'Si el navegador no deja reproducir con sonido, el vídeo se reproduce en silencio en lugar de quedarse parado.'
            }
          />
          <Toggle label="Cuenta atrás discreta sobre la emisión" checked={draft.sol.overlay} onChange={(v) => u((d) => void (d.sol.overlay = v))} />
        </Card>

        <Card title="D · ¡Feliz Año Nuevo!">
          <TextField label="Título" value={draft.newyear.title} max={60} onChange={(v) => u((d) => void (d.newyear.title = v))} />
          <div className="grid-2">
            <TextField label="Año" value={draft.newyear.year} max={8} onChange={(v) => u((d) => void (d.newyear.year = v))} />
            <TextField label="Subtítulo" value={draft.newyear.subtitle} max={140} onChange={(v) => u((d) => void (d.newyear.subtitle = v))} />
          </div>
          <Toggle
            label="Sonido de fuegos artificiales"
            checked={draft.newyear.sound}
            onChange={(v) => u((d) => void (d.newyear.sound = v))}
            hint={draft.audio.output === 'dj' ? 'Solo con el sonido en las teles. En modo DJ suena la pista «Celebración de Año Nuevo».' : undefined}
          />
        </Card>

        <Card title="Presentación de la mascota" description="Vídeo original de la mascota (16:9, Full HD). En las teles se ve en silencio y su voz suena a la vez por el equipo del DJ.">
          <Select<ShowConfig['mascot']['next']>
            label="Al terminar el vídeo, las teles pasan a"
            value={draft.mascot.next}
            options={MASCOT_NEXT.map((n) => ({ value: n, label: SHOW_SCENE_LABEL[n] }))}
            onChange={(v) => u((d) => void (d.mascot.next = v))}
          />
          <p className="field__hint">
            Duración: {Math.round(MASCOT_VIDEO.durationMs / 1000)} s. Archivo: <code>{MASCOT_VIDEO.src}</code>. Cada tele lo descarga al arrancar para reproducirlo sin cortes.
          </p>
        </Card>
      </div>
      <PartyEditor party={draft.party} onChange={(p) => u((d) => void (d.party = p))} />
    </section>
  );
}

function VideoLibrary({ st }: { st: ReturnType<typeof useShowState> }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [progress, setProgress] = useState<{ name: string; pct: number } | null>(null);
  const videos = (st.state?.videos ?? []).filter((v) => mediaKindOf(v) === 'video');
  const draft = st.draft!;

  const upload = async (file: File) => {
    if (file.size > VIDEO_MAX_BYTES) {
      toast.show({ kind: 'error', title: 'Vídeo demasiado pesado', text: `Máximo ${Math.round(VIDEO_MAX_BYTES / 1e6)} MB. Expórtalo en 1080p (H.264) para reducirlo.` });
      return;
    }
    setProgress({ name: file.name, pct: 0 });
    try {
      const video = await uploadChunked(file, 'video', (pct) => setProgress({ name: file.name, pct }));
      st.update((d) => {
        d.sol.videoId = video.id;
        d.sol.mode = 'upload';
      });
      await st.refresh();
      toast.show({ kind: 'success', title: 'Vídeo subido', text: 'Seleccionado para la Puerta del Sol. Guarda la configuración para enviarlo a las teles.' });
    } catch (e) {
      toast.show({ kind: 'error', title: 'No se pudo subir el vídeo', text: (e as Error).message });
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="nvc-videos">
      {videos.filter((v) => v.complete).length === 0 && <p className="muted">Todavía no hay vídeos subidos.</p>}
      <ul>
        {videos
          .filter((v) => v.complete)
          .map((v) => (
            <li key={v.id} className={draft.sol.videoId === v.id ? 'is-on' : ''}>
              <label>
                <input type="radio" name="nvc-video" checked={draft.sol.videoId === v.id} onChange={() => st.update((d) => void (d.sol.videoId = v.id))} />
                <strong>{v.name}</strong> <span className="muted">{(v.bytes / 1e6).toFixed(1)} MB</span>
              </label>
              <button
                type="button"
                className="abtn abtn--text abtn--small"
                onClick={async () => {
                  if (!(await confirm({ title: `¿Borrar «${v.name}»?`, confirmLabel: 'Borrar', danger: true }))) return;
                  try {
                    await adminApi.deleteVideo(v.id);
                    if (draft.sol.videoId === v.id) st.update((d) => void (d.sol.videoId = null));
                    await st.refresh();
                  } catch (e) {
                    toast.show({ kind: 'error', title: 'No se pudo borrar', text: (e as Error).message });
                  }
                }}
              >
                Borrar
              </button>
            </li>
          ))}
      </ul>
      {progress ? (
        <div className="nvc-progress" role="progressbar" aria-valuenow={progress.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Subiendo ${progress.name}`}>
          <span style={{ width: `${progress.pct}%` }} />
          <em>
            Subiendo {progress.name} · {progress.pct} %
          </em>
        </div>
      ) : (
        <label className="abtn abtn--ghost nvc-upload">
          + Subir vídeo (MP4 o WebM, máx. {Math.round(VIDEO_MAX_BYTES / 1e6)} MB)
          <input
            type="file"
            accept="video/mp4,video/webm"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void upload(f);
            }}
          />
        </label>
      )}
      <p className="field__hint">Cada tele descarga el vídeo completo al encenderse, así se reproduce sin cortes aunque falle internet.</p>
    </div>
  );
}

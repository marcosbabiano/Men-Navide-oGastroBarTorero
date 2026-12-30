/**
 * CONTROL DE AUDIO del espectáculo de Nochevieja.
 *
 * El sonido principal sale por el ordenador conectado con un cable a una entrada de línea de la mesa
 * del DJ (no por los altavoces de las teles). Desde aquí:
 *  - se activa ESTE ordenador como salida de sonido del DJ (elección de la salida, tono de prueba,
 *    prueba con voz, ajuste general y medidor de picos);
 *  - se lanzan las pistas preparadas (con el vídeo de las teles coordinado si se quiere);
 *  - se configura cómo se coordina con las teles (teles en silencio, campanadas y celebración automáticas,
 *    sustituir una pista por una grabación profesional).
 * El panel nunca controla la mesa: el DJ conserva su música, sus micrófonos, sus faders y el volumen general.
 */
import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { planAudio } from '../../../shared/audio-plan.ts';
import { AUDIO_CUES, BUILTIN_AUDIO, CHIMES_TIMING, type AudioCue } from '../../../shared/show-assets.ts';
import {
  AUDIO_CUE_SCENE,
  AUDIO_GAIN_MAX_DB,
  AUDIO_GAIN_MIN_DB,
  AUDIO_MAX_BYTES,
  AUDIO_OUTPUT_LABEL,
  AUDIO_OUTPUTS,
  mediaKindOf,
  resolveShow,
  SHOW_SCENE_LABEL,
  type AudioOutput,
  type ShowChannel,
} from '../../../shared/show.ts';
import { audioStation, type StationSnapshot } from '../audio/station.ts';
import { adminApi } from '../api.ts';
import { Badge, Card, Segmented, Toggle, useConfirm, useToast } from '../ui.tsx';
import { NumberField, Range } from './helpers.tsx';
import type { ShowStateApi } from './ShowControl.tsx';
import { uploadChunked } from './upload.ts';

const pad = (n: number) => String(n).padStart(2, '0');
export const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
};
const fmtDb = (db: number) => (Number.isFinite(db) ? `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(db % 1 ? 1 : 0).replace('.', ',')} dB` : '−∞');

const CUE_BUTTON: Record<AudioCue, { label: string; icon: string }> = {
  welcome: { label: 'Reproducir locución de bienvenida', icon: '🎙' },
  mascot: { label: 'Reproducir presentación de la mascota', icon: '🐂' },
  grapes: { label: 'Reproducir anuncio de preparación de las uvas', icon: '🍇' },
  chimes: { label: 'Reproducir sonido de las campanadas', icon: '🔔' },
  newyear: { label: 'Reproducir celebración de Año Nuevo', icon: '🎆' },
};

export function useStation(): StationSnapshot {
  return useSyncExternalStore(audioStation.subscribe, audioStation.getSnapshot, audioStation.getSnapshot);
}

function useTick(ms: number) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const id = window.setInterval(force, ms);
    return () => clearInterval(id);
  }, [ms]);
}

export function AudioControl({ st, channel }: { st: ShowStateApi; channel: ShowChannel }) {
  const snap = useStation();
  useTick(250);
  const state = st.state!;
  const draft = st.draft!;
  const config = state.config;
  const live = state[channel];
  const now = st.now();
  const resolved = resolveShow(config, live, now);
  const mine = snap.active && snap.channel === channel;
  const durations = { ...Object.fromEntries(AUDIO_CUES.map((c) => [c, BUILTIN_AUDIO[c].durationMs])), ...snap.durations } as Record<AudioCue, number>;

  // Lo que suena (o va a sonar) según el servidor, aunque este ordenador no sea la salida de sonido.
  const plan = planAudio(config, live, resolved, now, new Set(), snap.durations);
  const sounding = plan.filter((p) => p.startAtMs <= now).sort((a, b) => b.startAtMs - a.startAtMs)[0] ?? null;
  const upcoming = plan.filter((p) => p.startAtMs > now).sort((a, b) => a.startAtMs - b.startAtMs)[0] ?? null;

  const stations = state.audioStations[channel] ?? [];
  const myId = (() => {
    try {
      return localStorage.getItem('torero-audio-station-id');
    } catch {
      return null;
    }
  })();
  const others = stations.filter((s) => s.stationId !== myId);
  const activeCount = others.length + (mine ? 1 : 0);
  const djMode = config.audio.output === 'dj';

  const play = (cue: AudioCue) => {
    const scene = AUDIO_CUE_SCENE[cue];
    const link = cue === 'mascot' ? true : draft.audio.cues[cue].linkScene;
    const what = `${BUILTIN_AUDIO[cue].label}${link && scene ? ` + teles: ${SHOW_SCENE_LABEL[scene]}` : ''}`;
    void st.send(channel, { action: 'audio-play', cue, linkScene: link }, `Sonará en ${Math.round(config.audio.leadMs / 1000)} s: ${what}`);
  };

  return (
    <section
      className={`nvc-audio ${mine ? 'is-station' : ''}`}
      aria-labelledby="nvc-audio-title"
      data-testid="audio-station"
      data-active={snap.active ? 'true' : 'false'}
      data-ready={snap.ready ? 'true' : 'false'}
      data-playing={snap.active ? (snap.playing?.cue ?? '') : ''}
    >
      <header className="nvc-audio__head">
        <div>
          <h2 id="nvc-audio-title" className="nvc-audio__title">
            CONTROL DE AUDIO
          </h2>
          <p className="nvc-audio__sub">
            El sonido del espectáculo sale por el <strong>equipo de sonido del DJ</strong>: este panel envía las pistas preparadas a la salida de audio del ordenador conectado a su mesa. El DJ
            conserva siempre su música, sus micrófonos y el volumen general.
          </p>
        </div>
      </header>

      {snap.needsResume && !snap.active && (
        <div className="nvc-audio__resume" role="alert">
          <button type="button" className="nvc-audio__resumebtn" onClick={() => void audioStation.activate(channel)}>
            🔊 Pulsa para reactivar el sonido
            <small>Este ordenador era la salida de sonido del DJ. Tras recargar la página, el navegador necesita un clic para volver a sonar.</small>
          </button>
          <button type="button" className="abtn abtn--text abtn--small" onClick={() => audioStation.dismissResume()}>
            Ahora no
          </button>
        </div>
      )}

      <div className="nvc-audio__status" aria-live="polite">
        <div className={`nvc-pill ${mine ? (snap.ready ? 'is-ok' : 'is-warn') : ''}`}>
          <strong>Este ordenador</strong>
          {mine
            ? snap.ready
              ? `Salida de sonido del DJ · ${snap.deviceId ? snap.deviceLabel : 'salida predeterminada'}`
              : `Cargando pistas… ${snap.loaded}/${snap.total}`
            : snap.active
              ? `Activado en el canal ${snap.channel === 'live' ? 'EN DIRECTO' : 'MODO PRUEBA'}`
              : 'No es la salida de sonido'}
        </div>
        <div className={`nvc-pill ${activeCount === 1 ? 'is-ok' : activeCount > 1 ? 'is-danger' : 'is-warn'}`}>
          <strong>Salida del DJ</strong>
          {activeCount === 0
            ? 'Ningún ordenador activado: las pistas no sonarán'
            : activeCount === 1
              ? mine
                ? 'Este ordenador'
                : `${others[0].name} · ${others[0].device || 'salida predeterminada'}${others[0].ready ? '' : ' (cargando)'}`
              : `¡${activeCount} ordenadores activados! El sonido se duplicaría: deja solo uno`}
        </div>
        <div className={`nvc-pill nvc-pill--now ${sounding ? 'is-on' : ''}`}>
          <strong>Sonando ahora</strong>
          {sounding ? (
            <>
              <span>
                {BUILTIN_AUDIO[sounding.cue].label}
                {sounding.source === 'auto' ? ' (automática)' : ''} {mmss(now - sounding.startAtMs)} / {mmss(durations[sounding.cue])}
              </span>
              <span className="nvc-pill__bar" aria-hidden="true">
                <span style={{ width: `${Math.min(100, ((now - sounding.startAtMs) / durations[sounding.cue]) * 100)}%` }} />
              </span>
            </>
          ) : upcoming && upcoming.startAtMs - now < 15_000 ? (
            <span className="nvc-pill__soon">
              {BUILTIN_AUDIO[upcoming.cue].label}: empieza en {Math.ceil((upcoming.startAtMs - now) / 1000)}…
            </span>
          ) : (
            <span>Nada</span>
          )}
          {sounding && upcoming && upcoming.startAtMs - now < 15_000 && (
            <span className="nvc-pill__soon">
              Después: {BUILTIN_AUDIO[upcoming.cue].label} en {Math.ceil((upcoming.startAtMs - now) / 1000)}…
            </span>
          )}
        </div>
        <div className={`nvc-pill ${djMode ? 'is-ok' : ''}`}>
          <strong>Teles</strong>
          {djMode ? 'En silencio — el sonido sale por el equipo del DJ' : 'Con sonido por sus altavoces'}
        </div>
      </div>

      <div className="nvc-audio__cues" role="group" aria-label="Pistas de audio">
        {AUDIO_CUES.map((cue) => {
          const scene = AUDIO_CUE_SCENE[cue];
          const toggle = cue === 'welcome' || cue === 'grapes' || cue === 'newyear';
          const isOn = sounding?.cue === cue;
          return (
            <div key={cue} className={`nvc-cue ${isOn ? 'is-on' : ''}`}>
              <button type="button" className="nvc-cue__btn" disabled={st.busy} onClick={() => play(cue)}>
                <span className="nvc-cue__icon" aria-hidden="true">
                  {CUE_BUTTON[cue].icon}
                </span>
                {CUE_BUTTON[cue].label}
                <small aria-hidden="true">
                  {mmss(durations[cue])}
                  {draft.audio.cues[cue].mediaId ? ' · grabación propia' : ''}
                </small>
              </button>
              {toggle && scene ? (
                <label className="nvc-cue__link">
                  <input type="checkbox" checked={draft.audio.cues[cue].linkScene} onChange={(e) => st.update((d) => void (d.audio.cues[cue].linkScene = e.target.checked))} />y cambiar las teles a «
                  {SHOW_SCENE_LABEL[scene]}»
                </label>
              ) : cue === 'mascot' ? (
                <p className="nvc-cue__link">Vídeo en las teles + voz por el DJ, a la vez</p>
              ) : (
                <p className="nvc-cue__link">Solo sonido{config.audio.autoChimes ? ' · también suenan solas a medianoche' : ''}</p>
              )}
            </div>
          );
        })}
        <div className="nvc-cue nvc-cue--stop">
          <button type="button" className="nvc-cue__btn" disabled={st.busy} onClick={() => void st.send(channel, { action: 'audio-stop' }, 'Reproducción detenida')}>
            <span className="nvc-cue__icon" aria-hidden="true">
              ■
            </span>
            Detener reproducción
            <small aria-hidden="true">Fundido de 0,3 s</small>
          </button>
          <p className="nvc-cue__link">Para también las automáticas</p>
        </div>
      </div>
      {activeCount === 0 && (
        <p className="nvc-note nvc-note--warn">
          Ningún ordenador está activado como salida de sonido del DJ{channel === 'test' ? ' en MODO PRUEBA' : ''}: los botones cambian las teles, pero no sonará nada. Actívalo abajo en el ordenador
          conectado a la mesa.
        </p>
      )}
      {!djMode && <p className="nvc-note">Las teles tienen el sonido activado: si además suena el ordenador del DJ, se oirá por los dos sitios.</p>}

      <div className="nvc-audio__grid">
        <StationCard snap={snap} channel={channel} />
        <CoordinationCard st={st} durations={durations} />
      </div>
      <ConnectionGuide />
    </section>
  );
}

/* ---------------- este ordenador ---------------- */
function StationCard({ snap, channel }: { snap: StationSnapshot; channel: ShowChannel }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [revealing, setRevealing] = useState(false);
  const deviceName = snap.deviceId ? snap.deviceLabel || 'salida elegida' : 'Salida predeterminada del sistema';
  return (
    <Card
      title="Este ordenador → mesa del DJ"
      description="Actívalo solo en el ordenador conectado con un cable a la mesa del DJ. Deja esta pestaña abierta (y en primer plano si es posible) toda la noche."
    >
      {!snap.active ? (
        <button type="button" className="nvc-big nvc-big--gold nvc-audio__activate" onClick={() => void audioStation.activate(channel)}>
          <span>🔊</span>Activar este ordenador como salida de sonido del DJ<small>Requiere un clic: los navegadores no dejan sonar sin interacción</small>
        </button>
      ) : (
        <div className="nvc-audio__on">
          <p>
            <Badge tone={snap.ready ? 'ok' : 'warn'}>{snap.ready ? 'Activado · listo' : `Cargando pistas ${snap.loaded}/${snap.total}`}</Badge>{' '}
            <span className="muted">
              Canal {snap.channel === 'live' ? 'EN DIRECTO' : 'MODO PRUEBA'}
              {snap.clockAccuracyMs !== null ? ` · reloj ±${snap.clockAccuracyMs} ms` : ''}
              {!snap.online ? ' · sin conexión (sigue con lo último recibido)' : ''}
              {snap.contextState && snap.contextState !== 'running' ? ` · audio ${snap.contextState === 'suspended' ? 'en pausa: haz clic en la página' : snap.contextState}` : ''}
            </span>
          </p>
          {snap.loadError && <p className="nvc-warn nvc-warn--dark">{snap.loadError}</p>}
          <button
            type="button"
            className="abtn abtn--ghost abtn--small"
            onClick={async () => {
              if (await confirm({ title: '¿Desactivar este ordenador?', text: 'Dejará de sonar por la mesa del DJ (también lo que esté sonando ahora).', confirmLabel: 'Desactivar', danger: true }))
                await audioStation.deactivate();
            }}
          >
            Desactivar
          </button>
        </div>
      )}

      <div className="field">
        <label className="field__label" htmlFor="nvc-audio-device">
          Salida de audio
        </label>
        <select id="nvc-audio-device" className="input input--select" value={snap.deviceId} disabled={!snap.active || snap.sinkMode === 'default'} onChange={(e) => void audioStation.setDevice(e.target.value)}>
          <option value="">Salida predeterminada del sistema</option>
          {snap.devices
            .filter((d) => d.deviceId !== 'default')
            .map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          {snap.deviceId && !snap.devices.some((d) => d.deviceId === snap.deviceId) && <option value={snap.deviceId}>{snap.deviceLabel || 'Salida elegida (no conectada)'}</option>}
        </select>
        <p className="field__hint">
          {!snap.active
            ? 'Activa el ordenador para elegir la salida.'
            : snap.sinkMode === 'default'
              ? 'Este navegador no permite elegir la salida: sonará por la salida predeterminada del sistema. Elígela en la configuración de sonido del ordenador (minijack o interfaz USB, nunca HDMI).'
              : `Sonando por: ${deviceName}. Elige el minijack o la interfaz USB conectada a la mesa (no la salida HDMI de una tele o proyector).`}
        </p>
        {snap.deviceError === 'missing' && <p className="nvc-warn nvc-warn--dark">La salida elegida no está conectada. Revisa el cable o la interfaz USB, o elige otra salida.</p>}
        {snap.deviceError === 'unsupported' && <p className="nvc-warn nvc-warn--dark">No se pudo usar la salida elegida: sonará por la predeterminada del sistema.</p>}
        {snap.active && !snap.labelsVisible && (
          <button
            type="button"
            className="abtn abtn--text abtn--small"
            disabled={revealing}
            onClick={async () => {
              setRevealing(true);
              const ok = await audioStation.revealLabels();
              setRevealing(false);
              if (!ok) toast.show({ kind: 'error', title: 'Sin permiso', text: 'El navegador no ha dado permiso. Puedes elegir la salida en la configuración de sonido del ordenador.' });
            }}
          >
            Mostrar nombres de las salidas
          </button>
        )}
        {snap.active && !snap.labelsVisible && (
          <p className="field__hint">Chrome solo enseña los nombres de las salidas si la página tiene permiso de micrófono. Se pide y se cierra al instante: no se graba ni se envía nada.</p>
        )}
      </div>

      <div className="nvc-audio__tests">
        <span className="field__label">Tono de prueba (1 kHz, −18 dBFS)</span>
        <div className="nvc-btns">
          {(['left', 'right', 'both'] as const).map((k) => (
            <button key={k} type="button" className={`abtn abtn--ghost abtn--small ${snap.test === k ? 'is-on' : ''}`} disabled={!snap.active} onClick={() => audioStation.playTone(k)} aria-label={`Tono de prueba: ${k === 'left' ? 'izquierda' : k === 'right' ? 'derecha' : 'ambos'}`}>
              {k === 'left' ? 'Izquierda' : k === 'right' ? 'Derecha' : 'Ambos'}
            </button>
          ))}
          <button type="button" className={`abtn abtn--ghost abtn--small ${snap.test === 'voice' ? 'is-on' : ''}`} disabled={!snap.active || !snap.ready} onClick={() => (snap.test === 'voice' ? audioStation.stopTest() : audioStation.playVoiceTest())}>
            {snap.test === 'voice' ? '■ Parar la voz' : 'Probar con voz de la mascota (solo en este ordenador)'}
          </button>
        </div>
        <p className="field__hint">Las pruebas solo suenan en este ordenador: no cambian las teles ni se envían a nadie.</p>
      </div>

      <Range label="Ajuste general de este ordenador" value={snap.trimDb} min={-20} max={0} step={1} onChange={(v) => audioStation.setTrim(v)} format={(v) => fmtDb(v)} hint="Déjalo en 0 dB: el volumen lo ajusta el DJ en su mesa. Bájalo solo si la señal satura la entrada." />
      <PeakMeter active={snap.active} />
    </Card>
  );
}

/** Medidor de picos estéreo (dBFS) a la salida de este ordenador. */
function PeakMeter({ active }: { active: boolean }) {
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const hold = [-Infinity, -Infinity];
    const loop = () => {
      const peaks = audioStation.readPeaks();
      peaks.forEach((db, i) => {
        hold[i] = Math.max(db, hold[i] - 0.6);
        const pct = Number.isFinite(hold[i]) ? Math.max(0, Math.min(100, ((hold[i] + 48) / 48) * 100)) : 0;
        const bar = bars.current[i];
        if (bar) {
          bar.style.width = `${pct}%`;
          bar.dataset.level = hold[i] > -3 ? 'hot' : hold[i] > -18 ? 'mid' : 'low';
        }
        const label = labels.current[i];
        if (label) label.textContent = Number.isFinite(hold[i]) && hold[i] > -90 ? `${hold[i].toFixed(1).replace('.', ',').replace('-', '−')} dBFS` : '−∞';
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return (
    <div className="nvc-meter" role="img" aria-label="Medidor de picos de la salida de este ordenador (izquierda y derecha)">
      {['I', 'D'].map((ch, i) => (
        <div key={ch} className="nvc-meter__row">
          <span className="nvc-meter__ch">{ch}</span>
          <span className="nvc-meter__track">
            <span className="nvc-meter__bar" ref={(el) => void (bars.current[i] = el)} />
            <span className="nvc-meter__mark" style={{ left: `${((48 - 18) / 48) * 100}%` }} title="−18 dBFS" />
          </span>
          <span className="nvc-meter__val" ref={(el) => void (labels.current[i] = el)}>
            −∞
          </span>
        </div>
      ))}
      <p className="field__hint">Marca: −18 dBFS (nivel del tono de prueba). Las pistas están normalizadas a −16 LUFS y el limitador no deja pasar de −1 dBFS.</p>
    </div>
  );
}

/* ---------------- coordinación (se guarda en la configuración del espectáculo) ---------------- */
function CoordinationCard({ st, durations }: { st: ShowStateApi; durations: Record<AudioCue, number> }) {
  const toast = useToast();
  const draft = st.draft!;
  const u = st.update;
  const [progress, setProgress] = useState<{ cue: AudioCue; pct: number } | null>(null);
  const media = st.state?.videos ?? [];

  const upload = async (cue: AudioCue, file: File) => {
    if (file.size > AUDIO_MAX_BYTES) {
      toast.show({ kind: 'error', title: 'Archivo demasiado pesado', text: `Máximo ${Math.round(AUDIO_MAX_BYTES / 1e6)} MB. Expórtalo en MP3 (320 kbps).` });
      return;
    }
    setProgress({ cue, pct: 0 });
    try {
      const item = await uploadChunked(file, 'audio', (pct) => setProgress({ cue, pct }));
      u((d) => void (d.audio.cues[cue].mediaId = item.id));
      await st.refresh();
      toast.show({ kind: 'success', title: 'Grabación subida', text: `Sustituye a «${BUILTIN_AUDIO[cue].label}». Pulsa «Guardar ajustes de sonido» para usarla.` });
    } catch (e) {
      toast.show({ kind: 'error', title: 'No se pudo subir la grabación', text: (e as Error).message });
    } finally {
      setProgress(null);
    }
  };

  return (
    <Card title="Coordinación con las teles" description="Se guarda en la configuración del espectáculo y la reciben las teles y el ordenador del DJ.">
      <Segmented<AudioOutput>
        label="Sonido en las teles"
        value={draft.audio.output}
        options={AUDIO_OUTPUTS.map((o) => ({ value: o, label: AUDIO_OUTPUT_LABEL[o] }))}
        onChange={(v) => u((d) => void (d.audio.output = v))}
      />
      <p className="field__hint">
        {draft.audio.output === 'dj'
          ? 'Las teles no suenan nada (ni campanadas, ni emisión, ni vídeo): todo el sonido sale por el ordenador del DJ.'
          : 'Las teles suenan como antes (efectos, emisión y vídeo de la mascota con su voz). Las automáticas del DJ no suenan.'}
      </p>
      <Toggle
        label="Campanadas automáticas a medianoche"
        checked={draft.audio.autoChimes}
        onChange={(v) => u((d) => void (d.audio.autoChimes = v))}
        hint={`El primer golpe coincide con el cero de la cuenta atrás (+ el retraso de la emisión si se ve la Puerta del Sol); antes suenan los cuartos (${Math.round(CHIMES_TIMING.firstChimeMs / 1000)} s). Si se pausa la cuenta atrás, no suenan.`}
      />
      <Toggle
        label="Celebración automática tras las campanadas"
        checked={draft.audio.autoNewYear}
        onChange={(v) => u((d) => void (d.audio.autoNewYear = v))}
        hint="Suena a la vez que «¡Feliz Año Nuevo!» en las teles."
      />
      <NumberField
        label="Margen de sincronización"
        value={Math.round(draft.audio.leadMs / 1000)}
        min={1}
        max={10}
        suffix="s"
        onChange={(v) => u((d) => void (d.audio.leadMs = v * 1000))}
        hint="Tiempo entre pulsar un botón y que empiece a sonar: da tiempo a que las teles y el ordenador del DJ reciban la orden y arranquen a la vez."
      />

      <div className="nvc-tracks">
        <p className="field__label">Pistas</p>
        {AUDIO_CUES.map((cue) => {
          const c = draft.audio.cues[cue];
          const item = c.mediaId ? media.find((m) => m.id === c.mediaId && mediaKindOf(m) === 'audio') : null;
          return (
            <div key={cue} className="nvc-track">
              <div className="nvc-track__head">
                <strong>{BUILTIN_AUDIO[cue].label}</strong>
                <span className="muted">
                  {mmss(durations[cue])} · {c.mediaId ? `grabación propia${item ? `: ${item.name}` : ''}` : 'pista incluida'}
                </span>
              </div>
              {progress?.cue === cue ? (
                <div className="nvc-progress" role="progressbar" aria-valuenow={progress.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Subiendo la grabación de ${BUILTIN_AUDIO[cue].label}`}>
                  <span style={{ width: `${progress.pct}%` }} />
                  <em>Subiendo · {progress.pct} %</em>
                </div>
              ) : (
                <div className="nvc-btns">
                  {cue === 'mascot' ? (
                    // La voz de la mascota está sincronizada con la boca del vídeo: no se sustituye desde aquí.
                    <p className="field__hint">
                      La voz va sincronizada con el movimiento de la boca del vídeo de la mascota. Cambiarla obliga a volver a generar el vídeo (ver <code>scripts/mascota/README.md</code>).
                    </p>
                  ) : (
                    <label className="abtn abtn--ghost abtn--small nvc-upload">
                      Sustituir por una grabación propia
                      <input
                        type="file"
                        accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/ogg,.mp3,.wav,.m4a,.ogg"
                        hidden
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void upload(cue, f);
                        }}
                      />
                    </label>
                  )}
                  {c.mediaId && (
                    <button type="button" className="abtn abtn--text abtn--small" onClick={() => u((d) => void (d.audio.cues[cue].mediaId = null))}>
                      Volver a la pista incluida
                    </button>
                  )}
                </div>
              )}
              <Range
                label="Ganancia de la pista"
                value={c.gainDb}
                min={AUDIO_GAIN_MIN_DB}
                max={AUDIO_GAIN_MAX_DB}
                step={1}
                onChange={(v) => u((d) => void (d.audio.cues[cue].gainDb = v))}
                format={(v) => fmtDb(v)}
              />
            </div>
          );
        })}
        <p className="field__hint">
          Las grabaciones propias (MP3, WAV, M4A u OGG, máx. {Math.round(AUDIO_MAX_BYTES / 1e6)} MB) se recomiendan normalizadas a −16 LUFS. Para las campanadas, el primer golpe debe estar a{' '}
          {Math.round(CHIMES_TIMING.firstChimeMs / 1000)} s del inicio del archivo. Al guardar, la grabación propia sustituida se borra sola.
        </p>
      </div>
      <AudioLibrary st={st} />
      <div className="nvc-btns">
        <button type="button" className="abtn abtn--primary" disabled={!st.dirty || st.saving} onClick={() => void st.save()}>
          {st.saving ? 'Guardando…' : 'Guardar ajustes de sonido'}
        </button>
        {st.dirty && <span className="nvc-note">Hay cambios sin guardar (se guarda toda la configuración del espectáculo).</span>}
      </div>
    </Card>
  );
}

/** Grabaciones propias subidas: se pueden borrar las que no usa ninguna pista (ocupan sitio y cuentan para el límite de 30 archivos). */
function AudioLibrary({ st }: { st: ShowStateApi }) {
  const toast = useToast();
  const confirm = useConfirm();
  const items = (st.state?.videos ?? []).filter((m) => mediaKindOf(m) === 'audio');
  if (!items.length) return null;
  const saved = st.state!.config.audio.cues;
  const draft = st.draft!.audio.cues;
  const usedBy = (id: string) => AUDIO_CUES.filter((c) => saved[c].mediaId === id || draft[c].mediaId === id);
  return (
    <div className="nvc-videos nvc-audio-files">
      <p className="field__label">Grabaciones subidas</p>
      <ul>
        {items.map((m) => {
          const cues = usedBy(m.id);
          return (
            <li key={m.id} className={cues.length ? 'is-on' : ''}>
              <span>
                <strong>{m.name}</strong>{' '}
                <span className="muted">
                  {(m.bytes / 1e6).toFixed(1).replace('.', ',')} MB
                  {!m.complete ? ' · subida incompleta' : cues.length ? ` · en uso: ${cues.map((c) => BUILTIN_AUDIO[c].label).join(', ')}` : ' · sin usar'}
                </span>
              </span>
              <button
                type="button"
                className="abtn abtn--text abtn--small"
                onClick={async () => {
                  if (cues.length) {
                    toast.show({ kind: 'error', title: 'Está en uso', text: 'Vuelve a la pista incluida (y guarda) antes de borrar esta grabación.' });
                    return;
                  }
                  if (!(await confirm({ title: `¿Borrar «${m.name}»?`, confirmLabel: 'Borrar', danger: true }))) return;
                  try {
                    await adminApi.deleteVideo(m.id);
                    await st.refresh();
                  } catch (e) {
                    toast.show({ kind: 'error', title: 'No se pudo borrar', text: (e as Error).message });
                  }
                }}
              >
                Borrar
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ---------------- guía de conexión ---------------- */
function ConnectionGuide() {
  return (
    <details className="nvc-guide">
      <summary>Cómo conectar el ordenador a la mesa del DJ</summary>
      <p>
        <strong>No damos por hecho que exista esta conexión:</strong> hay que montarla y probarla antes de la noche. Guía completa en <code>docs/AUDIO-DJ.md</code>.
      </p>
      <ol>
        <li>
          Cable: <strong>minijack 3,5 mm estéreo → 2 RCA</strong> (o → 2 jack 6,35 mm) a un canal <strong>estéreo libre de LÍNEA / CD</strong> de la mesa. Mejor aún: una interfaz de audio USB
          (sin controladores) y su salida de línea.
        </li>
        <li>
          Nunca a la entrada <strong>PHONO</strong>; evita las entradas de micrófono sin atenuador. Nada de Bluetooth. Si hay zumbido con el cargador puesto, un aislador de masa.
        </li>
        <li>Para tiradas largas o mesas con solo entradas de micrófono: caja de inyección (DI) y cable XLR.</li>
        <li>
          En el ordenador: volumen del sistema fijo (~100 %), sin sonidos de notificaciones, modo «No molestar», sin suspensión, cargador enchufado. Cuidado con HDMI: el sistema puede mandar el
          sonido a la tele.
        </li>
        <li>
          Chrome con este panel abierto → <strong>Activar este ordenador</strong> → elige la salida → <strong>Tono de prueba</strong> (−18 dBFS): el DJ ajusta la ganancia de su canal a su marca de
          referencia (0). Después, <strong>Probar con voz</strong>.
        </li>
        <li>El DJ conserva su fader, ecualización, master, su música y sus micrófonos. Nosotros solo le mandamos la señal.</li>
      </ol>
    </details>
  );
}

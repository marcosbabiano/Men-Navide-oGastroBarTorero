import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_CUES, BUILTIN_AUDIO } from '../../shared/show-assets.ts';

async function login(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Correo electrónico').fill('admin@torero.local');
  await page.getByLabel('Contraseña').fill('torero-local-2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: /Hola/ })).toBeVisible();
}

test('el panel de Nochevieja controla una tele en remoto, sin recargarla', async ({ browser }) => {
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await login(admin);
  await admin.goto('/admin#/nochevieja');
  await expect(admin.getByText('Nochevieja 2026 · Control del espectáculo')).toBeVisible();
  // Ensayo en el canal de prueba: no afecta a las televisiones del local.
  await admin.getByRole('radio', { name: /MODO PRUEBA/ }).click();

  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  tv.on('pageerror', (e) => errors.push(e.message));
  await tv.goto('/pantalla?kiosk=1&canal=prueba');
  await expect(tv.locator('.slayer.is-live')).toBeVisible();
  await expect(tv.getByTestId('show-stage')).toHaveCount(0);

  // Presentación de la vaca: sin foto todavía, la tele muestra el logotipo en el marco y el texto por defecto.
  await admin.getByRole('button', { name: /INICIAR ESPECTÁCULO/ }).click();
  const stage = tv.getByTestId('show-stage');
  await expect(stage).toHaveAttribute('data-scene', 'cow', { timeout: 15_000 });
  await expect(tv.locator('.show__layer.is-live .nv-words')).toHaveAttribute('aria-label', /Que comience la fiesta/);
  await expect(tv.locator('.nv-slogan--empty')).toHaveCount(0);
  await expect(tv.locator('.controls.is-on')).toHaveCount(0);

  // Cuenta atrás manual de prueba → campanadas con las 12 uvas.
  await admin.getByLabel('Inicio manual (prueba)').fill('4');
  await admin.getByRole('button', { name: /Iniciar desde 4 s/ }).click();
  await expect(stage).toHaveAttribute('data-scene', 'countdown', { timeout: 15_000 });
  await expect(tv.locator('.show__layer.is-live .nv-grapes')).toBeVisible({ timeout: 15_000 });

  // Celebración y vuelta al modo fiesta.
  await admin.getByRole('button', { name: /FELIZ AÑO NUEVO!/ }).first().click();
  await expect(stage).toHaveAttribute('data-scene', 'newyear', { timeout: 15_000 });
  await admin.getByRole('button', { name: /MODO FIESTA/ }).click();
  await expect(stage).toHaveAttribute('data-scene', 'party', { timeout: 15_000 });

  // Detener todo: la tele vuelve a su programación habitual.
  await admin.getByRole('button', { name: /DETENER TODO/ }).click();
  await admin.getByRole('button', { name: 'Detener todo', exact: true }).click();
  await expect(tv.getByTestId('show-stage')).toHaveCount(0, { timeout: 15_000 });
  await expect(tv.locator('.slayer.is-live')).toBeVisible();
  expect(errors).toEqual([]);
});

test('la configuración del espectáculo se guarda y llega a la tele', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  await page.goto('/admin#/nochevieja');
  await page.getByRole('textbox', { name: 'Eslogan corporativo' }).fill('Eslogan original de prueba');
  await page.getByRole('button', { name: 'Guardar configuración' }).click();
  await expect(page.getByText('Configuración guardada.')).toBeVisible();
  await page.getByRole('radio', { name: /MODO PRUEBA/ }).click();
  await page.getByRole('button', { name: /INICIAR ESPECTÁCULO/ }).click();

  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await tv.goto('/pantalla?kiosk=1&canal=prueba');
  await expect(tv.locator('.show__layer.is-live .nv-slogan')).toHaveText('Eslogan original de prueba', { timeout: 15_000 });

  await page.getByRole('button', { name: /DETENER TODO/ }).click();
  await page.getByRole('button', { name: 'Detener todo', exact: true }).click();
  await expect(tv.getByTestId('show-stage')).toHaveCount(0, { timeout: 15_000 });
});

/** Las pistas del DJ las genera otro proceso: se espera a que existan (sin crearlas nunca aquí). */
async function waitForAudioFiles() {
  const files = AUDIO_CUES.map((c) => BUILTIN_AUDIO[c].src);
  const deadline = Date.now() + 25 * 60_000;
  while (!files.every((f) => existsSync(path.join('public', f)))) {
    if (Date.now() > deadline) throw new Error(`Faltan las pistas de audio: ${files.filter((f) => !existsSync(path.join('public', f))).join(', ')}`);
    await new Promise((r) => setTimeout(r, 60_000));
  }
  const missing = files.filter((f) => !existsSync(path.join('dist', f)));
  if (missing.length) throw new Error(`Las pistas existen pero no están en dist/: ejecuta «npm run build» antes de las pruebas (${missing.join(', ')}).`);
}

test('mascota en las teles (en silencio) y CONTROL DE AUDIO por el ordenador del DJ', async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  await waitForAudioFiles();
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  admin.on('pageerror', (e) => errors.push(`panel: ${e.message}`));
  await login(admin);
  await admin.goto('/admin#/nochevieja');
  await admin.getByRole('radio', { name: /MODO PRUEBA/ }).click();
  await expect(admin.getByRole('heading', { name: 'CONTROL DE AUDIO' })).toBeVisible();

  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  tv.on('pageerror', (e) => errors.push(`tele: ${e.message}`));
  await tv.goto('/pantalla?kiosk=1&canal=prueba');
  await expect(tv.locator('.slayer.is-live')).toBeVisible();

  // PRESENTAR MASCOTA: la tele muestra el vídeo original, en silencio (el sonido va por el DJ), y arranca solo.
  await admin.getByRole('button', { name: /PRESENTAR MASCOTA/ }).click();
  const stage = tv.getByTestId('show-stage');
  await expect(stage).toHaveAttribute('data-scene', 'mascot', { timeout: 15_000 });
  const video = tv.locator('.show__layer.is-live video[data-testid="mascot-video"]');
  await expect(video).toHaveAttribute('data-muted', 'true');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => (v.muted ? v.currentTime : -1)), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(video).toHaveAttribute('data-video-state', 'playing');
  expect(await video.evaluate((v: HTMLVideoElement) => v.controls)).toBe(false);

  // Este ordenador como salida de sonido del DJ: descarga las pistas y queda listo.
  const station = admin.getByTestId('audio-station');
  await expect(station).toHaveAttribute('data-active', 'false');
  await admin.getByRole('button', { name: /Activar este ordenador como salida de sonido del DJ/ }).click();
  await expect(station).toHaveAttribute('data-active', 'true');
  await expect(station).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });

  // Reproducir locución de bienvenida → suena en este ordenador; Detener reproducción → silencio.
  await admin.getByRole('button', { name: 'Reproducir locución de bienvenida' }).click();
  await expect(station).toHaveAttribute('data-playing', 'welcome', { timeout: 15_000 });
  await expect(admin.getByText(/Sonando ahora/)).toBeVisible();
  await admin.getByRole('button', { name: 'Detener reproducción' }).click();
  await expect(station).toHaveAttribute('data-playing', '', { timeout: 10_000 });

  // Prueba local de tono (no cambia nada en las teles).
  await admin.getByRole('button', { name: 'Tono de prueba: ambos' }).click();
  await expect(stage).toHaveAttribute('data-scene', /mascot|countdown/);

  await admin.getByRole('button', { name: /DETENER TODO/ }).click();
  await admin.getByRole('button', { name: 'Detener todo', exact: true }).click();
  await expect(tv.getByTestId('show-stage')).toHaveCount(0, { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test('desactivar el módulo de Nochevieja devuelve las teles a su programación habitual', async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await login(admin);
  await admin.goto('/admin#/nochevieja');
  // Espectáculo encendido en directo (modo fiesta) y una tele mostrándolo.
  await admin.getByRole('button', { name: /MODO FIESTA/ }).click();
  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await tv.goto('/pantalla?kiosk=1');
  await expect(tv.getByTestId('show-stage')).toHaveAttribute('data-scene', 'party', { timeout: 15_000 });

  await admin.getByRole('button', { name: 'Desactivar módulo' }).click();
  await admin.getByRole('button', { name: 'Desactivar módulo', exact: true }).last().click();
  await expect(admin.getByRole('heading', { name: 'El módulo de Nochevieja está desactivado' })).toBeVisible();
  // La tele vuelve sola a sus escenas habituales, sin recargarla.
  await expect(tv.getByTestId('show-stage')).toHaveCount(0, { timeout: 15_000 });
  await expect(tv.locator('.slayer.is-live')).toBeVisible();

  // Se puede volver a activar; las teles siguen con su programación hasta que se pulse una escena.
  await admin.getByRole('button', { name: 'Activar el módulo de Nochevieja' }).click();
  await expect(admin.getByRole('button', { name: 'Desactivar módulo' })).toBeVisible();
  await tv.waitForTimeout(3000);
  await expect(tv.getByTestId('show-stage')).toHaveCount(0);
});

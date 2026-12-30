import { expect, test, type Page } from '@playwright/test';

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

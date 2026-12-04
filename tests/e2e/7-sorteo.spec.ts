import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Correo electrónico').fill('admin@torero.local');
  await page.getByLabel('Contraseña').fill('torero-local-2026');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: /Hola/ })).toBeVisible();
}

test('la pantalla muestra el sorteo del Baúl de Navidad con el premio', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/pantalla?kiosk=1&escena=escena-sorteo');
  const live = page.locator('.slayer.is-live .sc-raffle');
  await expect(live).toBeVisible();
  await expect(live.getByText('El Baúl de Navidad')).toBeVisible();
  await expect(live.getByText('400 €')).toBeVisible();
  // El baúl ilustrado se dibuja (no hay foto todavía).
  await expect(live.locator('svg.rchest')).toBeVisible();
});

test('el sorteo se configura en una o varias diapositivas, con el contenido del lote, y crea una historia', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await login(page);
  await page.goto('/admin#/pantallas/escenas/escena-sorteo');
  await expect(page.getByRole('heading', { name: 'Sorteo · Baúl de Navidad' })).toBeVisible();
  await expect(page.getByText(/4 diapositivas/)).toBeVisible();

  // Contenido del lote.
  await page.getByRole('button', { name: '+ Añadir producto' }).click();
  await page.getByRole('textbox', { name: 'Producto 1' }).fill('Jamón ibérico de bellota');
  await page.getByRole('button', { name: /3\. Contenido del lote/ }).click();
  const preview = page.locator('.seditor__preview .sc-raffle');
  await expect(preview.getByText('Contenido del lote')).toBeVisible();
  await expect(preview.getByText('Jamón ibérico de bellota')).toBeVisible();

  // Una sola diapositiva con todo.
  await page.getByRole('radio', { name: 'Una sola diapositiva' }).click();
  await expect(page.getByText(/1 diapositiva de/)).toBeVisible();
  await expect(preview.locator('.rsingle')).toBeVisible();
  await expect(preview.getByText('Pide tus números en barra')).toBeVisible();

  // Crear historia: guarda los cambios y abre el Estudio con la plantilla del sorteo.
  await page.getByRole('button', { name: 'Crear historia 9:16' }).click();
  await expect(page).toHaveURL(/#\/estudio\/nuevo\?t=sorteo-historia&r=escena-sorteo/);
  await expect(page.locator('.konvajs-content canvas').first()).toBeVisible();

  // Lo guardado llega a la pantalla.
  await page.goto('/pantalla?kiosk=1&escena=escena-sorteo');
  const live = page.locator('.slayer.is-live .sc-raffle');
  await expect(live.locator('.rsingle')).toBeVisible();
  await expect(live.getByText(/Jamón ibérico de bellota/)).toBeVisible();
});

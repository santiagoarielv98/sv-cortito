import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// La clave de desarrollo de compose.yaml.
const adminKey = process.env['E2E_ADMIN_KEY'] ?? 'clave-local-de-desarrollo-no-usar-en-produccion';

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('Clave de administración').fill(adminKey);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Acortar un enlace' })).toBeVisible();
}

async function expectNoAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(results.violations).toEqual([]);
}

test('crear un enlace con alias, seguirlo y ver el clic en el listado', async ({ page, request }) => {
  const alias = `e2e-${String(Date.now())}`;
  await signIn(page);

  await page.getByLabel('URL de destino').fill('https://example.com/e2e');
  await page.getByLabel(/Alias/).fill(alias);
  await page.getByRole('button', { name: 'Acortar' }).click();

  const shortLink = page.getByRole('link', { name: new RegExp(`/${alias}$`) }).first();
  await expect(shortLink).toBeVisible();

  // Se sigue con `request` para ver el 302 sin salir a example.com.
  const redirect = await request.get(`/${alias}`, { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  expect(redirect.headers()['location']).toBe('https://example.com/e2e');

  await page.getByRole('button', { name: 'Actualizar' }).click();
  const row = page.getByRole('row').filter({ hasText: `/${alias}` });
  await expect(row.getByRole('cell').nth(2)).toHaveText('1');
});

test('una clave incorrecta vuelve al formulario con un aviso', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Clave de administración').fill('clave-incorrecta');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByRole('alert')).toContainText('La clave no es válida');
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`accesibilidad en tema ${colorScheme}`, () => {
    test.use({ colorScheme });

    test('pantalla de entrada', async ({ page }) => {
      await page.goto('/');
      await expectNoAccessibilityViolations(page);
    });

    test('panel con el formulario y el listado', async ({ page }) => {
      await signIn(page);
      await expect(page.getByRole('heading', { name: 'Mis enlaces' })).toBeVisible();
      await expect(page.getByText('Cargando…')).toHaveCount(0);
      await expectNoAccessibilityViolations(page);
    });

    test('página de enlace inexistente', async ({ page }) => {
      await page.goto('/no-existe-123');
      await expectNoAccessibilityViolations(page);
    });
  });
}

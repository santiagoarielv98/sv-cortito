import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// La clave de desarrollo de compose.yaml.
const adminKey = process.env['E2E_ADMIN_KEY'] ?? 'clave-local-de-desarrollo-no-usar-en-produccion';

const userAgents = {
  mobile:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  desktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
} as const;

// Con un sufijo al azar: dos tests en paralelo pueden empezar en el mismo milisegundo.
function uniqueAlias() {
  return `e2e-${String(Date.now())}-${String(Math.floor(Math.random() * 1000))}`;
}

/**
 * Con la cola de clics (ADR 0012), el clic se escribe en Postgres unos instantes después del 302:
 * se consulta la API de estadísticas hasta que llegan, con un límite de tiempo y sin esperas fijas.
 */
async function waitForClicks(request: APIRequestContext, alias: string, expected: number) {
  await expect
    .poll(
      async () => {
        const stats = await request.get(`/api/links/${alias}/stats`, {
          headers: { Authorization: `Bearer ${adminKey}` },
        });
        expect(stats.status()).toBe(200);
        const body: unknown = await stats.json();
        return typeof body === 'object' && body !== null && 'totalClicks' in body ? body.totalClicks : null;
      },
      { message: `los ${String(expected)} clics de /${alias} llegan a las estadísticas`, timeout: 10_000 },
    )
    .toBe(expected);
}

async function createLinkWithVisits(request: APIRequestContext, visits: (keyof typeof userAgents)[]) {
  const alias = uniqueAlias();
  const created = await request.post('/api/links', {
    headers: { Authorization: `Bearer ${adminKey}` },
    data: { targetUrl: 'https://example.com/analiticas', alias },
  });
  expect(created.status()).toBe(201);
  for (const device of visits) {
    // Sin seguir la redirección: el clic se cuenta en el 302, no hace falta salir a example.com.
    const visit = await request.get(`/${alias}`, {
      maxRedirects: 0,
      headers: { 'User-Agent': userAgents[device] },
    });
    expect(visit.status()).toBe(302);
  }
  await waitForClicks(request, alias, visits.length);
  return alias;
}

async function openStats(page: Page, alias: string) {
  await page.getByRole('button', { name: `Ver analíticas de /${alias}` }).click();
  const panel = page.getByRole('region', { name: `Analíticas de /${alias}` });
  // Esperar a una tabla concreta: «Cargando…» ausente también se cumple antes de que el panel exista.
  await expect(panel.getByRole('table', { name: 'Por dispositivo' })).toBeVisible();
  return panel;
}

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
  const alias = uniqueAlias();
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

  await waitForClicks(request, alias, 1);
  await page.getByRole('button', { name: 'Actualizar' }).click();
  const row = page.getByRole('row').filter({ hasText: `/${alias}` });
  await expect(row.getByRole('cell').nth(2)).toHaveText('1');
});

test('las analíticas de un enlace muestran los clics por dispositivo y país', async ({ page, request }) => {
  const alias = await createLinkWithVisits(request, ['mobile', 'mobile', 'mobile', 'desktop', 'desktop']);
  await signIn(page);

  const panel = await openStats(page, alias);
  await expect(panel.getByRole('heading', { name: `Analíticas de /${alias}` })).toBeFocused();
  await expect(panel.getByText(/clics en total/)).toHaveText('5 clics en total');
  await expect(panel.getByText(/sin detalle/)).toHaveCount(0);

  // Cada fila: el grupo como cabecera de fila y los clics como única celda.
  const clicksOf = (table: string, group: string) =>
    panel.getByRole('table', { name: table }).getByRole('row', { name: group }).getByRole('cell');
  await expect(clicksOf('Por dispositivo', 'Móvil')).toHaveText('3');
  await expect(clicksOf('Por dispositivo', 'Ordenador')).toHaveText('2');
  await expect(clicksOf('Por país', 'Desconocido')).toHaveText('5');
  await expect(panel.getByRole('table', { name: 'Por hora del día (UTC)' }).getByRole('row')).toHaveCount(25);

  // Se cierra con teclado y el foco vuelve al botón que lo abrió.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Ver analíticas de /${alias}` })).toBeFocused();
});

test('una clave caducada en las analíticas vuelve al formulario de clave', async ({ page, request }) => {
  const alias = await createLinkWithVisits(request, ['desktop']);
  await signIn(page);
  // La clave del servidor cambia después de entrar: la API responde 401 como con una clave incorrecta.
  await page.route('**/api/links/*/stats', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'unauthorized', message: 'Falta la clave de administración o no es válida.' } },
    }),
  );

  await page.getByRole('button', { name: `Ver analíticas de /${alias}` }).click();

  await expect(page.getByLabel('Clave de administración')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('La clave no es válida');
  await expect(page.getByRole('region', { name: `Analíticas de /${alias}` })).toHaveCount(0);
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

    test('panel de analíticas de un enlace', async ({ page, request }) => {
      const alias = await createLinkWithVisits(request, ['mobile', 'desktop']);
      await signIn(page);
      await openStats(page, alias);
      await expectNoAccessibilityViolations(page);
    });

    test('página de enlace inexistente', async ({ page }) => {
      await page.goto('/no-existe-123');
      await expectNoAccessibilityViolations(page);
    });
  });
}

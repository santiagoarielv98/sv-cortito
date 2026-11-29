import { defineConfig, devices } from '@playwright/test';

/**
 * Pruebas de extremo a extremo y de accesibilidad contra la app completa de `docker compose up`:
 * lo que se prueba es la imagen que se publica. Hay que levantarla antes (`docker compose up -d --build --wait`).
 */
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env['CI'],
  // Tope de seguridad: si algo se cuelga, el CI falla en minutos.
  globalTimeout: 5 * 60_000,
  reporter: process.env['CI'] ? [['list'], ['github']] : 'list',
  use: { baseURL: process.env['E2E_BASE_URL'] ?? 'http://localhost:3000' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { DeviceType } from '../domain/click.ts';
import type { Link } from '../domain/link.ts';
import type { ShortCode } from '../domain/short-code.ts';
import { inMemoryLinkRepository } from '../test-support/in-memory-link-repository.ts';
import { getLinkStatsUseCase } from './get-link-stats.ts';

const code = 'abc1234' as ShortCode;
const link: Link = {
  code,
  targetUrl: 'https://example.com/',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  expiresAt: null,
  clicks: 0,
};

const zeroHours = Array.from({ length: 24 }, (_, hour) => ({ hour, clicks: 0 }));

function setup(initial: Link[] = [link]) {
  const links = inMemoryLinkRepository(initial);
  const click = (clickedAt: string, device: DeviceType, country: string | null) =>
    links.recordClicks([{ eventId: randomUUID(), code, clickedAt: new Date(clickedAt), device, country }]);
  return { click, getLinkStats: getLinkStatsUseCase({ links }) };
}

describe('getLinkStats', () => {
  it('un enlace sin clics tiene las 24 horas a 0 y las listas vacías', async () => {
    const { getLinkStats } = setup();

    expect(await getLinkStats(code)).toEqual({
      ok: true,
      value: { code, totalClicks: 0, byCountry: [], byDevice: [], byHour: zeroHours },
    });
  });

  it('no encuentra un código que no existe', async () => {
    const { getLinkStats } = setup([]);

    expect(await getLinkStats(code)).toEqual({ ok: false, error: 'not-found' });
  });

  it('cuenta por país, dispositivo y hora UTC, y rellena las horas sin clics', async () => {
    const { click, getLinkStats } = setup();
    await click('2026-12-01T03:15:00Z', 'mobile', 'AR');
    await click('2026-12-01T03:45:00Z', 'mobile', 'AR');
    await click('2026-12-02T23:59:59Z', 'desktop', null);

    const result = await getLinkStats(code);

    const byHour = zeroHours.map((entry) =>
      entry.hour === 3 ? { hour: 3, clicks: 2 } : entry.hour === 23 ? { hour: 23, clicks: 1 } : entry,
    );
    expect(result).toEqual({
      ok: true,
      value: {
        code,
        totalClicks: 3,
        byCountry: [
          { country: 'AR', clicks: 2 },
          { country: null, clicks: 1 },
        ],
        byDevice: [
          { device: 'mobile', clicks: 2 },
          { device: 'desktop', clicks: 1 },
        ],
        byHour,
      },
    });
  });

  it('ordena de más a menos clics; en empate por clave ascendente y el país desconocido al final', async () => {
    const { click, getLinkStats } = setup();
    await click('2026-12-01T10:00:00Z', 'tablet', null);
    await click('2026-12-01T10:00:00Z', 'other', 'UY');
    await click('2026-12-01T10:00:00Z', 'desktop', 'AR');
    await click('2026-12-01T10:00:00Z', 'mobile', 'ES');
    await click('2026-12-01T10:00:00Z', 'mobile', 'ES');

    const result = await getLinkStats(code);

    expect(result.ok && result.value.byCountry).toEqual([
      { country: 'ES', clicks: 2 },
      { country: 'AR', clicks: 1 },
      { country: 'UY', clicks: 1 },
      { country: null, clicks: 1 },
    ]);
    expect(result.ok && result.value.byDevice).toEqual([
      { device: 'mobile', clicks: 2 },
      { device: 'desktop', clicks: 1 },
      { device: 'other', clicks: 1 },
      { device: 'tablet', clicks: 1 },
    ]);
  });

  it('el total es el contador del enlace, aunque haya clics sin detalle', async () => {
    const { click, getLinkStats } = setup([{ ...link, clicks: 5 }]);
    await click('2026-12-01T10:00:00Z', 'desktop', null);

    const result = await getLinkStats(code);

    expect(result.ok && result.value.totalClicks).toBe(6);
    expect(result.ok && result.value.byDevice).toEqual([{ device: 'desktop', clicks: 1 }]);
  });

  it('da las estadísticas de un enlace caducado', async () => {
    const { getLinkStats } = setup([{ ...link, expiresAt: new Date('2026-11-02T00:00:00Z') }]);

    expect((await getLinkStats(code)).ok).toBe(true);
  });
});

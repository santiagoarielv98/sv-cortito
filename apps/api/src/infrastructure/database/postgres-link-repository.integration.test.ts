import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Link } from '../../domain/link.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { connectTestDatabase } from '../../test-support/database.ts';
import { postgresLinkRepository } from './postgres-link-repository.ts';
import { clicks } from './schema.ts';

const { pool, db, truncate } = connectTestDatabase();
const repository = postgresLinkRepository(db);

function aLink(code: string, overrides: Partial<Link> = {}): Link {
  return {
    code: code as ShortCode,
    targetUrl: 'https://example.com/',
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    expiresAt: null,
    clicks: 0,
    ...overrides,
  };
}

beforeEach(truncate);
afterAll(() => pool.end());

describe('postgresLinkRepository', () => {
  it('guarda y recupera un enlace tal cual', async () => {
    const link = aLink('abc1234', { expiresAt: new Date('2026-12-08T00:00:00.000Z') });

    expect(await repository.insert(link)).toEqual({ ok: true, value: undefined });
    expect(await repository.findByCode(link.code)).toEqual(link);
  });

  it('devuelve null si el código no existe', async () => {
    expect(await repository.findByCode('nope123' as ShortCode)).toBeNull();
  });

  it('rechaza un código repetido', async () => {
    await repository.insert(aLink('mi-evento'));

    expect(await repository.insert(aLink('mi-evento', { targetUrl: 'https://otro.example/' }))).toEqual({
      ok: false,
      error: 'code-taken',
    });
    expect((await repository.findByCode('mi-evento' as ShortCode))?.targetUrl).toBe('https://example.com/');
  });

  it('con 10 altas simultáneas del mismo alias solo gana una', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repository.insert(aLink('carrera', { targetUrl: `https://example.com/${String(i)}` })),
      ),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toHaveLength(9);
  });

  it('registra el clic: suma el contador y guarda la fila con hora, dispositivo y país', async () => {
    const link = aLink('visitado');
    await repository.insert(link);
    const clickedAt = new Date('2026-12-02T08:30:00.000Z');

    await repository.recordClick({ code: link.code, clickedAt, device: 'tablet', country: 'AR' });

    expect((await repository.findByCode(link.code))?.clicks).toBe(1);
    const row = {
      linkCode: clicks.linkCode,
      clickedAt: clicks.clickedAt,
      device: clicks.device,
      country: clicks.country,
    };
    expect(await db.select(row).from(clicks)).toEqual([
      { linkCode: 'visitado', clickedAt, device: 'tablet', country: 'AR' },
    ]);
  });

  it('si la fila del clic no se puede guardar, el contador no cambia', async () => {
    const link = aLink('atomico');
    await repository.insert(link);

    // char(2): un país de tres letras hace fallar el INSERT dentro de la transacción.
    await expect(
      repository.recordClick({ code: link.code, clickedAt: new Date(), device: 'desktop', country: 'ARG' }),
    ).rejects.toThrow();

    expect((await repository.findByCode(link.code))?.clicks).toBe(0);
    expect(await db.select().from(clicks)).toEqual([]);
  });

  it('cuenta los clics de un enlace por país, dispositivo y hora UTC, junto al contador', async () => {
    const link = aLink('contado', { clicks: 2 });
    const other = aLink('ajeno01');
    await repository.insert(link);
    await repository.insert(other);
    const click = (code: ShortCode, at: string, device: 'desktop' | 'mobile', country: string | null) =>
      repository.recordClick({ code, clickedAt: new Date(at), device, country });
    await click(link.code, '2026-12-01T00:10:00Z', 'mobile', 'AR');
    await click(link.code, '2026-12-01T00:50:00Z', 'mobile', null);
    await click(link.code, '2026-12-02T23:30:00Z', 'desktop', 'AR');
    await click(other.code, '2026-12-01T05:00:00Z', 'desktop', 'ES');

    const counts = await repository.countClicks(link.code);

    const byKey = <T>(items: T[], key: (item: T) => string) =>
      items.toSorted((a, b) => (key(a) < key(b) ? -1 : 1));
    expect(counts?.totalClicks).toBe(5);
    expect(byKey(counts?.byCountry ?? [], (row) => String(row.country))).toEqual([
      { country: 'AR', clicks: 2 },
      { country: null, clicks: 1 },
    ]);
    expect(byKey(counts?.byDevice ?? [], (row) => row.device)).toEqual([
      { device: 'desktop', clicks: 1 },
      { device: 'mobile', clicks: 2 },
    ]);
    expect(byKey(counts?.byHour ?? [], (row) => String(row.hour).padStart(2, '0'))).toEqual([
      { hour: 0, clicks: 2 },
      { hour: 23, clicks: 1 },
    ]);
  });

  it('no cuenta clics de un enlace que no existe', async () => {
    expect(await repository.countClicks('nope123' as ShortCode)).toBeNull();
  });

  it('lista los más recientes primero y respeta el límite', async () => {
    await repository.insert(aLink('viejo01', { createdAt: new Date('2026-11-01T00:00:00Z') }));
    await repository.insert(aLink('nuevo01', { createdAt: new Date('2026-12-01T00:00:00Z') }));
    await repository.insert(aLink('medio01', { createdAt: new Date('2026-11-15T00:00:00Z') }));

    const recent = await repository.listRecent(2);

    expect(recent.map((link) => link.code)).toEqual(['nuevo01', 'medio01']);
  });
});

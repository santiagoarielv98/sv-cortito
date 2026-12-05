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

  it('lista los más recientes primero y respeta el límite', async () => {
    await repository.insert(aLink('viejo01', { createdAt: new Date('2026-11-01T00:00:00Z') }));
    await repository.insert(aLink('nuevo01', { createdAt: new Date('2026-12-01T00:00:00Z') }));
    await repository.insert(aLink('medio01', { createdAt: new Date('2026-11-15T00:00:00Z') }));

    const recent = await repository.listRecent(2);

    expect(recent.map((link) => link.code)).toEqual(['nuevo01', 'medio01']);
  });
});

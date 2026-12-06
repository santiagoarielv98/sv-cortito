import { randomUUID } from 'node:crypto';
import { asc } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Click } from '../../domain/click.ts';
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

function aClick(code: string, overrides: Partial<Click> = {}): Click {
  return {
    eventId: randomUUID(),
    code: code as ShortCode,
    clickedAt: new Date('2026-12-02T08:30:00.000Z'),
    device: 'desktop',
    country: null,
    ...overrides,
  };
}

const clickRow = {
  eventId: clicks.eventId,
  linkCode: clicks.linkCode,
  clickedAt: clicks.clickedAt,
  device: clicks.device,
  country: clicks.country,
};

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

  it('registra el clic: suma el contador y guarda la fila con id de evento, hora, dispositivo y país', async () => {
    await repository.insert(aLink('visitado'));
    const click = aClick('visitado', { device: 'tablet', country: 'AR' });

    await repository.recordClicks([click]);

    expect((await repository.findByCode(click.code))?.clicks).toBe(1);
    expect(await db.select(clickRow).from(clicks)).toEqual([
      {
        eventId: click.eventId,
        linkCode: 'visitado',
        clickedAt: click.clickedAt,
        device: 'tablet',
        country: 'AR',
      },
    ]);
  });

  it('el mismo evento escrito dos veces, en el mismo lote o en otra llamada, suma 1 y deja 1 fila', async () => {
    await repository.insert(aLink('repetido'));
    const click = aClick('repetido');

    await repository.recordClicks([click, click]);
    await repository.recordClicks([click]);

    expect((await repository.findByCode(click.code))?.clicks).toBe(1);
    expect(await db.select({ eventId: clicks.eventId }).from(clicks)).toEqual([{ eventId: click.eventId }]);
  });

  it('un lote con clics de varios enlaces suma a cada contador lo suyo y guarda cada fila', async () => {
    await repository.insert(aLink('primero', { clicks: 5 }));
    await repository.insert(aLink('segundo'));
    const batch = [
      aClick('segundo', { device: 'mobile', country: 'UY', clickedAt: new Date('2026-12-02T01:00:00.000Z') }),
      aClick('primero', {
        device: 'desktop',
        country: null,
        clickedAt: new Date('2026-12-02T02:00:00.000Z'),
      }),
      aClick('segundo', { device: 'tablet', country: 'ES', clickedAt: new Date('2026-12-02T03:00:00.000Z') }),
    ];

    await repository.recordClicks(batch);

    expect((await repository.findByCode('primero' as ShortCode))?.clicks).toBe(6);
    expect((await repository.findByCode('segundo' as ShortCode))?.clicks).toBe(2);
    expect(await db.select(clickRow).from(clicks).orderBy(asc(clicks.clickedAt))).toEqual(
      batch.map((click) => ({
        eventId: click.eventId,
        linkCode: click.code,
        clickedAt: click.clickedAt,
        device: click.device,
        country: click.country,
      })),
    );
  });

  it('si una fila del lote no se puede guardar, no queda nada del lote', async () => {
    await repository.insert(aLink('atomico'));
    await repository.insert(aLink('vecino1'));

    // char(2): un país de tres letras hace fallar el INSERT dentro de la transacción.
    await expect(
      repository.recordClicks([aClick('vecino1'), aClick('atomico', { country: 'ARG' }), aClick('atomico')]),
    ).rejects.toThrow();

    expect((await repository.findByCode('atomico' as ShortCode))?.clicks).toBe(0);
    expect((await repository.findByCode('vecino1' as ShortCode))?.clicks).toBe(0);
    expect(await db.select().from(clicks)).toEqual([]);
  });

  it('un lote vacío no hace nada', async () => {
    await repository.insert(aLink('quieto1'));

    await repository.recordClicks([]);

    expect((await repository.findByCode('quieto1' as ShortCode))?.clicks).toBe(0);
    expect(await db.select().from(clicks)).toEqual([]);
  });

  it('100 lotes simultáneos de un clic del mismo enlace dan contador 100 y 100 filas', async () => {
    await repository.insert(aLink('popular'));

    await Promise.all(Array.from({ length: 100 }, () => repository.recordClicks([aClick('popular')])));

    expect((await repository.findByCode('popular' as ShortCode))?.clicks).toBe(100);
    expect(await db.select({ eventId: clicks.eventId }).from(clicks)).toHaveLength(100);
  });

  it('dos lotes simultáneos con los mismos eventos en distinto orden no se bloquean ni duplican', async () => {
    await repository.insert(aLink('cruce01'));
    await repository.insert(aLink('cruce02'));
    const batch = Array.from({ length: 20 }, (_, i) => aClick(i % 2 === 0 ? 'cruce01' : 'cruce02'));

    await Promise.all([repository.recordClicks(batch), repository.recordClicks(batch.toReversed())]);

    expect((await repository.findByCode('cruce01' as ShortCode))?.clicks).toBe(10);
    expect((await repository.findByCode('cruce02' as ShortCode))?.clicks).toBe(10);
    expect(await db.select({ eventId: clicks.eventId }).from(clicks)).toHaveLength(20);
  });

  it('cuenta los clics de un enlace por país, dispositivo y hora UTC, junto al contador', async () => {
    const link = aLink('contado', { clicks: 2 });
    const other = aLink('ajeno01');
    await repository.insert(link);
    await repository.insert(other);
    const click = (code: ShortCode, at: string, device: 'desktop' | 'mobile', country: string | null) =>
      repository.recordClicks([aClick(code, { clickedAt: new Date(at), device, country })]);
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

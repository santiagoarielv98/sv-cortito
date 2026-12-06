import { describe, expect, it } from 'vitest';
import type { Click } from '../domain/click.ts';
import type { Link } from '../domain/link.ts';
import type { ShortCode } from '../domain/short-code.ts';
import { inMemoryLinkRepository } from './in-memory-link-repository.ts';

const code = 'abc1234' as ShortCode;
const link: Link = {
  code,
  targetUrl: 'https://example.com/',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  expiresAt: null,
  clicks: 0,
};
const click: Click = {
  eventId: '6f1c2b9e-8a47-4d3f-b2e1-0c5a9d7e4f01',
  code,
  clickedAt: new Date('2026-12-01T12:00:00Z'),
  device: 'mobile',
  country: 'AR',
};

// Es el doble de los tests unitarios: si no imita la idempotencia de Postgres, esos tests mienten.
describe('inMemoryLinkRepository.recordClicks', () => {
  it('un evento repetido, en el mismo lote o en otra llamada, suma una vez y deja una fila', async () => {
    const links = inMemoryLinkRepository([link]);

    await links.recordClicks([click, click]);
    await links.recordClicks([click]);

    expect(links.all()[0]?.clicks).toBe(1);
    expect(links.recordedClicks()).toEqual([click]);
  });

  it('si un clic del lote es de un enlace que no existe, no queda nada del lote', async () => {
    const links = inMemoryLinkRepository([link]);
    const orphan: Click = {
      ...click,
      eventId: '6f1c2b9e-8a47-4d3f-b2e1-0c5a9d7e4f02',
      code: 'nope123' as ShortCode,
    };

    await expect(links.recordClicks([click, orphan])).rejects.toThrow();

    expect(links.all()[0]?.clicks).toBe(0);
    expect(links.recordedClicks()).toEqual([]);
  });
});

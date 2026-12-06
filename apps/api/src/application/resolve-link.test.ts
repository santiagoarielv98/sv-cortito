import { describe, expect, it } from 'vitest';
import type { Link } from '../domain/link.ts';
import type { ShortCode } from '../domain/short-code.ts';
import { inMemoryLinkRepository } from '../test-support/in-memory-link-repository.ts';
import { resolveLinkUseCase } from './resolve-link.ts';

const now = new Date('2026-12-01T12:00:00Z');
const code = 'abc1234' as ShortCode;
const link: Link = {
  code,
  targetUrl: 'https://example.com/',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  expiresAt: null,
  clicks: 0,
};
const iPhone =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const unknownVisit = { userAgent: null, country: null };
const eventIds = ['0b8f4a52-3c1e-4d7a-9f60-2e5b7c9d1a01', '0b8f4a52-3c1e-4d7a-9f60-2e5b7c9d1a02'];

function setup(initial: Link[]) {
  const links = inMemoryLinkRepository(initial);
  const pending = [...eventIds];
  const generateEventId = () => pending.shift() ?? 'sin-id';
  return { links, resolveLink: resolveLinkUseCase({ links, clock: () => now, generateEventId }) };
}

describe('resolveLink', () => {
  it('devuelve el destino y cuenta el clic', async () => {
    const { links, resolveLink } = setup([link]);

    expect(await resolveLink(code, unknownVisit)).toEqual({ ok: true, value: 'https://example.com/' });
    await resolveLink(code, unknownVisit);

    expect(links.all()[0]?.clicks).toBe(2);
  });

  it('registra el clic con un id de evento nuevo, la hora del reloj, el dispositivo y el país', async () => {
    const { links, resolveLink } = setup([link]);

    await resolveLink(code, { userAgent: iPhone, country: 'AR' });
    await resolveLink(code, unknownVisit);

    expect(links.recordedClicks()).toEqual([
      { eventId: eventIds[0], code, clickedAt: now, device: 'mobile', country: 'AR' },
      { eventId: eventIds[1], code, clickedAt: now, device: 'other', country: null },
    ]);
  });

  it('no encuentra un código que no existe', async () => {
    const { links, resolveLink } = setup([]);

    expect(await resolveLink(code, unknownVisit)).toEqual({ ok: false, error: 'not-found' });
    expect(links.recordedClicks()).toEqual([]);
  });

  it('no redirige ni cuenta un enlace caducado', async () => {
    const { links, resolveLink } = setup([{ ...link, expiresAt: now }]);

    expect(await resolveLink(code, unknownVisit)).toEqual({ ok: false, error: 'expired' });
    expect(links.all()[0]?.clicks).toBe(0);
    expect(links.recordedClicks()).toEqual([]);
  });
});

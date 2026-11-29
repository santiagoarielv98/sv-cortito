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

function setup(initial: Link[]) {
  const links = inMemoryLinkRepository(initial);
  return { links, resolveLink: resolveLinkUseCase({ links, clock: () => now }) };
}

describe('resolveLink', () => {
  it('devuelve el destino y cuenta el clic', async () => {
    const { links, resolveLink } = setup([link]);

    expect(await resolveLink(code)).toEqual({ ok: true, value: 'https://example.com/' });
    await resolveLink(code);

    expect(links.all()[0]?.clicks).toBe(2);
  });

  it('no encuentra un código que no existe', async () => {
    const { resolveLink } = setup([]);

    expect(await resolveLink(code)).toEqual({ ok: false, error: 'not-found' });
  });

  it('no redirige ni cuenta un enlace caducado', async () => {
    const { links, resolveLink } = setup([{ ...link, expiresAt: now }]);

    expect(await resolveLink(code)).toEqual({ ok: false, error: 'expired' });
    expect(links.all()[0]?.clicks).toBe(0);
  });
});

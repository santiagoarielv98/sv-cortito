import { describe, expect, it } from 'vitest';
import { isExpired, MAX_URL_LENGTH, newLink, type Link } from './link.ts';
import type { ShortCode } from './short-code.ts';

const now = new Date('2026-12-01T12:00:00Z');
const code = 'abc1234' as ShortCode;
const ownHost = 'cortito.dev';

function build(targetUrl: string, expiresAt: Date | null = null) {
  return newLink({ code, targetUrl, expiresAt, now, ownHost });
}

describe('newLink', () => {
  it('crea el enlace con cero clics', () => {
    expect(build('https://example.com/a?b=1')).toEqual({
      ok: true,
      value: { code, targetUrl: 'https://example.com/a?b=1', createdAt: now, expiresAt: null, clicks: 0 },
    });
  });

  it('normaliza la URL', () => {
    const link = build('HTTPS://Example.com');
    expect(link.ok && link.value.targetUrl).toBe('https://example.com/');
  });

  it.each([
    ['no-es-una-url', 'invalid-url'],
    ['example.com', 'invalid-url'],
    ['javascript:alert(1)', 'unsupported-protocol'],
    ['ftp://example.com', 'unsupported-protocol'],
    ['https://cortito.dev/otro', 'self-referencing-url'],
    [`https://example.com/${'a'.repeat(MAX_URL_LENGTH)}`, 'url-too-long'],
  ])('rechaza %s con %s', (url, error) => {
    expect(build(url)).toEqual({ ok: false, error });
  });

  it('rechaza una caducidad que no está en el futuro', () => {
    expect(build('https://example.com', now)).toEqual({ ok: false, error: 'expiry-not-in-future' });
    expect(build('https://example.com', new Date('2026-11-30T00:00:00Z'))).toEqual({
      ok: false,
      error: 'expiry-not-in-future',
    });
  });

  it('acepta una caducidad futura', () => {
    const expiresAt = new Date('2026-12-02T00:00:00Z');
    const link = build('https://example.com', expiresAt);
    expect(link.ok && link.value.expiresAt).toEqual(expiresAt);
  });
});

describe('isExpired', () => {
  const link: Link = { code, targetUrl: 'https://example.com/', createdAt: now, expiresAt: null, clicks: 0 };

  it('un enlace sin caducidad nunca caduca', () => {
    expect(isExpired(link, new Date('2100-01-01'))).toBe(false);
  });

  it('caduca justo al llegar la fecha', () => {
    const expiresAt = new Date('2026-12-02T00:00:00Z');
    expect(isExpired({ ...link, expiresAt }, new Date('2026-12-01T23:59:59Z'))).toBe(false);
    expect(isExpired({ ...link, expiresAt }, expiresAt)).toBe(true);
  });
});

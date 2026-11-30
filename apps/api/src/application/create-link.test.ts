import { describe, expect, it } from 'vitest';
import type { Link } from '../domain/link.ts';
import type { ShortCode } from '../domain/short-code.ts';
import { inMemoryLinkRepository } from '../test-support/in-memory-link-repository.ts';
import { createLinkUseCase, MAX_GENERATION_ATTEMPTS } from './create-link.ts';

const now = new Date('2026-12-01T12:00:00Z');

function setup({ codes = ['gen0001'], existing = [] as Link[] } = {}) {
  const links = inMemoryLinkRepository(existing);
  const queue = [...codes];
  let generated = 0;
  const createLink = createLinkUseCase({
    links,
    clock: () => now,
    generateCode: () => {
      generated++;
      return (queue.shift() ?? 'fallback') as ShortCode;
    },
    ownHost: 'cortito.dev',
  });
  return { links, createLink, generatedCount: () => generated };
}

const existingLink = (code: string): Link => ({
  code: code as ShortCode,
  targetUrl: 'https://old.example/',
  createdAt: now,
  expiresAt: null,
  clicks: 0,
});

describe('createLink', () => {
  it('crea un enlace con código generado', async () => {
    const { links, createLink } = setup();

    const result = await createLink({ targetUrl: 'https://example.com' });

    expect(result).toEqual({
      ok: true,
      value: {
        code: 'gen0001',
        targetUrl: 'https://example.com/',
        createdAt: now,
        expiresAt: null,
        clicks: 0,
      },
    });
    expect(links.all()).toHaveLength(1);
  });

  it('reintenta si el código generado ya existe', async () => {
    const { createLink, generatedCount } = setup({
      codes: ['taken01', 'gen0002'],
      existing: [existingLink('taken01')],
    });

    const result = await createLink({ targetUrl: 'https://example.com' });

    expect(result.ok && result.value.code).toBe('gen0002');
    expect(generatedCount()).toBe(2);
  });

  it(`se rinde tras ${String(MAX_GENERATION_ATTEMPTS)} colisiones seguidas`, async () => {
    const { createLink, generatedCount } = setup({
      codes: ['taken01', 'taken01', 'taken01', 'gen0002'],
      existing: [existingLink('taken01')],
    });

    expect(await createLink({ targetUrl: 'https://example.com' })).toEqual({
      ok: false,
      error: 'code-generation-failed',
    });
    expect(generatedCount()).toBe(MAX_GENERATION_ATTEMPTS);
  });

  it('usa el alias si se pide', async () => {
    const { createLink, generatedCount } = setup();

    const result = await createLink({ targetUrl: 'https://example.com', alias: 'mi-evento' });

    expect(result.ok && result.value.code).toBe('mi-evento');
    expect(generatedCount()).toBe(0);
  });

  it('rechaza un alias repetido sin reintentar', async () => {
    const { createLink } = setup({ existing: [existingLink('mi-evento')] });

    expect(await createLink({ targetUrl: 'https://example.com', alias: 'mi-evento' })).toEqual({
      ok: false,
      error: 'alias-taken',
    });
  });

  it('rechaza un alias mal formado', async () => {
    const { createLink } = setup();

    expect(await createLink({ targetUrl: 'https://example.com', alias: 'a b' })).toEqual({
      ok: false,
      error: 'invalid-alias-format',
    });
  });

  it('rechaza una URL inválida sin guardar nada', async () => {
    const { links, createLink } = setup();

    expect(await createLink({ targetUrl: 'no-es-una-url' })).toEqual({ ok: false, error: 'invalid-url' });
    expect(links.all()).toHaveLength(0);
  });

  it('guarda la caducidad si es futura', async () => {
    const { createLink } = setup();
    const expiresAt = new Date('2026-12-08T12:00:00Z');

    const result = await createLink({ targetUrl: 'https://example.com', expiresAt });

    expect(result.ok && result.value.expiresAt).toEqual(expiresAt);
  });

  it('rechaza una caducidad pasada', async () => {
    const { createLink } = setup();

    expect(
      await createLink({ targetUrl: 'https://example.com', expiresAt: new Date('2026-11-01T00:00:00Z') }),
    ).toEqual({ ok: false, error: 'expiry-not-in-future' });
  });
});

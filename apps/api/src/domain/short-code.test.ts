import { describe, expect, it } from 'vitest';
import {
  BASE62,
  GENERATED_CODE_LENGTH,
  generateShortCode,
  parseAlias,
  parseShortCode,
} from './short-code.ts';

describe('parseAlias', () => {
  it.each(['mi-evento', 'Promo_2026', 'abc', 'a'.repeat(32)])('acepta %s', (alias) => {
    expect(parseAlias(alias)).toEqual({ ok: true, value: alias });
  });

  it.each(['ab', 'a'.repeat(33), 'con espacio', 'ñandú', 'a/b', 'a.b', ''])(
    'rechaza el formato de "%s"',
    (alias) => {
      expect(parseAlias(alias)).toEqual({ ok: false, error: 'invalid-alias-format' });
    },
  );

  it.each(['api', 'docs', 'HEALTH', 'assets'])('rechaza el alias reservado %s', (alias) => {
    expect(parseAlias(alias)).toEqual({ ok: false, error: 'reserved-alias' });
  });
});

describe('parseShortCode', () => {
  it('acepta un código generado o un alias', () => {
    expect(parseShortCode('x7kA9b2')).toBe('x7kA9b2');
    expect(parseShortCode('mi-evento')).toBe('mi-evento');
  });

  it('rechaza lo que no puede ser un código', () => {
    expect(parseShortCode('favicon.ico')).toBeNull();
    expect(parseShortCode('')).toBeNull();
  });
});

describe('generateShortCode', () => {
  it('genera 7 caracteres base62', () => {
    const code = generateShortCode((size) => Uint8Array.from({ length: size }, (_, i) => i * 11));
    expect(code).toHaveLength(GENERATED_CODE_LENGTH);
    expect(code).toMatch(new RegExp(`^[${BASE62}]+$`));
  });

  it('usa el byte módulo 62', () => {
    expect(generateShortCode(() => new Uint8Array([62, 63, 123, 124, 185, 186, 247]))).toBe('01Z0Z0Z');
  });

  it('descarta los bytes que sesgarían la distribución y pide más', () => {
    const batches = [new Uint8Array([255, 250, 248, 0, 1, 2, 3]), new Uint8Array([4, 5, 6, 7, 8, 9, 10])];
    const randomBytes = (): Uint8Array => batches.shift() ?? new Uint8Array(7);

    expect(generateShortCode(randomBytes)).toBe('0123456');
  });
});

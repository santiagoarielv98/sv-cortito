import { err, ok, type Result } from './result.ts';

declare const shortCodeBrand: unique symbol;
/** Código ya validado. Solo se obtiene con las funciones de este módulo. */
export type ShortCode = string & { readonly [shortCodeBrand]: true };

export const BASE62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GENERATED_CODE_LENGTH = 7;

const ALIAS_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
// Rutas de la propia aplicación: un alias con ese nombre las taparía.
const RESERVED_ALIASES = new Set(['api', 'docs', 'health', 'assets', 'app', 'admin', 'static']);
// 248 = 62 × 4. Descartar los bytes 248-255 evita que los primeros caracteres de BASE62 salgan más.
const UNBIASED_BYTE_LIMIT = 248;

export type AliasError = 'invalid-alias-format' | 'reserved-alias';
export type RandomBytes = (size: number) => Uint8Array;

export function parseAlias(input: string): Result<ShortCode, AliasError> {
  if (!ALIAS_PATTERN.test(input)) return err('invalid-alias-format');
  if (RESERVED_ALIASES.has(input.toLowerCase())) return err('reserved-alias');
  return ok(input as ShortCode);
}

/** Para códigos que llegan en una URL: si no tienen forma de código, seguro que no existen. */
export function parseShortCode(input: string): ShortCode | null {
  return CODE_PATTERN.test(input) ? (input as ShortCode) : null;
}

export function generateShortCode(randomBytes: RandomBytes): ShortCode {
  let code = '';
  while (code.length < GENERATED_CODE_LENGTH) {
    for (const byte of randomBytes(GENERATED_CODE_LENGTH)) {
      if (byte < UNBIASED_BYTE_LIMIT && code.length < GENERATED_CODE_LENGTH) {
        code += BASE62.charAt(byte % BASE62.length);
      }
    }
  }
  return code as ShortCode;
}

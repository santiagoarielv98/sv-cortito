import { describe, expect, it } from 'vitest';
import { isDataOrIntegrityError, rootErrorMessage, sqlStateOf } from './postgres-errors.ts';

// Así llegan los errores de pg a través de Drizzle: un Error con la consulta y los parámetros en el
// mensaje y el error de Postgres (con su SQLSTATE en `code`) en `cause`.
function drizzleError(cause: unknown): Error {
  return new Error('Failed query: insert into "clicks" … params: 6f1c…,codigo', { cause });
}

function postgresError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe('errores de Postgres', () => {
  it('encuentra el SQLSTATE dentro del error de Drizzle', () => {
    const error = drizzleError(postgresError('23503', 'violates foreign key constraint'));

    expect(sqlStateOf(error)).toBe('23503');
  });

  it('no confunde un código de Node (ECONNREFUSED) con un SQLSTATE', () => {
    const error = drizzleError(postgresError('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:5432'));

    expect(sqlStateOf(error)).toBeNull();
  });

  it.each([
    ['22P02', true],
    ['22001', true],
    ['23505', true],
    ['23503', true],
    ['08006', false],
    ['57P01', false],
    ['40001', false],
  ])('SQLSTATE %s es de datos o de integridad: %s', (code, expected) => {
    expect(isDataOrIntegrityError(drizzleError(postgresError(code, 'fallo')))).toBe(expected);
  });

  it('un error sin SQLSTATE (conexión, timeout) no es de datos ni de integridad', () => {
    expect(isDataOrIntegrityError(drizzleError(new Error('Connection terminated unexpectedly')))).toBe(false);
    expect(isDataOrIntegrityError('texto')).toBe(false);
  });

  it('el mensaje de la causa más interna no lleva la consulta ni los parámetros', () => {
    const error = drizzleError(new Error('Connection terminated unexpectedly'));

    expect(rootErrorMessage(error)).toBe('Connection terminated unexpectedly');
    expect(rootErrorMessage('texto')).toBe('texto');
  });
});

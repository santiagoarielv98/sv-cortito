import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

const validEnv = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  ADMIN_API_KEY: 'k'.repeat(32),
};

describe('loadConfig', () => {
  it('aplica los valores por defecto', () => {
    expect(loadConfig(validEnv)).toEqual({
      databaseUrl: 'postgres://u:p@localhost:5432/db',
      port: 3000,
      logLevel: 'info',
      publicBaseUrl: new URL('http://localhost:3000'),
      adminApiKey: 'k'.repeat(32),
      webDistDir: null,
    });
  });

  it('falla si falta DATABASE_URL', () => {
    expect(() => loadConfig({ ADMIN_API_KEY: validEnv.ADMIN_API_KEY })).toThrow(/DATABASE_URL/);
  });

  it('falla si DATABASE_URL no es de Postgres', () => {
    expect(() => loadConfig({ ...validEnv, DATABASE_URL: 'mysql://u:p@localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('falla si la clave de administración es corta', () => {
    expect(() => loadConfig({ ...validEnv, ADMIN_API_KEY: 'corta' })).toThrow(/ADMIN_API_KEY/);
  });
});

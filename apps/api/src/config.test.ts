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
      redisUrl: null,
      linkCacheTtlSeconds: 300,
      rateLimitPerMinute: 0,
      clickQueueEnabled: false,
    });
  });

  it('CLICK_QUEUE_ENABLED=true activa la cola si hay REDIS_URL', () => {
    const config = loadConfig({
      ...validEnv,
      REDIS_URL: 'redis://localhost:6379',
      CLICK_QUEUE_ENABLED: 'true',
    });
    expect(config.clickQueueEnabled).toBe(true);
  });

  it('CLICK_QUEUE_ENABLED=false la deja desactivada aunque haya Redis', () => {
    const config = loadConfig({
      ...validEnv,
      REDIS_URL: 'redis://localhost:6379',
      CLICK_QUEUE_ENABLED: 'false',
    });
    expect(config.clickQueueEnabled).toBe(false);
  });

  it('no arranca si se pide la cola sin REDIS_URL, en vez de escribir los clics como si no la hubiera', () => {
    expect(() => loadConfig({ ...validEnv, CLICK_QUEUE_ENABLED: 'true' })).toThrow(
      /CLICK_QUEUE_ENABLED.*REDIS_URL/,
    );
  });

  it('falla si CLICK_QUEUE_ENABLED no es exactamente true o false', () => {
    for (const value of ['yes', '1', '', 'TRUE']) {
      expect(() =>
        loadConfig({ ...validEnv, REDIS_URL: 'redis://localhost:6379', CLICK_QUEUE_ENABLED: value }),
      ).toThrow(/CLICK_QUEUE_ENABLED/);
    }
  });

  it('RATE_LIMIT_PER_MINUTE activa el límite si hay REDIS_URL', () => {
    const config = loadConfig({
      ...validEnv,
      REDIS_URL: 'redis://localhost:6379',
      RATE_LIMIT_PER_MINUTE: '100',
    });
    expect(config.rateLimitPerMinute).toBe(100);
  });

  it('no arranca si se pide el límite sin REDIS_URL, en vez de creer que hay protección', () => {
    expect(() => loadConfig({ ...validEnv, RATE_LIMIT_PER_MINUTE: '100' })).toThrow(
      /RATE_LIMIT_PER_MINUTE.*REDIS_URL/,
    );
  });

  it('RATE_LIMIT_PER_MINUTE a 0 no necesita Redis', () => {
    expect(loadConfig({ ...validEnv, RATE_LIMIT_PER_MINUTE: '0' }).rateLimitPerMinute).toBe(0);
  });

  it('falla si RATE_LIMIT_PER_MINUTE no es un entero de 0 en adelante o está vacía', () => {
    for (const value of ['-1', '1.5', 'cien', '']) {
      expect(() =>
        loadConfig({ ...validEnv, REDIS_URL: 'redis://localhost:6379', RATE_LIMIT_PER_MINUTE: value }),
      ).toThrow(/RATE_LIMIT_PER_MINUTE/);
    }
  });

  it('acepta REDIS_URL con redis:// o rediss://', () => {
    expect(loadConfig({ ...validEnv, REDIS_URL: 'redis://localhost:6379' }).redisUrl).toBe(
      'redis://localhost:6379',
    );
    expect(loadConfig({ ...validEnv, REDIS_URL: 'rediss://u:p@cache.example:6380' }).redisUrl).toBe(
      'rediss://u:p@cache.example:6380',
    );
  });

  it('falla si REDIS_URL no es de Redis', () => {
    expect(() => loadConfig({ ...validEnv, REDIS_URL: 'http://localhost:6379' })).toThrow(/REDIS_URL/);
  });

  it('LINK_CACHE_TTL_SECONDS a 0 desactiva la caché', () => {
    expect(loadConfig({ ...validEnv, LINK_CACHE_TTL_SECONDS: '0' }).linkCacheTtlSeconds).toBe(0);
  });

  it('falla si LINK_CACHE_TTL_SECONDS no es un entero de 0 en adelante', () => {
    for (const value of ['-1', '1.5', 'cinco']) {
      expect(() => loadConfig({ ...validEnv, LINK_CACHE_TTL_SECONDS: value })).toThrow(
        /LINK_CACHE_TTL_SECONDS/,
      );
    }
  });

  it('falla si LINK_CACHE_TTL_SECONDS está vacía, en vez de desactivar la caché en silencio', () => {
    expect(() => loadConfig({ ...validEnv, LINK_CACHE_TTL_SECONDS: '' })).toThrow(/LINK_CACHE_TTL_SECONDS/);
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

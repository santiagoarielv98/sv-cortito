import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createLinkUseCase } from '../../application/create-link.ts';
import { getLinkStatsUseCase } from '../../application/get-link-stats.ts';
import { listLinksUseCase } from '../../application/list-links.ts';
import { resolveLinkUseCase } from '../../application/resolve-link.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { inMemoryLinkRepository } from '../../test-support/in-memory-link-repository.ts';
import { createApp } from './app.ts';

function buildWebDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cortito-web-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>cortito</title>');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
  return dir;
}

function appServing(webDistDir: string) {
  const links = inMemoryLinkRepository();
  const clock = () => new Date();
  return createApp({
    isDatabaseReachable: () => Promise.resolve(true),
    createLink: createLinkUseCase({ links, clock, generateCode: () => 'abc1234' as ShortCode, ownHost: 'x' }),
    resolveLink: resolveLinkUseCase({ links, clock, generateEventId: randomUUID }),
    listLinks: listLinksUseCase({ links }),
    getLinkStats: getLinkStatsUseCase({ links }),
    publicBaseUrl: new URL('http://localhost'),
    adminApiKey: 'k'.repeat(32),
    logger: pino({ level: 'silent' }),
    webDistDir,
  });
}

describe('interfaz web', () => {
  const app = appServing(buildWebDist());

  it('sirve la página en / sin caché', async () => {
    const res = await app.request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
    expect(await res.text()).toContain('<title>cortito</title>');
  });

  it('sirve los archivos con hash con caché larga', async () => {
    const res = await app.request('/assets/index-abc.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('immutable');
  });

  it('sigue redirigiendo los códigos', async () => {
    expect((await app.request('/nada123')).status).toBe(404);
  });
});

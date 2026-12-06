import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { createLinkUseCase } from '../application/create-link.ts';
import { getLinkStatsUseCase } from '../application/get-link-stats.ts';
import { listLinksUseCase } from '../application/list-links.ts';
import type { LinkRepository } from '../application/ports.ts';
import { resolveLinkUseCase } from '../application/resolve-link.ts';
import type { ShortCode } from '../domain/short-code.ts';
import { createApp } from '../infrastructure/http/app.ts';
import type { RateLimit } from '../infrastructure/http/redirect-route.ts';

export const TEST_ADMIN_KEY = 'test-admin-key-with-at-least-32-chars';
export const TEST_BASE_URL = new URL('https://cortito.test');

type Options = {
  links: LinkRepository;
  now?: () => Date;
  codes?: string[];
  isDatabaseReachable?: () => Promise<boolean>;
  rateLimit?: RateLimit;
};

/** La app completa con dependencias controladas: reloj fijo y códigos predecibles. */
export function buildTestApp({
  links,
  now = () => new Date(),
  codes = [],
  isDatabaseReachable,
  rateLimit,
}: Options) {
  const queue = [...codes];
  let sequence = 0;
  const generateCode = () => (queue.shift() ?? `code${String(sequence++).padStart(3, '0')}`) as ShortCode;

  return createApp({
    isDatabaseReachable: isDatabaseReachable ?? (() => Promise.resolve(true)),
    createLink: createLinkUseCase({ links, clock: now, generateCode, ownHost: TEST_BASE_URL.host }),
    resolveLink: resolveLinkUseCase({ links, clock: now, generateEventId: randomUUID }),
    listLinks: listLinksUseCase({ links }),
    getLinkStats: getLinkStatsUseCase({ links }),
    publicBaseUrl: TEST_BASE_URL,
    adminApiKey: TEST_ADMIN_KEY,
    logger: pino({ level: 'silent' }),
    rateLimit: rateLimit ?? null,
  });
}

export const authHeaders = {
  Authorization: `Bearer ${TEST_ADMIN_KEY}`,
  'Content-Type': 'application/json',
};

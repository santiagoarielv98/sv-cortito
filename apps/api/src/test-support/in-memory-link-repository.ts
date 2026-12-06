import type { LinkRepository } from '../application/ports.ts';
import type { Click } from '../domain/click.ts';
import type { Link } from '../domain/link.ts';
import { err, ok } from '../domain/result.ts';

type InMemoryLinkRepository = LinkRepository & { all(): Link[]; recordedClicks(): Click[] };

function tally<K>(items: Click[], keyOf: (click: Click) => K): Map<K, number> {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return counts;
}

/** Doble de pruebas con el mismo contrato que el repositorio de Postgres. */
export function inMemoryLinkRepository(initial: Link[] = []): InMemoryLinkRepository {
  const byCode = new Map(initial.map((link) => [link.code, link]));
  const clicks: Click[] = [];

  return {
    insert(link) {
      if (byCode.has(link.code)) return Promise.resolve(err('code-taken'));
      byCode.set(link.code, link);
      return Promise.resolve(ok(undefined));
    },
    findByCode(code) {
      return Promise.resolve(byCode.get(code) ?? null);
    },
    recordClicks(batch) {
      // Como en Postgres (clave ajena y transacción): sin enlace no queda nada del lote.
      const missing = batch.find((click) => !byCode.has(click.code));
      if (missing !== undefined) return Promise.reject(new Error(`No existe el enlace ${missing.code}`));
      // Como ON CONFLICT (event_id) DO NOTHING: un evento ya registrado no suma ni deja otra fila.
      const seen = new Set(clicks.map((click) => click.eventId));
      for (const click of batch) {
        const link = byCode.get(click.code);
        if (link === undefined || seen.has(click.eventId)) continue;
        seen.add(click.eventId);
        byCode.set(click.code, { ...link, clicks: link.clicks + 1 });
        clicks.push(click);
      }
      return Promise.resolve();
    },
    listRecent(limit) {
      const sorted = [...byCode.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return Promise.resolve(sorted.slice(0, limit));
    },
    countClicks(code) {
      const link = byCode.get(code);
      if (link === undefined) return Promise.resolve(null);
      const ofLink = clicks.filter((click) => click.code === code);
      return Promise.resolve({
        totalClicks: link.clicks,
        byCountry: [...tally(ofLink, (click) => click.country)].map(([country, n]) => ({
          country,
          clicks: n,
        })),
        byDevice: [...tally(ofLink, (click) => click.device)].map(([device, n]) => ({ device, clicks: n })),
        byHour: [...tally(ofLink, (click) => click.clickedAt.getUTCHours())].map(([hour, n]) => ({
          hour,
          clicks: n,
        })),
      });
    },
    all() {
      return [...byCode.values()];
    },
    recordedClicks() {
      return [...clicks];
    },
  };
}

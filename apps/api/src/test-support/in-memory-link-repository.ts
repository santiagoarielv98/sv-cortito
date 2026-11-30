import type { LinkRepository } from '../application/ports.ts';
import type { Link } from '../domain/link.ts';
import { err, ok } from '../domain/result.ts';

/** Doble de pruebas con el mismo contrato que el repositorio de Postgres. */
export function inMemoryLinkRepository(initial: Link[] = []): LinkRepository & { all(): Link[] } {
  const byCode = new Map(initial.map((link) => [link.code, link]));

  return {
    insert(link) {
      if (byCode.has(link.code)) return Promise.resolve(err('code-taken'));
      byCode.set(link.code, link);
      return Promise.resolve(ok(undefined));
    },
    findByCode(code) {
      return Promise.resolve(byCode.get(code) ?? null);
    },
    incrementClicks(code) {
      const link = byCode.get(code);
      if (link) byCode.set(code, { ...link, clicks: link.clicks + 1 });
      return Promise.resolve();
    },
    listRecent(limit) {
      const sorted = [...byCode.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return Promise.resolve(sorted.slice(0, limit));
    },
    all() {
      return [...byCode.values()];
    },
  };
}

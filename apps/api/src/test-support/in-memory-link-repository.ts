import type { LinkRepository } from '../application/ports.ts';
import type { Click } from '../domain/click.ts';
import type { Link } from '../domain/link.ts';
import { err, ok } from '../domain/result.ts';

type InMemoryLinkRepository = LinkRepository & { all(): Link[]; recordedClicks(): Click[] };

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
    recordClick(click) {
      // Como en Postgres (clave ajena): sin enlace no hay ni contador ni fila.
      const link = byCode.get(click.code);
      if (link === undefined) return Promise.reject(new Error(`No existe el enlace ${click.code}`));
      byCode.set(click.code, { ...link, clicks: link.clicks + 1 });
      clicks.push(click);
      return Promise.resolve();
    },
    listRecent(limit) {
      const sorted = [...byCode.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return Promise.resolve(sorted.slice(0, limit));
    },
    all() {
      return [...byCode.values()];
    },
    recordedClicks() {
      return [...clicks];
    },
  };
}

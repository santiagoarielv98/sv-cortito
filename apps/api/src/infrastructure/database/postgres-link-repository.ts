import { desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { LinkRepository } from '../../application/ports.ts';
import type { Link } from '../../domain/link.ts';
import { err, ok } from '../../domain/result.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { links } from './schema.ts';

type LinkRow = typeof links.$inferSelect;

function toLink(row: LinkRow): Link {
  return {
    // Viene de la BD: se validó al guardarlo.
    code: row.code as ShortCode,
    targetUrl: row.targetUrl,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    clicks: row.clicks,
  };
}

export function postgresLinkRepository(db: NodePgDatabase): LinkRepository {
  return {
    async insert(link) {
      // ON CONFLICT DO NOTHING: si el código existe no se inserta nada y no hay excepción que capturar.
      // Es atómico: dos inserciones simultáneas del mismo código no pueden ganar las dos.
      const inserted = await db
        .insert(links)
        .values({
          code: link.code,
          targetUrl: link.targetUrl,
          createdAt: link.createdAt,
          expiresAt: link.expiresAt,
          clicks: link.clicks,
        })
        .onConflictDoNothing({ target: links.code })
        .returning({ code: links.code });
      return inserted.length === 1 ? ok(undefined) : err('code-taken');
    },

    async findByCode(code) {
      const rows = await db.select().from(links).where(eq(links.code, code)).limit(1);
      const row = rows[0];
      return row ? toLink(row) : null;
    },

    async incrementClicks(code) {
      // ADR 0003: la suma la hace Postgres en una sola sentencia; leer, sumar y escribir perdería clics.
      await db
        .update(links)
        .set({ clicks: sql`${links.clicks} + 1` })
        .where(eq(links.code, code));
    },

    async listRecent(limit) {
      const rows = await db.select().from(links).orderBy(desc(links.createdAt)).limit(limit);
      return rows.map(toLink);
    },
  };
}

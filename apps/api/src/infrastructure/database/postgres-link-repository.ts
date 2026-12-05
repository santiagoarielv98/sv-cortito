import { count, desc, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { LinkRepository } from '../../application/ports.ts';
import type { Link } from '../../domain/link.ts';
import { err, ok } from '../../domain/result.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { clicks, links } from './schema.ts';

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

    async recordClick(click) {
      // ADR 0008: contador y fila en la misma transacción; si falla una sentencia, no queda ninguna.
      await db.transaction(async (tx) => {
        // ADR 0003: la suma la hace Postgres en una sola sentencia; leer, sumar y escribir perdería clics.
        await tx
          .update(links)
          .set({ clicks: sql`${links.clicks} + 1` })
          .where(eq(links.code, click.code));
        await tx.insert(clicks).values({
          linkCode: click.code,
          clickedAt: click.clickedAt,
          device: click.device,
          country: click.country,
        });
      });
    },

    async listRecent(limit) {
      const rows = await db.select().from(links).orderBy(desc(links.createdAt)).limit(limit);
      return rows.map(toLink);
    },

    async countClicks(code) {
      // AT TIME ZONE 'UTC': sin él, extract usa la zona horaria de la sesión y la hora cambiaría según
      // quién se conecte.
      // sql: Drizzle no trae extract (no es el caso del ADR 0001); 'UTC' literal o no casaría con GROUP BY.
      const hour = sql<number>`extract(hour from ${clicks.clickedAt} at time zone 'UTC')::int`;
      const ofLink = eq(clicks.linkCode, code);
      // Una sola foto para las cuatro lecturas: si entra un clic entre medias, el contador no puede ir
      // por detrás del desglose (los clics sin detalle nunca salen negativos).
      return db.transaction(
        async (tx) => {
          const [link] = await tx.select({ clicks: links.clicks }).from(links).where(eq(links.code, code));
          if (link === undefined) return null;
          const byCountry = await tx
            .select({ country: clicks.country, clicks: count() })
            .from(clicks)
            .where(ofLink)
            .groupBy(clicks.country);
          const byDevice = await tx
            .select({ device: clicks.device, clicks: count() })
            .from(clicks)
            .where(ofLink)
            .groupBy(clicks.device);
          const byHour = await tx.select({ hour, clicks: count() }).from(clicks).where(ofLink).groupBy(hour);
          return { totalClicks: link.clicks, byCountry, byDevice, byHour };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
  };
}

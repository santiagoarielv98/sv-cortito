import { sql } from 'drizzle-orm';
import { bigint, char, check, index, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { DEVICE_TYPES } from '../../domain/click.ts';

export const links = pgTable(
  'links',
  {
    // La clave primaria crea el índice único: es la BD quien garantiza que no haya códigos repetidos.
    code: varchar('code', { length: 32 }).primaryKey(),
    targetUrl: text('target_url').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    clicks: bigint('clicks', { mode: 'number' }).notNull().default(0),
  },
  // El listado ordena por fecha de creación descendente: este índice evita ordenar toda la tabla.
  (table) => [index('links_created_at_idx').on(table.createdAt.desc())],
);

// ADR 0008: una fila por redirección contada. Sin IP ni User-Agent: solo lo que se agrega.
export const clicks = pgTable(
  'clicks',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    linkCode: varchar('link_code', { length: 32 })
      .notNull()
      .references(() => links.code),
    clickedAt: timestamp('clicked_at', { withTimezone: true }).notNull(),
    device: text('device', { enum: DEVICE_TYPES }).notNull(),
    // ISO 3166-1 alfa-2; null si no se conoce.
    country: char('country', { length: 2 }),
  },
  (table) => [
    // Las estadísticas filtran siempre por enlace: el índice empieza por el código.
    index('clicks_link_code_idx').on(table.linkCode),
    // `text` + CHECK en vez de pgEnum: añadir un valor es cambiar la restricción, no un ALTER TYPE.
    check(
      'clicks_device_check',
      sql`${table.device} in (${sql.raw(DEVICE_TYPES.map((device) => `'${device}'`).join(', '))})`,
    ),
  ],
);

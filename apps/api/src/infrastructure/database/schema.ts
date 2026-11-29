import { bigint, index, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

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

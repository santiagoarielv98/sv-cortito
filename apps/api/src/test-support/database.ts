import { drizzle } from 'drizzle-orm/node-postgres';
import { createPool } from '../infrastructure/database/pool.ts';

export const testDatabaseUrl =
  process.env['DATABASE_URL'] ?? 'postgres://cortito:cortito@localhost:5432/cortito';

/** Pool y cliente Drizzle contra el Postgres de pruebas, con una función para vaciar las tablas. */
export function connectTestDatabase() {
  const pool = createPool(testDatabaseUrl);
  return {
    pool,
    db: drizzle(pool),
    truncate: async () => {
      await pool.query('truncate table links');
    },
  };
}

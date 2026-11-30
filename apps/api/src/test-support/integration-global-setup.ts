import { runMigrations } from '../infrastructure/database/migrate.ts';
import { connectTestDatabase } from './database.ts';

// Vitest lo ejecuta una vez antes de todos los tests de integración.
export default async function setup(): Promise<void> {
  const { pool } = connectTestDatabase();
  try {
    await runMigrations(pool);
  } finally {
    await pool.end();
  }
}

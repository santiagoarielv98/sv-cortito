import pg from 'pg';

export function createPool(connectionString: string): pg.Pool {
  // 5 s: Neon (plan gratuito) suspende la base de datos y despertarla puede tardar un par de segundos.
  return new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
}

export async function isDatabaseReachable(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('select 1');
    return true;
  } catch {
    return false;
  }
}

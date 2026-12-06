// Errores de Postgres tal como llegan por Drizzle: un `DrizzleQueryError` (con la consulta y los
// parámetros en el mensaje) que lleva el error de pg en `cause`, y este su SQLSTATE en `code`.

/** Las causas de un error, de fuera hacia dentro, incluido el propio error. */
function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current = error;
  // Con tope: una cadena circular no dejaría el bucle colgado.
  while (current !== undefined && chain.length < 10) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return chain;
}

/** El SQLSTATE (cinco caracteres, como `23503`) de la causa que lo tenga, o `null`. */
export function sqlStateOf(error: unknown): string | null {
  for (const cause of causeChain(error)) {
    if (typeof cause !== 'object' || cause === null || !('code' in cause)) continue;
    const { code } = cause;
    // Los errores de red de Node también traen `code` (ECONNREFUSED): esos no son SQLSTATE.
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) && /\d/.test(code.slice(0, 2))) return code;
  }
  return null;
}

/**
 * Clase 22 (datos: un valor que no cabe o no se puede convertir) o 23 (integridad: clave foránea,
 * única…). Reintentar el mismo evento fallaría siempre igual, a diferencia de una conexión caída.
 */
export function isDataOrIntegrityError(error: unknown): boolean {
  const sqlState = sqlStateOf(error);
  return sqlState !== null && (sqlState.startsWith('22') || sqlState.startsWith('23'));
}

/**
 * El mensaje de la causa más interna. Para avisar sin el mensaje de Drizzle, que repite los
 * parámetros de la consulta (los datos de los eventos).
 */
export function rootErrorMessage(error: unknown): string {
  const root = causeChain(error).at(-1);
  return root instanceof Error ? root.message : String(root);
}

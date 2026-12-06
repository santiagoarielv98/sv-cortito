import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';

/**
 * Identifica al cliente del límite de visitas por la IP del socket (adaptador de Node de Hono).
 * Sin `X-Forwarded-For`: cualquiera puede inventarla. Detrás de un proxy (Render) todas las visitas
 * tendrían la IP del proxy; por eso el límite viene desactivado (docs/despliegue.md).
 */
export function socketAddress(c: Context): string | undefined {
  return getConnInfo(c).remote.address;
}

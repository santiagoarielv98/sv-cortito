import type { Logger } from 'pino';
import { REDIS_TIMEOUT_MS, withTimeout, type RedisClient } from '../cache/redis-client.ts';
import type { RateLimiter } from '../http/redirect-route.ts';

const WINDOW_MS = 60_000;

type Dependencies = {
  redis: RedisClient;
  limitPerMinute: number;
  clock: () => Date;
  logger: Logger;
};

/**
 * Ventana fija de 60 s por cliente: una clave `ratelimit:<cliente>:<inicio de la ventana>` que cuenta
 * las visitas y caduca cuando acaba la ventana. Así la IP solo vive en Redis hasta entonces.
 * Fallo abierto: si Redis falla o no responde, la visita pasa (la redirección vale más que el límite).
 */
export function redisRateLimiter({ redis, limitPerMinute, clock, logger }: Dependencies): RateLimiter {
  // Un aviso por racha de fallos, como la caché: con Redis caído fallaría cada visita.
  // Sin la clave ni la IP: el aviso no debe dejar rastro de quién visita.
  let isFailureReported = false;

  return async (clientId) => {
    const now = clock().getTime();
    const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
    const secondsLeft = Math.max(1, Math.ceil((windowStart + WINDOW_MS - now) / 1000));
    const key = `ratelimit:${clientId}:${String(windowStart)}`;

    let visits: number;
    try {
      // MULTI: el incremento y la caducidad van juntos; una clave nunca se queda sin caducidad.
      // EXPIRE con los segundos que faltan y no EXPIREAT: Redis usa su reloj, no el inyectado.
      [visits] = await withTimeout(
        redis.multi().incr(key).expire(key, secondsLeft).execTyped(),
        REDIS_TIMEOUT_MS,
      );
      isFailureReported = false;
    } catch (error) {
      if (!isFailureReported) {
        isFailureReported = true;
        logger.warn({ err: error }, 'rate limit failing, visits pass without limit');
      }
      return { isAllowed: true };
    }

    return visits <= limitPerMinute
      ? { isAllowed: true }
      : { isAllowed: false, retryAfterSeconds: secondsLeft };
  };
}

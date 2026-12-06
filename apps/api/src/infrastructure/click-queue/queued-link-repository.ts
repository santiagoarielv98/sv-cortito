import type { Logger } from 'pino';
import type { LinkRepository } from '../../application/ports.ts';
import { REDIS_TIMEOUT_MS, withTimeout, type RedisClient } from '../cache/redis-client.ts';
import { CLICK_STREAM, toClickEventFields } from './click-event.ts';

type Dependencies = {
  /** El repositorio de Postgres sin decorar: el fallo abierto escribe ahí directamente. */
  links: LinkRepository;
  redis: RedisClient;
  logger: Logger;
  stream?: string;
};

/**
 * Productor de la cola de clics (v4): decora solo `recordClicks`, que publica cada clic en el stream
 * con `XADD` en vez de escribirlo; el consumidor lo escribe en Postgres después. Si Redis no está
 * listo, falla o tarda más de 200 ms, escribe el lote directo en Postgres (fallo abierto): el clic
 * nunca se pierde. Si un `XADD` llegó pero su respuesta venció (timeout ambiguo), el clic queda en
 * los dos sitios y el `event_id` único hace que cuente una vez.
 */
export function queuedLinkRepository({
  links,
  redis,
  logger,
  stream = CLICK_STREAM,
}: Dependencies): LinkRepository {
  // Un aviso por racha de fallos, no uno por visita. La racha acaba con el primer lote publicado.
  let isFailureReported = false;
  function reportFailure(error: unknown): void {
    if (isFailureReported) return;
    isFailureReported = true;
    logger.warn({ err: error }, 'click queue failing, clicks are written directly to postgres');
  }

  return {
    ...links,
    async recordClicks(batch) {
      if (batch.length === 0) return;
      if (!redis.isReady) {
        reportFailure(new Error('redis is not ready'));
        await links.recordClicks(batch);
        return;
      }
      try {
        await Promise.all(
          batch.map(async (click) =>
            withTimeout(redis.xAdd(stream, '*', toClickEventFields(click)), REDIS_TIMEOUT_MS),
          ),
        );
        isFailureReported = false;
      } catch (error) {
        reportFailure(error);
        // El lote entero: los que sí se publicaron los ignorará el consumidor por su `event_id`.
        await links.recordClicks(batch);
      }
    },
  };
}

import type { Logger } from 'pino';
import { z } from 'zod';
import type { LinkRepository } from '../../application/ports.ts';
import type { Click } from '../../domain/click.ts';
import { withTimeout, type RedisClient } from '../cache/redis-client.ts';
import { isDataOrIntegrityError, rootErrorMessage, sqlStateOf } from '../database/postgres-errors.ts';
import { CLICK_GROUP, CLICK_STREAM, parseClickEvent } from './click-event.ts';

type Dependencies = {
  /**
   * Conexión propia del consumidor, no la de la caché y el límite: `XREADGROUP … BLOCK` la deja
   * ocupada mientras espera. El consumidor la cierra al detenerse.
   */
  redis: RedisClient;
  /** El repositorio de Postgres sin decorar: el decorado volvería a publicar en la cola. */
  links: LinkRepository;
  logger: Logger;
  /** Único por proceso: cada proceso es un consumidor del grupo. */
  consumerName: string;
  stream?: string;
  group?: string;
  batchSize?: number;
  blockMs?: number;
  /** Pausa del bucle tras el primer error; se dobla con cada fallo seguido hasta `maxRetryDelayMs`. */
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  /** Cuánto tiempo sin confirmar tiene que llevar una entrada pendiente para reclamarla. */
  claimIdleMs?: number;
  /** Cada cuánto se buscan pendientes que reclamar (también al arrancar). */
  claimIntervalMs?: number;
  /**
   * Lo máximo que se espera a Redis en cada comando (`withTimeout`): con Redis conectado pero
   * colgado, el bucle no se queda esperando para siempre. La lectura con BLOCK espera BLOCK + margen.
   */
  commandTimeoutMs?: number;
  readTimeoutMarginMs?: number;
  /** Lo máximo que `stop()` espera al lote en curso antes de cerrar la conexión. */
  stopTimeoutMs?: number;
};

export type ClickQueueConsumer = {
  /** Arranca el bucle en segundo plano y vuelve al momento. Nunca lanza: los errores se avisan. */
  start(): void;
  /** Procesa un lote sin esperar a que lleguen eventos y dice cuántas entradas leyó (0: cola vacía). */
  processBatch(): Promise<number>;
  /**
   * Detiene el bucle esperando al lote en curso (como mucho `stopTimeoutMs`) y cierra la conexión del
   * consumidor.
   */
  stop(): Promise<void>;
};

// Respuesta de XREADGROUP (RESP2): un elemento por stream, o null si no había nada.
const streamEntrySchema = z.object({ id: z.string(), message: z.record(z.string(), z.string()) });

const readReplySchema = z.array(z.object({ messages: z.array(streamEntrySchema) })).nullable();

// Respuesta de XAUTOCLAIM: el cursor para seguir (`0-0`: se acabó la lista) y las entradas reclamadas.
const claimReplySchema = z.object({ nextId: z.string(), messages: z.array(streamEntrySchema.nullable()) });

type StreamEntry = { id: string; message: unknown };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Pausa tras `failures` fallos seguidos: la inicial, doblada en cada fallo, hasta el máximo. Con
 * Postgres o Redis caídos mucho rato, el bucle no los martillea; al volver, tarda como mucho el máximo.
 */
export function retryDelay({
  failures,
  initialMs,
  maxMs,
}: {
  failures: number;
  initialMs: number;
  maxMs: number;
}): number {
  return Math.min(initialMs * 2 ** (failures - 1), maxMs);
}

/** Espera a que la promesa termine, como mucho `ms`. No lanza: solo se usa para esperar. */
async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise.catch(() => undefined), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Consumidor de la cola de clics en el mismo proceso que la API (v4). Lee lotes con un grupo de
 * consumidores, los escribe en Postgres en una transacción y solo después los confirma (`XACK`) y los
 * borra del stream (`XDEL`): el stream solo guarda lo pendiente. Entrega al menos una vez + escritura
 * idempotente por `event_id` = cada clic cuenta una vez.
 */
export function clickQueueConsumer({
  redis,
  links,
  logger,
  consumerName,
  stream = CLICK_STREAM,
  group = CLICK_GROUP,
  batchSize = 100,
  blockMs = 1000,
  retryDelayMs = 1000,
  maxRetryDelayMs = 30_000,
  claimIdleMs = 30_000,
  claimIntervalMs = 30_000,
  commandTimeoutMs = 2000,
  readTimeoutMarginMs = 1000,
  stopTimeoutMs = 5000,
}: Dependencies): ClickQueueConsumer {
  let isGroupReady = false;

  async function ensureGroup(): Promise<void> {
    if (isGroupReady) return;
    try {
      // Desde `0` y no desde `$`: lo publicado antes de existir el grupo también se lee.
      await withTimeout(redis.xGroupCreate(stream, group, '0', { MKSTREAM: true }), commandTimeoutMs);
    } catch (error) {
      // BUSYGROUP: ya existe (otro proceso o un arranque anterior). Cualquier otro error, al bucle.
      if (!errorMessage(error).startsWith('BUSYGROUP')) throw error;
    }
    isGroupReady = true;
  }

  /** `0`: los pendientes de este consumidor (leídos y sin confirmar). `>`: los que nadie ha leído. */
  async function read(id: '0' | '>', block: number | undefined): Promise<StreamEntry[]> {
    // Sin BLOCK, no espera: en Redis, `BLOCK 0` es esperar para siempre. Con BLOCK, el timeout deja
    // margen sobre la espera normal de Redis.
    const reply = await withTimeout(
      redis.xReadGroup(
        group,
        consumerName,
        { key: stream, id },
        block === undefined ? { COUNT: batchSize } : { COUNT: batchSize, BLOCK: block },
      ),
      block === undefined ? commandTimeoutMs : block + readTimeoutMarginMs,
    );
    return readReplySchema.parse(reply)?.flatMap(({ messages }) => messages) ?? [];
  }

  /**
   * Se queda las entradas pendientes de otro consumidor (o de un arranque anterior de esta API, que
   * tenía otro nombre) sin confirmar desde hace `claimIdleMs`, y las escribe. Recorre la lista de
   * pendientes por tramos, con el cursor que devuelve Redis, hasta `0-0`.
   */
  async function claimStale(): Promise<number> {
    let cursor = '0-0';
    let claimed = 0;
    do {
      const reply = claimReplySchema.parse(
        await withTimeout(
          redis.xAutoClaim(stream, group, consumerName, claimIdleMs, cursor, { COUNT: batchSize }),
          commandTimeoutMs,
        ),
      );
      cursor = reply.nextId;
      // null: una entrada borrada del stream que seguía pendiente; Redis ya la quita de la lista.
      const entries = reply.messages.filter((entry) => entry !== null);
      if (entries.length > 0) await record(entries);
      claimed += entries.length;
    } while (cursor !== '0-0');
    return claimed;
  }

  // Al arrancar se reclama ya; después, cada `claimIntervalMs`. Reloj monótono: un cambio de hora del
  // sistema no adelanta ni retrasa la siguiente reclamación.
  let nextClaimAt = 0;

  async function readAndRecord(block: number | undefined): Promise<number> {
    try {
      await ensureGroup();
      let claimed = 0;
      if (performance.now() >= nextClaimAt) {
        claimed = await claimStale();
        nextClaimAt = performance.now() + claimIntervalMs;
      }
      // Los pendientes propios primero: lo leído en una vuelta que falló (Postgres caído) sigue
      // asignado a este consumidor y `>` no lo vuelve a entregar.
      let entries = await read('0', undefined);
      if (entries.length === 0 && claimed === 0) entries = await read('>', block);
      if (entries.length > 0) await record(entries);
      return claimed + entries.length;
    } catch (error) {
      // NOGROUP: el stream o el grupo desaparecieron (un FLUSHDB, por ejemplo); se vuelve a crear.
      if (errorMessage(error).startsWith('NOGROUP')) isGroupReady = false;
      throw error;
    }
  }

  /** Escribe las entradas en Postgres y solo después las confirma y las borra del stream. */
  async function record(entries: StreamEntry[]): Promise<void> {
    const batch: { entryId: string; click: Click }[] = [];
    for (const { id, message } of entries) {
      const click = parseClickEvent(message);
      // Una entrada mal formada es un fallo del programa: reintentarla bloquearía la cola para
      // siempre. Se confirma con las demás y se avisa con su id, sin su contenido.
      if (click === null)
        logger.warn({ stream, entryId: id }, 'invalid click event discarded from the queue');
      else batch.push({ entryId: id, click });
    }
    try {
      await links.recordClicks(batch.map(({ click }) => click));
    } catch (error) {
      // Conexión caída, timeout…: al bucle, sin confirmar; los eventos siguen pendientes.
      if (!isDataOrIntegrityError(error)) throw error;
      // Lote envenenado: un evento que Postgres rechaza (un enlace borrado, por ejemplo) haría fallar
      // la transacción entera para siempre. Uno a uno se escriben los demás y se descarta ese.
      await recordOneByOne(batch);
    }
    // Solo tras confirmar la transacción: si algo falla antes, los eventos siguen pendientes.
    const ids = entries.map(({ id }) => id);
    await withTimeout(redis.multi().xAck(stream, group, ids).xDel(stream, ids).exec(), commandTimeoutMs);
  }

  async function recordOneByOne(batch: { entryId: string; click: Click }[]): Promise<void> {
    for (const { entryId, click } of batch) {
      try {
        await links.recordClicks([click]);
      } catch (error) {
        if (!isDataOrIntegrityError(error)) throw error;
        // Sin `err`: el mensaje de Drizzle y el `detail` de Postgres llevan los datos del evento.
        logger.warn(
          { stream, entryId, sqlState: sqlStateOf(error) },
          'click event rejected by postgres discarded from the queue',
        );
      }
    }
  }

  let isRunning = false;
  // Con una función: TypeScript no ve que stop() cambia isRunning durante un await y daría la
  // comprobación tras el error por siempre falsa.
  const isStopped = (): boolean => !isRunning;
  let loop: Promise<void> | null = null;
  let wakeUp: (() => void) | null = null;

  function pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      wakeUp = () => {
        clearTimeout(timer);
        done();
      };
      function done(): void {
        wakeUp = null;
        resolve();
      }
    });
  }

  async function pauseBeforeRetrying(delayMs: number): Promise<void> {
    // En `debug` (no sale con el nivel por defecto): cada vuelta fallida, para diagnosticar una racha
    // larga sin llenar el log, y la señal que esperan los tests en vez de un `sleep`.
    logger.debug({ delayMs }, 'click queue consumer waiting before retrying');
    await pause(delayMs);
  }

  async function run(): Promise<void> {
    // Fallos seguidos: alargan la pausa, y solo el primero avisa (con Redis caído fallaría cada
    // segundo). La racha acaba con la primera vuelta que funciona.
    let failures = 0;
    while (isRunning) {
      // Desconectado: ni se intenta, y sin aviso (la caída ya la avisó el cliente, redis-client.ts).
      // Así tampoco avisa en cada arranque, cuando el bucle empieza antes de que conecte.
      if (!redis.isReady) {
        await pauseBeforeRetrying(retryDelayMs);
        continue;
      }
      try {
        await readAndRecord(blockMs);
        failures = 0;
      } catch (error) {
        // Al detenerlo se cierra la conexión y el comando en curso falla: no es un error.
        if (isStopped()) break;
        failures++;
        if (failures === 1) {
          // Sin `err`: el mensaje de Drizzle repite los parámetros de la consulta (los eventos).
          logger.warn(
            { reason: rootErrorMessage(error), sqlState: sqlStateOf(error) },
            'click queue consumer failing, the events stay pending and are retried',
          );
        }
        await pauseBeforeRetrying(retryDelay({ failures, initialMs: retryDelayMs, maxMs: maxRetryDelayMs }));
      }
    }
  }

  return {
    start() {
      if (isRunning) return;
      isRunning = true;
      loop = run();
    },
    processBatch: async () => readAndRecord(undefined),
    async stop() {
      isRunning = false;
      wakeUp?.();
      // El lote en curso termina (escrito y confirmado) antes de cerrar la conexión, con un tope: con
      // Redis o Postgres colgados, el apagado no espera más de `stopTimeoutMs`.
      if (loop !== null) await settlesWithin(loop, stopTimeoutMs);
      // destroy() y no close(): close() espera las respuestas pendientes y un Redis colgado la
      // retrasaría. Lo leído y no confirmado sigue pendiente en el grupo: lo reclama el siguiente
      // arranque, y el `event_id` evita contarlo dos veces si ya se escribió.
      // Sin volver a esperar al bucle: si sigue vivo es porque Postgres no contesta, y ya no podrá
      // confirmar nada; termina solo (isRunning es falso) cuando la consulta acabe.
      if (redis.isOpen) redis.destroy();
    },
  };
}

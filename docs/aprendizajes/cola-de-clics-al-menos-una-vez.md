# Cola de clics: al menos una vez + idempotencia = cada clic cuenta una vez

> 2026-12-06 · v4 · #30 y #32 · spec en [`docs/specs/v4.md`](../specs/v4.md); la decisión de la
> cola irá en el ADR 0012 (#31)

## En pocas palabras

Con `CLICK_QUEUE_ENABLED=true`, la redirección ya no escribe el clic en Postgres: lo publica en un
**stream de Redis** (`click-events`) y responde. Un **consumidor** que vive en el mismo proceso de
la API lee los eventos por lotes, los escribe en una transacción y, solo después, los **confirma**
(`XACK`) y los borra (`XDEL`). Si algo falla entre leer y confirmar, el evento se vuelve a entregar:
la cola garantiza **al menos una vez**, no exactamente una. Lo que evita contar dos veces es que
cada clic lleva un **id de evento** (UUID, nacido en la visita) y Postgres ignora el repetido
(`ON CONFLICT (event_id) DO NOTHING`). Al menos una vez + escritura idempotente = cada clic cuenta
**una** vez.

Lo que se ve desde fuera: el contador del listado y las estadísticas pueden ir por detrás de las
visitas lo que tarde el consumidor (consistencia eventual). La redirección no lee el contador.

## La analogía

Una oficina de correos con una cinta de paquetes. El mostrador (**la redirección**) pone cada
paquete en la cinta con una etiqueta única (**`eventId`**) y atiende al siguiente sin esperar. Los
repartidores (**consumidores de un grupo**) cogen paquetes de la cinta y los apuntan en una
libreta a su nombre (**la lista de pendientes, PEL**). Solo cuando el destinatario firma
(**`COMMIT` en Postgres**), el repartidor tacha el paquete de su libreta (**`XACK`**) y lo tira de
la cinta (**`XDEL`**).

Si un repartidor desaparece a media ruta, sus paquetes siguen en su libreta sin tachar. Cada cierto
tiempo, otro repartidor mira las libretas y se queda los que llevan demasiado sin tacharse
(**`XAUTOCLAIM`**). Puede que el desaparecido ya los hubiera entregado y no le diera tiempo a
tachar: por eso el destinatario guarda las etiquetas que ya firmó y no firma dos veces la misma
(**`event_id` único**).

## El flujo

```mermaid
sequenceDiagram
    participant V as Visita (redirección)
    participant R as Redis (stream + grupo)
    participant C as Consumidor (en la API)
    participant P as Postgres

    V->>R: XADD click-events * eventId code clickedAt device country (máx. 200 ms)
    Note over V: si vence o falla: escribe directo en Postgres (fallo abierto)
    V-->>V: 302 sin esperar al consumidor
    C->>R: XAUTOCLAIM (al arrancar y cada 30 s: pendientes de otros con > 60 s)
    C->>R: XREADGROUP … 0 (mis pendientes primero)
    C->>R: XREADGROUP … > COUNT 100 BLOCK 1000 (los nuevos)
    R-->>C: lote de entradas (quedan en mi lista de pendientes)
    C->>P: BEGIN · INSERT clicks ON CONFLICT (event_id) DO NOTHING · UPDATE links · COMMIT
    alt escrito
        C->>R: MULTI · XACK · XDEL · EXEC
    else error de datos o integridad (SQLSTATE 22/23)
        C->>P: uno a uno; el que vuelve a fallar se descarta con un warn (solo su id)
        C->>R: MULTI · XACK · XDEL · EXEC
    else conexión caída o timeout
        Note over C,R: sin XACK: siguen pendientes; pausa de 1 s a 30 s y se reintenta
    end
```

## Cómo está hecho aquí

- **Productor**
  ([`queued-link-repository.ts`](../../apps/api/src/infrastructure/click-queue/queued-link-repository.ts)):
  un decorador del puerto `LinkRepository`, como la caché, que solo cambia `recordClicks`: `XADD`
  con `withTimeout` de 200 ms. Si Redis no está listo, falla o tarda, escribe el lote directo en
  Postgres. El caso de uso no sabe que hay cola.
- **Formato del evento**
  ([`click-event.ts`](../../apps/api/src/infrastructure/click-queue/click-event.ts)): cinco campos
  (`eventId`, `code`, `clickedAt`, `device`, `country`), ni IP ni `User-Agent`. El consumidor los
  valida con Zod con las mismas restricciones que la BD.
- **Grupo de consumidores**: `XGROUP CREATE … 0 MKSTREAM` desde `0` (y no `$`) para que lo publicado
  antes de existir el grupo también se lea; `BUSYGROUP` (ya existe) se ignora. Cada proceso es un
  consumidor con nombre único (`<host>-<uuid>`): si hubiera dos réplicas de la API, se repartirían
  los eventos, no los leerían dos veces.
- **Lista de pendientes (PEL)**: lo que `XREADGROUP … >` entrega queda apuntado a nombre de ese
  consumidor hasta su `XACK`. `>` nunca vuelve a entregar algo ya entregado, así que:
  - **mis pendientes** (un lote que falló al escribir) se releen con `XREADGROUP … 0` al principio
    de cada vuelta;
  - **los de otro** (un proceso caído, o un arranque anterior de esta API, que tenía otro nombre)
    solo se recuperan con `XAUTOCLAIM`.
- **`XAUTOCLAIM`**
  ([`click-queue-consumer.ts`](../../apps/api/src/infrastructure/click-queue/click-queue-consumer.ts)):
  al arrancar y cada 30 s, «pásame a mí las entradas pendientes con más de 60 s sin confirmar».
  Devuelve un cursor; se repite hasta `0-0` y lo reclamado pasa por el mismo camino que un lote
  leído. Los umbrales son parámetros: los tests usan 100 ms. Los 60 s superan la pausa máxima
  entre reintentos (30 s) más un lote: un consumidor vivo que espera a que vuelva Postgres no pierde
  sus pendientes ante otro que los crea abandonados (si pasara, no se contarían dos veces, pero
  ambos trabajarían el mismo lote).
- **El stream solo guarda lo pendiente**: `XACK` + `XDEL` en un `MULTI` tras el `COMMIT`. «Cola
  vacía» es `XLEN click-events` = 0, y no hace falta `MAXLEN` (que podría recortar algo sin
  procesar). Coste: si Postgres está caído mucho rato, el stream crece en la memoria de Redis.
- **Lote envenenado**: si un evento no se puede escribir nunca (su enlace se borró: clave foránea,
  SQLSTATE `23503`), la transacción del lote falla entera y reintentarla bloquearía la cola para
  siempre. Con un error de clase 22 (datos) o 23 (integridad) se reintenta evento a evento y el que
  vuelve a fallar se confirma y se descarta con un `warn` que lleva su id y su SQLSTATE, **sin**
  `err`: el mensaje de Drizzle repite los parámetros de la consulta y el `detail` de Postgres, el
  valor de la fila.
- **Pendiente sin datos**: si alguien borra a mano (`XDEL`) una entrada que seguía pendiente,
  `XREADGROUP … 0` la devuelve con los campos a `null` en cada vuelta. Se confirma con `XACK` y se
  avisa con su id; sin eso atascaría los pendientes de ese consumidor. La lectura va en crudo
  (`sendCommand`) porque la transformación de node-redis 5 lanza un `TypeError` con esos `null`.
  `XAUTOCLAIM`, en cambio, ya las quita de la lista él solo.
- **Reintentos**: cualquier otro error (conexión, timeout) no confirma. Pausa de 1 s que se dobla
  hasta 30 s, y un solo `warn` por racha, que acaba con la primera vuelta que funciona. Cada pausa
  deja una línea en `debug` (no sale con el nivel por defecto); los tests la esperan en vez de
  dormir un tiempo fijo.
- **Timeouts**: cada comando del consumidor va con `withTimeout` (lectura con `BLOCK`: `BLOCK` +
  1 s; el resto: 2 s). Sin ellos, un Redis conectado pero colgado dejaría el bucle esperando para
  siempre: el `timeout` de node-redis solo cubre el envío, no la respuesta.
- **Conexión propia** para el consumidor: `XREADGROUP … BLOCK` deja la conexión ocupada hasta 1 s y
  frenaría la caché y el límite, que comparten la otra.
- **Apagado ordenado** ([`main.ts`](../../apps/api/src/main.ts)): `server.close` (sin visitas
  nuevas) → `consumer.stop()`, que espera al lote en curso **como mucho 5 s** y cierra su conexión →
  `destroy()` de la conexión principal → `pool.end()`. Lo que quede sin confirmar lo reclama el
  siguiente arranque. Encima, un tope global: a los 8 s de la señal el proceso sale con código 1
  aunque algo siga esperando (Postgres colgado en `pool.end()`), antes de que Docker mate el
  contenedor a los 10 s.

## El timeout ambiguo del productor

Si el `XADD` vence a los 200 ms, la visita no sabe si llegó: puede que Redis lo haya guardado y la
respuesta se haya retrasado. Por eso escribe el clic directo en Postgres **además**. Si el evento sí
estaba en el stream, el consumidor lo escribirá más tarde y `ON CONFLICT (event_id)` lo ignorará.
Funciona porque el id nace en la visita (`randomUUID` en el caso de uso) y no en Redis: el id de la
entrada del stream (`1733480000000-0`) sería distinto en cada camino.

## Lo que no garantiza: el límite de AOF `everysec`

La cola es tan duradera como Redis. Con persistencia AOF y `appendfsync everysec` (la que activa
#31 en compose), Redis escribe en disco como mucho cada segundo: si se cae **la máquina o el proceso
de Redis** sin apagado ordenado, se puede perder hasta ~1 s de eventos publicados y aún no
escritos en Postgres. Sin persistencia, un reinicio del contenedor se llevaría todo lo pendiente.
`appendfsync always` (un `fsync` por evento) lo cerraría a costa de la latencia que la cola quiere
bajar. Es un límite aceptado y documentado, no un fallo.

## Limitación conocida: los consumidores viejos se quedan en el grupo

Cada arranque de la API se apunta al grupo con un nombre nuevo (`<host>-<uuid>`), y Redis no borra
un consumidor por dejar de usarlo: tras muchos reinicios o despliegues, `XINFO CONSUMERS
click-events click-recorder` lista uno por cada arranque. No pierde eventos (sus pendientes los
reclama `XAUTOCLAIM`), pero la lista crece y ocupa algo de memoria en Redis. La alternativa futura:
que el consumidor, al reclamar, borre con `XGROUP DELCONSUMER` los que no tienen pendientes y llevan
inactivos mucho más que `claimIdleMs`. Solo los que no tienen pendientes: `DELCONSUMER` descarta los
pendientes del consumidor borrado y nadie podría reclamarlos.

## Trade-offs (cuándo NO)

- **Cuando el dato tiene que verse al instante.** Con la cola, el contador va por detrás. Para un
  saldo o un stock, no.
- **Cuando no tienes un id idempotente.** Al menos una vez sin deduplicación es «a veces dos». Si el
  evento no puede llevar un id estable desde el origen, la cola no basta.
- **Cuando Redis no tiene persistencia ni una política de memoria que no desaloje** (`noeviction` o
  `volatile-*`). Un Redis de caché con `allkeys-lru` borraría el stream bajo presión.
- **Alternativas**:
  - **Lista de Redis** (`LPUSH`/`BLMOVE`): habría que reinventar confirmaciones, pendientes y
    reclamación.
  - **Kafka, RabbitMQ, SQS**: más garantías y herramientas, otro servicio que operar (y pagar).
  - **Exactamente una vez de verdad** no existe entre dos sistemas sin una transacción que los
    abarque; lo práctico es al menos una vez + idempotencia, o el patrón outbox si el evento nace
    dentro de la BD.

## Preguntas de entrevista (con respuesta)

1. **«¿Tu cola entrega exactamente una vez?»** — No: al menos una vez. Si el consumidor escribe el
   lote y se cae antes del `XACK`, el evento se vuelve a entregar. Cada clic cuenta una vez porque
   lleva un UUID desde la visita y la tabla tiene `event_id` único con `ON CONFLICT DO NOTHING`, y el
   contador solo suma las filas insertadas de verdad (`RETURNING`).
2. **«¿Qué es la lista de pendientes y por qué hace falta `XAUTOCLAIM`?»** — Cada entrada entregada
   por `XREADGROUP … >` queda apuntada a nombre del consumidor hasta su `XACK`. `>` no vuelve a
   entregarla, así que si ese consumidor muere, sus entradas se quedarían ahí para siempre.
   `XAUTOCLAIM` pasa a otro consumidor las que llevan más de N ms sin confirmar. Aquí corre al
   arrancar y cada 30 s, porque un reinicio de la API cambia el nombre del consumidor.
3. **«¿Qué pasa si Postgres se cae?»** — El consumidor no confirma: los eventos siguen en el stream
   y en su lista de pendientes. Reintenta con una pausa que crece de 1 s a 30 s, releyendo primero
   sus pendientes (`XREADGROUP … 0`), y avisa una vez por racha. Cuando vuelve, se escriben una vez
   cada uno. El stream crece mientras tanto; es el atraso, y está documentado.
4. **«¿Y si un evento no se puede escribir nunca?»** — Bloquearía la cola si reintentara el lote
   entero. Con un error de datos o integridad (SQLSTATE 22/23) reintento evento a evento y descarto
   solo el que vuelve a fallar, con un aviso que lleva su id y no sus datos.
5. **«¿Qué es el timeout ambiguo?»** — Un `XADD` que vence no dice si llegó. Escribo el clic directo
   en Postgres por si acaso; si también estaba en el stream, el `event_id` hace que el consumidor lo
   ignore. Por eso el id lo genera la visita y no Redis.
6. **«¿Puedes perder clics?»** — Si Redis se cae sin apagado ordenado, hasta ~1 s con AOF
   `everysec`. Lo demás (API caída, Postgres caído, Redis colgado) acaba en reintento o en
   reclamación. Para cerrar ese segundo haría falta `appendfsync always` o una cola con replicación.

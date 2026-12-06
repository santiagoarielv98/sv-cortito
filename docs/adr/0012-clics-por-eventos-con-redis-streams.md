# ADR 0012: Clics por eventos con Redis Streams

- Fecha: 2026-12-06
- Estado: Aceptada (decisiones abiertas 1–8 y 11 de la spec v4, reversibles; revisar en el PR de la
  versión)

## Contexto

Cada redirección espera a que Postgres termine una transacción con el `UPDATE` del contador y el
`INSERT` de la fila del clic (ADR 0003 y 0008). La caché de la v3 (ADR 0010) solo quitó una
`SELECT` por clave primaria y su mejora no se distinguió del ruido; con todas las visitas a un
mismo enlace la redirección rinde 3,4–3,6 veces menos que repartida, algo compatible con la
contención en la fila del contador (sin medir aún dónde se va el tiempo). La v4 quiere que la
redirección responda sin esperar a esa escritura **sin perder clics ni contarlos dos veces**
(spec `docs/specs/v4.md`). Condiciones:

- El visitante sigue recibiendo un 302 sin caché HTTP, con 404 y 410 como antes (ADR 0002).
- El contador y las analíticas son el producto: ningún clic perdido ni duplicado, y la hora del
  clic es la de la visita.
- Render (ADR 0005) no tiene Redis y no debe cambiar ni costar más.
- Redis no puede ser un punto único de fallo: si cae o se cuelga, la redirección sigue.
- Sin dependencias nuevas: Redis y node-redis ya están (ADR 0010).

## Decisión

**La redirección publica el clic en un stream de Redis y un consumidor del mismo proceso lo
escribe en Postgres en lotes; entrega al menos una vez y escritura idempotente por un id de evento.
Opcional con `CLICK_QUEUE_ENABLED`.** Concepto completo, con diagrama de secuencia, en la
[nota de aprendizaje](../aprendizajes/cola-de-clics-al-menos-una-vez.md).

1. **Redis Streams con grupo de consumidores**
   ([`click-queue/`](../../apps/api/src/infrastructure/click-queue/)): stream `click-events`,
   grupo `click-recorder`. Cada entrada lleva solo `eventId`, `code`, `clickedAt` (ISO 8601),
   `device` y `country` (vacío si es nulo): ni IP ni `User-Agent`. El stream trae lo necesario
   para no perder eventos: confirmación (`XACK`), lista de pendientes por consumidor y
   reclamación (`XAUTOCLAIM`). Los nombres son parámetros: los tests de integración usan un
   stream y un grupo únicos por test, así que la API de compose conectada al mismo Redis no les
   roba eventos.
2. **Al menos una vez + escritura idempotente**: cada clic lleva un UUID (`eventId`) que genera el
   caso de uso en la visita (función inyectada, `crypto.randomUUID` en `main.ts`). La tabla de
   clics tiene `event_id` con índice único y `recordClicks` inserta con
   `ON CONFLICT (event_id) DO NOTHING` y suma al contador solo lo insertado (revisión v4 del
   ADR 0008). Un evento entregado dos veces cuenta una.
3. **Fallo abierto escribiendo directo en Postgres**
   ([`queued-link-repository.ts`](../../apps/api/src/infrastructure/click-queue/queued-link-repository.ts)):
   si el cliente no está listo, el `XADD` falla o tarda más de 200 ms (`withTimeout`), el lote se
   escribe con el repositorio de Postgres, como en la v3, con un `warn` por racha de fallos.
   **Timeout ambiguo**: si el `XADD` llegó a Redis pero la respuesta venció, el clic queda en los
   dos sitios y `ON CONFLICT (event_id)` lo ignora cuando el consumidor lo procesa. Por eso el id
   nace en la visita y no en Redis.
4. **Consumidor en el mismo proceso que la API**
   ([`click-queue-consumer.ts`](../../apps/api/src/infrastructure/click-queue/click-queue-consumer.ts)),
   con nombre único por proceso (`<host>-<uuid>`). `main.ts` lo arranca sin esperarlo; crea el
   grupo desde `0` con `MKSTREAM` (lo publicado antes de existir el grupo también se lee) y lo
   vuelve a crear si desaparece (`NOGROUP`, por ejemplo tras un `FLUSHDB`).
   - **Su propia conexión**: `XREADGROUP … BLOCK` deja ocupada la conexión mientras espera y
     frenaría la caché y el límite. Es **un cliente nuevo** (`createRedisClient`) y no
     `redis.duplicate()`, como decía la spec: `duplicate()` no copia el listener de `error`, y sin
     él node-redis lanza el error y una caída de Redis tumbaría el proceso. Lleva un logger hijo
     (`redisClient: 'click-consumer'`) para distinguir sus avisos de caída de los del cliente
     principal, que dicen lo mismo.
   - **Bucle**: lee primero sus pendientes (`XREADGROUP … 0`, lo leído en una vuelta que falló) y
     después lo nuevo (`>`), hasta 100 entradas con `BLOCK` de 1 000 ms; valida cada entrada con
     Zod con las mismas restricciones que la BD; escribe el lote en Postgres (el repositorio sin
     decorar) y solo después `XACK` + `XDEL`. Una entrada que no valida, o que Postgres rechaza
     con un error de datos o integridad (SQLSTATE 22/23, reintentando el lote evento a evento), se
     confirma y se avisa con su id: reintentarla bloquearía la cola. Los demás errores (Postgres o
     Redis caídos) dejan los eventos pendientes y se reintenta con una pausa de 1 s que se dobla
     hasta 30 s, con un `warn` por racha. El bucle nunca tumba el proceso.
   - **Lectura en crudo de `XREADGROUP`** (`sendCommand`,
     [`stream-replies.ts`](../../apps/api/src/infrastructure/click-queue/stream-replies.ts)): una
     entrada pendiente que se borró del stream llega con los campos a `null`, y la transformación
     de respuestas de node-redis 5.12.5 no lo admite y lanza un `TypeError`. La respuesta en crudo
     se valida con Zod y esas entradas se confirman sin escribir nada.
   - **Reclamación**: al arrancar y cada 30 s, `XAUTOCLAIM` de las entradas pendientes de otro
     consumidor (o de un arranque anterior de esta API, con otro nombre) con **más de 60 s** sin
     confirmar, recorriendo el cursor hasta `0-0`. 60 s y no 30 s: más que la pausa máxima entre
     reintentos, para que un consumidor vivo que espera a Postgres no pierda sus pendientes ante
     otro que los cree abandonados.
   - **Cada comando con `withTimeout`** (lectura: `BLOCK` + 1 000 ms; resto: 2 000 ms): un Redis
     conectado pero colgado no deja el bucle esperando para siempre.
   - **Apagado ordenado** (`main.ts`): primero el servidor HTTP, luego el consumidor espera el lote
     en curso como mucho 5 s, después `destroy()` de las dos conexiones y `pool.end()`, con un tope
     global de 8 s (Docker manda `SIGKILL` a los 10 s). Lo no confirmado lo reclama el siguiente
     arranque y `event_id` lo ignora si ya se escribió.
5. **Escritura por lotes**: una transacción por lote, `INSERT` múltiple ordenado por `event_id` y
   una suma por enlace en orden de código (dos lotes simultáneos no se interbloquean).
6. **Opcional y desactivada por defecto**: `CLICK_QUEUE_ENABLED` (`true` o `false` exactamente,
   por defecto `false`); `true` sin `REDIS_URL` no arranca. Sin ella la app se comporta como en la
   v3 y `render.yaml` no cambia. Compose la activa (`${CLICK_QUEUE_ENABLED:-true}`) y los ficheros
   de carga de la v3 la desactivan para seguir reproduciéndola.
7. **Redis persistente en compose**: `redis-server --appendonly yes --appendfsync everysec` y un
   volumen con nombre para `/data`. Con la cola, Redis guarda clics que aún no están en Postgres:
   ya no es solo caché. Un Redis para la cola necesita además una política de memoria que no
   desaloje claves sin caducidad (`noeviction` o `volatile-*`, `docs/despliegue.md`).
   **Límite aceptado**: si se cae el sistema operativo o la máquina, se pueden perder hasta ~1 s
   de eventos aún no volcados a disco (si solo muere el proceso de Redis, lo escrito sigue en el
   búfer del sistema operativo y no se pierde). «Sin perder clics» se garantiza ante
   Redis no disponible en la visita, caída o reinicio de la API, Postgres no disponible y entregas
   repetidas; **no** ante esa caída concreta de Redis.
8. **`XACK` + `XDEL` tras confirmar la transacción, sin `MAXLEN`**: el stream solo guarda lo
   pendiente («cola vacía» es `XLEN click-events` = 0) y nunca se recorta algo sin procesar. El
   tamaño del stream es el atraso del consumidor: con Postgres caído mucho tiempo, crece en la
   memoria de Redis.
9. **Decorador del puerto `LinkRepository` para publicar**, como la caché (ADR 0010): envuelve solo
   `recordClicks` y el caso de uso no cambia. En `main.ts`, la cola envuelve a Postgres y la caché
   envuelve a la cola; el fallo abierto y el consumidor usan siempre el repositorio de Postgres sin
   decorar. El contrato del puerto lo documenta: la versión decorada puede registrar el clic
   después de devolver.

## Alternativas consideradas

- **_Outbox_ en Postgres**: la redirección seguiría escribiendo una fila en Postgres en cada
  visita (quitaría la contención del contador, no el viaje ni la transacción) y haría falta un
  proceso que sondee la tabla.
- **Cola en memoria del proceso**: un reinicio o una caída pierde los clics encolados.
- **Lista de Redis** (`LPUSH`/`BLMOVE`): habría que reinventar confirmaciones y pendientes.
- **Pub/Sub de Redis**: no guarda nada; si nadie escucha, el clic se pierde.
- **BullMQ, Kafka, RabbitMQ, NATS**: dependencia o pieza nueva para lo que node-redis ya hace.
- **«Exactamente una vez» en la entrega**: exigiría una transacción distribuida entre Redis y
  Postgres; con idempotencia el efecto es el mismo.
- **Usar el id de la entrada del stream como id del clic**: nace en Redis (el fallo abierto no lo
  tendría y el timeout ambiguo duplicaría) y se repetiría si Redis pierde sus datos y empieza de
  cero.
- **Perder el clic o fallar la redirección si Redis falla**: lo primero va contra el criterio de
  la versión; lo segundo convierte Redis en un punto único de fallo.
- **Un proceso o contenedor aparte para el consumidor**: otra raíz de composición, otra imagen y
  otro servicio que arrancar sin una necesidad medida (principio 3). Con el diseño actual funciona
  igual con varias instancias: cada proceso es un consumidor del grupo.
- **Un evento por transacción**: mantendría la contención en la fila del enlace caliente, que es
  lo que la v4 quiere quitar.
- **Activar la cola siempre que haya `REDIS_URL`**: un Redis pensado solo para caché (sin
  persistencia o con desalojo de claves) perdería clics sin avisar.
- **Redis sin persistencia en compose**: un reinicio del contenedor perdería lo pendiente.
  **`appendfsync always`**: un `fsync` por visita.
- **`XACKDEL`** (Redis 8.2+): no se ha comprobado que node-redis 5.12 lo exponga.
- **Un puerto `ClickRecorder` en `application`**: más explícito, pero cambia el caso de uso y sus
  tests por un detalle de infraestructura.
- **`redis.duplicate()` para la conexión del consumidor**: pierde el listener de `error` (ver
  decisión 4).

## Consecuencias

- Positivas:
  - La redirección ya no escribe en Postgres con la cola activa: publica un `XADD` y responde. Si
    eso baja la latencia lo decide el informe de carga de #33 con una regla fijada antes de medir.
  - El caso de uso y el dominio no saben que existe la cola; activarla o quitarla es una variable
    de entorno.
  - Lo prueban tests de integración contra Postgres y Redis reales
    ([`click-queue.integration.test.ts`](../../apps/api/src/infrastructure/click-queue/click-queue.integration.test.ts)):
    entrega doble, caída antes de confirmar, Postgres caído, Redis caído y colgado, timeout
    ambiguo, entradas inválidas y enlaces inexistentes. El e2e corre contra compose con la cola
    activa y espera a que lleguen los clics sondeando la API de estadísticas.
- Negativas / lo que aceptamos:
  - **Consistencia eventual**: el contador del listado y las estadísticas van por detrás de las
    visitas lo que tarde el consumidor (en reposo, menos de un segundo; tras 40 s de carga máxima
    con modelo cerrado, ~2,5 minutos, revisión v4 abajo). La web no cambia.
  - **Límite de AOF `everysec`** (decisión 7).
  - **La cola de comandos de node-redis crece con Redis colgado**, como en la caché (ADR 0010):
    `withTimeout` abandona la espera, pero el comando sigue en la cola del cliente hasta que Redis
    responde o se corta la conexión. Con Redis conectado y sin contestar, cada visita añade un
    `XADD` (y la caché y el límite, los suyos) que ocupa memoria durante el cuelgue. Cuando Redis
    vuelve, esos `XADD` llegan al stream y `event_id` evita contarlos dos veces, porque esos clics
    ya se escribieron directo.
  - **Los consumidores antiguos se acumulan en el grupo**: cada arranque añade un nombre
    `<host>-<uuid>` que nunca se borra, así que `XINFO CONSUMERS` crece. No tienen pendientes (sus
    entradas se reclaman a los 60 s) y no afectan a la entrega. Limpiarlos (`XGROUP DELCONSUMER`
    de los inactivos sin pendientes) queda fuera de la v4.
  - Con Redis colgado, cada visita paga hasta 200 ms antes de escribir directo (como la caché).
  - El consumidor comparte CPU y pool de Postgres con la redirección; el informe mide eso.
  - `pnpm test:integration` vacía Redis entre tests: la API de compose pierde su grupo, avisa con
    `NOGROUP` y lo vuelve a crear. No pierde clics de los tests (usan sus propios streams), pero sí
    los pendientes de la propia API en ese momento.
- Cuándo revisarla: con el informe de carga de #33 (si la cola no baja la latencia o el atraso con
  carga es grande; revisada abajo), si se añade un Redis alojado a la demo pública (necesita
  persistencia y `noeviction`) o si algún día hay tráfico real (cola de mensajes fallidos, métricas
  de la cola, limpieza de consumidores).

## Revisión v4 (#33)

**La decisión se mantiene.** El
[informe de carga](../aprendizajes/prueba-de-carga-cola-de-clics.md) cumple las dos condiciones de
revisión que fijaba #33:

- **La cola baja la latencia de la redirección** según la regla fijada antes de medir, en los dos
  patrones (p95 de 40,57 a 5,88 ms con 1 000 enlaces y de 117,87 a 6,99 ms con uno; rangos sin
  solapar). Ningún clic perdido ni duplicado en 4,7 millones de clics ni en el bot con Redis parado.
- **Pero el atraso con carga es grande**: con 50 VU sin pausa (modelo cerrado), al acabar k6 quedaban
  en el stream más eventos que peticiones medidas en `reparto`, y el consumidor tardó ~2,5 minutos en
  vaciarlo. Durante ese tiempo el contador del panel va por detrás.

**Decisión: se acepta el atraso y se documenta**, sin cambiar la web ni el consumidor. Por qué: solo se
vio en una prueba de estrés con modelo cerrado, que con la cola dispara las visitas a ~7 veces la
capacidad sin cola (~20 veces con un solo enlace), y la demo de Render no tiene cola. El atraso queda
en las consecuencias negativas de arriba (consistencia eventual) con la cifra medida.

- Descartado: **un aviso en el panel** («los contadores pueden ir por detrás»). Para que diga algo
  cierto haría falta un endpoint de métricas de la cola (`XLEN`, pendientes), fuera del alcance de la
  v4; un texto fijo sería ruido permanente para un caso que en reposo no se nota.
- No implementado: escribir el lote con un solo `UPDATE`, que podría acelerar el vaciado con muchos
  enlaces. Es una propuesta en la revisión v4 del ADR 0008, con su problema de orden de bloqueos.

**Nueva condición de revisión**: una prueba con tráfico abierto (`constant-arrival-rate`) que muestre
que `XLEN` no vuelve a ~0 durante la prueba, o activar la cola en un despliegue con usuarios.

# ADR 0010: Caché de enlaces en Redis con cache-aside

- Fecha: 2026-12-05
- Estado: Aceptada (decisiones abiertas 4, 6, 9 y 10 de la spec v3, reversibles; revisar en el PR
  de la versión)

## Contexto

Cada redirección hace dos viajes a Postgres: leer el enlace y registrar el clic (ADR 0003 y 0008).
La v3 quiere medir si una caché mejora la redirección (spec `docs/specs/v3.md`), con una línea base
ya tomada antes de tocar nada
([nota](../aprendizajes/prueba-de-carga-y-percentiles.md)). Condiciones:

- El visitante no debe notar nada: sigue siendo un 302 sin caché HTTP (ADR 0002), cada visita se
  cuenta en Postgres y un enlace caducado responde 410 a su hora.
- El despliegue gratuito (Render, ADR 0005) no tiene Redis y no debe cambiar ni costar más.
- Redis no puede convertirse en un punto de fallo nuevo: si cae, la redirección sigue.

## Decisión

**Cache-aside sobre la lectura del enlace, con un decorador del puerto `LinkRepository` en
infraestructura y Redis opcional.**

- **Decorador**
  ([`cached-link-repository.ts`](../../apps/api/src/infrastructure/cache/cached-link-repository.ts)):
  envuelve solo `findByCode`. Busca `link:<código>` en Redis; si está, lo devuelve; si no, lo lee
  de Postgres y, si existe, lo guarda con `SET … EX <TTL>` sin que la visita espere a esa escritura. El resto de métodos delegan sin
  cambios. El caso de uso `resolveLink` **no cambia**: sigue comprobando la caducidad con el reloj
  inyectado (por eso un enlace caducado en caché responde 410 a su hora) y sigue registrando el clic
  en Postgres.
- **Valor en JSON validado al leerlo** con un esquema Zod que convierte `createdAt` y `expiresAt`
  en `Date`. Sin esa conversión, `isExpired` compararía un string con un `Date`, daría `false` sin
  error y un enlace caducado seguiría redirigiendo. Un valor que no valida (o que no es JSON) se
  trata como fallo de caché: se lee de Postgres, se registra un `warn` y se sobrescribe.
- **TTL** configurable con `LINK_CACHE_TTL_SECONDS` (300 s por defecto; `0` desactiva la caché
  aunque haya Redis, para comparar con y sin caché en el mismo commit). Como los enlaces no cambian,
  el TTL no protege de datos viejos: solo acota la memoria que ocupan los enlaces que ya nadie
  visita.
- **Sin invalidación**: los enlaces no se editan ni se borran (no hay rutas para ello).
- **Sin caché negativa**: un código inexistente siempre va a Postgres, así que un enlace creado
  después de una visita fallida funciona al momento. Contrapartida: recorrer códigos al azar sigue
  llegando a Postgres (lo frena el rate limiting de #25, no la caché).
- **`clicks` puede ir por detrás** hasta un TTL en un enlace leído de la caché. Su único
  consumidor, la redirección, no lo usa; el listado y las estadísticas no pasan por la caché. Está
  documentado en el puerto (`application/ports.ts`).
- **Redis opcional**: `main.ts` solo envuelve el repositorio si hay `REDIS_URL` y el TTL es mayor
  que 0. Sin `REDIS_URL` la API se comporta exactamente como en la v2; `render.yaml` no cambia.
- **Fallo abierto** ([`redis-client.ts`](../../apps/api/src/infrastructure/cache/redis-client.ts)):
  - `main.ts` no espera a `connect()`: conecta en segundo plano y la API arranca aunque Redis no
    esté. node-redis reintenta solo y la caché empieza a funcionar cuando conecta.
  - `disableOfflineQueue: true`: sin conexión, un comando falla al momento en vez de quedarse en
    cola. Además, mientras el cliente no está listo, el decorador ni lo intenta y va a Postgres.
  - `connectTimeout` de 1 s y, en el decorador, una carrera de cada `GET`/`SET` contra un
    temporizador de 200 ms: un Redis que acepta la conexión pero no contesta no frena la
    redirección más de eso. No sirve la opción `timeout` de comando de node-redis: solo cubre la
    espera hasta que el comando se envía, no la respuesta (comentario en `commands-queue.js` de
    `@redis/client` 5.12.5).
  - `client.on('error', …)` es obligatorio (sin él node-redis tumba el proceso) y registra **un**
    `warn` por caída, no uno por reintento; al volver Redis se registra `redis ready` y se rearma.
  - Igual en el decorador: si un `GET` o `SET` falla o vence, se registra **un** `warn` por racha
    de fallos (no uno por visita); la racha acaba con el primer comando que responde.
  - El cliente se cierra en el apagado ordenado, junto al pool de Postgres, con `destroy()` y no con
    `close()`: `close()` espera a que se vacíe la cola y con Redis colgado no terminaría. Lo que se
    pierde es caché.
- **Cliente oficial `redis` (node-redis)**: es el que mantiene Redis, trae los tipos y tiene las
  opciones que necesita el fallo abierto (cola desactivada y timeout de conexión).
  Descartado `ioredis`: también valdría, pero no aporta nada que haga falta aquí frente al cliente
  oficial.
- **Redis en local y en CI**: servicio `redis` en `compose.yaml` (imagen oficial `redis:8-alpine`,
  health check, puerto 6379 publicado para `pnpm dev` y los tests de integración; la API depende de
  él) y en el job `check` del CI.

## Alternativas consideradas

- **Caché en memoria del proceso** (un `Map` con caducidad): sin dependencia ni red, pero cada
  instancia tendría su copia (no se comparte al escalar), se pierde en cada despliegue y no es lo
  que pide el roadmap («antes y después de Redis»).
- **Un puerto nuevo de caché en `application`** (`LinkCache` con `get`/`set` y el caso de uso
  orquestando): haría visible la caché en el caso de uso, pero es una abstracción sin segunda
  necesidad (principio 3) y obligaría a cambiar `resolveLink` y sus tests. El decorador mantiene la
  caché como un detalle de infraestructura.
- **Escribir en la caché al crear el enlace** (write-through): ahorraría el primer fallo, pero
  llenaría Redis con enlaces que quizá nadie visite y acoplaría la creación a Redis.
- **Fallo cerrado** (si Redis cae, error): Redis pasaría a ser un punto único de fallo para una
  mejora de rendimiento.
- **Caché HTTP** (`Cache-Control` en el 302): el navegador dejaría de pasar por el servidor y no se
  contarían las visitas (ADR 0002).

## Consecuencias

- Positivas:
  - El caso de uso y el dominio no saben que existe la caché; cambiarla o quitarla es tocar
    `main.ts`.
  - Lo prueban tests de integración contra Postgres y Redis reales
    ([`cached-link-repository.integration.test.ts`](../../apps/api/src/infrastructure/cache/cached-link-repository.integration.test.ts)):
    segunda búsqueda servida desde Redis con TTL, sin caché negativa, 410 a su hora con el enlace
    en caché, 100 redirecciones concurrentes con contador 100 y 100 filas, y redirección sin
    esperas con Redis caído y con Redis conectado pero colgado (un proxy TCP que deja de reenviar).
- Negativas / lo que aceptamos:
  - La caché solo quita una `SELECT` por clave primaria; el clic sigue escribiendo en Postgres
    dentro de la petición. Es probable que la mejora medida sea pequeña (hipótesis de la spec, la
    confirma o la desmiente el informe de #24).
  - Una pieza más en local y en CI (servicio Redis).
  - Con Redis caído solo hay un `warn` por caída: el estado actual hay que deducirlo de los logs
    (`redis unavailable` / `redis ready`), no de `/health`, que solo mira Postgres.
  - Con Redis colgado, cada visita paga hasta 200 ms de espera antes de ir a Postgres, durante todo
    el tiempo que dure el cuelgue.
- Pregunta abierta: un cortocircuito (_circuit breaker_) que deje de consultar Redis durante un
  rato tras varios fallos seguidos quitaría esa espera. No se hace en la v3: añade estado y
  umbrales que habría que justificar con una medición.
- Cuándo revisarla: con el informe de carga de #24 (si la mejora no compensa la pieza extra), si
  los enlaces pasan a poder editarse o borrarse (haría falta invalidar), o si se añade un Redis
  alojado a la demo pública.

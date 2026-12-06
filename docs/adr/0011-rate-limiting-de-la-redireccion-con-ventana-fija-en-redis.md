# ADR 0011: Rate limiting de la redirección con ventana fija en Redis

- Fecha: 2026-12-05
- Estado: Aceptada (decisiones abiertas 7, 8 y 9 de la spec v3, reversibles; revisar en el PR de
  la versión)

## Contexto

La redirección `/:code` es pública: cualquiera puede pedirla sin clave. Un cliente que la pide sin
parar infla los clics de un enlace (cada visita es un `UPDATE` + `INSERT` en Postgres, ADR 0003 y 0008) y puede saturar la base de datos. Además, la caché no guarda los códigos inexistentes
(ADR 0010), así que recorrer códigos al azar llega siempre a Postgres. La v3 pide que «el límite
devuelva 429» (spec `docs/specs/v3.md`, «Rate limiting»). Condiciones:

- Redis ya existe como pieza opcional para la caché (ADR 0010); el despliegue gratuito de Render
  (ADR 0005) no lo tiene y no debe cambiar.
- `/health`, `/docs`, `/openapi.json`, `/api/*` y la web no deben devolver nunca 429: el health
  check de Render reiniciaría la app.
- La v2 decidió no tratar la IP del visitante (país «Desconocido», #21). Si el límite la necesita,
  no puede acabar ni en Postgres ni en los logs.
- Detrás del proxy de Render todas las conexiones llegan desde la IP del proxy.

## Decisión

**Ventana fija de 60 s por cliente, contada en Redis, solo en la redirección y desactivada por
defecto.**

- **Ventana fija de 60 s**
  ([`redis-rate-limiter.ts`](../../apps/api/src/infrastructure/rate-limit/redis-rate-limiter.ts)):
  la ventana empieza en cada minuto del reloj inyectado (`floor(ahora / 60 000) × 60 000`). La
  clave es `ratelimit:<cliente>:<inicio de ventana>` y cada visita hace `MULTI` + `INCR` +
  `EXPIRE` + `EXEC`: incremento y caducidad van juntos, así que ninguna clave se queda sin
  caducidad. Si el recuento supera `RATE_LIMIT_PER_MINUTE`, la visita se rechaza.
- **`EXPIRE` con los segundos que quedan de la ventana, no `EXPIREAT`**: `EXPIREAT` recibe un
  instante absoluto que Redis compara con **su** reloj, no con el inyectado; con relojes distintos
  (o con el reloj fijo de los tests) la clave caducaría a destiempo. Los segundos que faltan sí
  significan lo mismo en los dos relojes.
- **Respuesta al rechazar**
  ([`redirect-route.ts`](../../apps/api/src/infrastructure/http/redirect-route.ts)): 429, cabecera
  `Retry-After = max(1, ceil((finVentana − ahora) / 1000))` y una página HTML en español con la
  misma plantilla que 404 y 410 (`tooManyRequestsPage` en `pages.ts`). Una visita rechazada no lee
  el enlace ni registra el clic. El 429 está documentado en el OpenAPI de la redirección.
- **Solo en la redirección, dentro de su handler y antes de validar el código**: así cuentan
  también los códigos mal formados o inexistentes, que es justo lo que hace quien recorre códigos al
  azar. No con `app.use('/:code')`: en Hono ese patrón encaja con cualquier ruta de un segmento,
  también `/health` y `/docs`.
- **Cliente = IP del socket**
  ([`socket-client.ts`](../../apps/api/src/infrastructure/http/socket-client.ts)), la de quien
  abre la conexión TCP con la API, leída con `getConnInfo` del adaptador de Node de Hono.
- **Inyectado desde `main.ts`**: el limitador y la función que identifica al cliente entran en
  `createApp` como `rateLimit`. Sin `rateLimit`, la redirección se comporta como en la v2. Los
  tests de la app pasan un limitador que deja pasar N y un cliente fijo, sin mocks de módulos.
- **Desactivado por defecto**: `RATE_LIMIT_PER_MINUTE` vale `0` (`config.ts`). Detrás del proxy de
  Render todas las visitas compartirían la IP del proxy y, por tanto, un solo contador: al llegar al
  límite, la redirección respondería 429 a todo el mundo. `docs/despliegue.md` avisa de no
  activarlo detrás de un proxy. Mayor que 0 sin `REDIS_URL`, la API no arranca y dice por qué:
  mejor eso que creer que hay un límite que no existe. `compose.yaml` lo activa en local con
  `${RATE_LIMIT_PER_MINUTE:-600}` (el e2e hace menos de 50 redirecciones) y los ficheros de carga lo
  ponen a 0 (`carga/sin-cache.env`, `carga/con-cache.env`) o a 100 (`carga/limite.env`).
- **La IP solo vive en la clave de Redis** hasta que caduca al final de la ventana: no se guarda en
  Postgres ni se escribe en los logs.
- **Fallo abierto**: si el `MULTI` falla o vence, la visita pasa y se registra **un** `warn` por
  racha de fallos (`rate limit failing, visits pass without limit`), sin la clave ni la IP. La
  disponibilidad de la redirección vale más que el límite.
- **Timeout de 200 ms compartido con la caché**: `REDIS_TIMEOUT_MS` y `withTimeout` pasan de
  `cached-link-repository.ts` a `redis-client.ts`, y los usan los dos. Es el mismo problema (la
  opción `timeout` de node-redis no cubre la respuesta, ADR 0010) con la misma solución.
- **Un solo cliente de Redis**: `main.ts` lo crea si hay `REDIS_URL` y lo necesita la caché (TTL
  mayor que 0) o el límite (mayor que 0).

### Decisiones menores de los agentes (#25)

- **Si no se identifica al cliente, la visita pasa sin límite**: `identifyClient` devuelve
  `undefined` si el socket no tiene dirección, y el handler no llama al limitador. Alternativa
  descartada: un contador común para «desconocidos», que haría pagar a todos por uno.
- **El limitador intenta el comando aunque Redis no esté listo**, a diferencia de la caché, que
  comprueba `isReady` y va directa a Postgres. Con `disableOfflineQueue` el comando falla al
  momento, así que no hay espera; a cambio, el limitador registra **su propio** aviso y en los logs
  se distingue que el límite no está funcionando, no solo que Redis está caído.

## Alternativas consideradas

- **Token bucket** (cubo de fichas que se rellena a ritmo constante): admite ráfagas controladas y
  no tiene bordes de ventana, pero guarda dos valores por cliente (fichas y última recarga) y
  necesita un script Lua para leer y escribir de forma atómica. Más difícil de explicar y de probar
  con un reloj fijo, para un problema que la ventana fija resuelve bien.
- **Ventana deslizante** (log de marcas de tiempo en un conjunto ordenado, o media ponderada de
  dos ventanas): quita la ráfaga del cambio de ventana, pero el log guarda una entrada por visita
  y la ponderada es una aproximación que hay que explicar. La ráfaga de la ventana fija se acepta y
  se documenta.
- **Límite global** (middleware sobre todas las rutas): rechazaría también `/health` y Render
  reiniciaría la app; y `/api/*` ya está protegida por la clave de administración.
- **Leer `X-Forwarded-For`**: resolvería el problema del proxy, pero cualquiera puede inventar esa
  cabecera si llega a la app sin pasar por el proxy (`*.onrender.com` es accesible directamente) y
  no se ha consultado documentación oficial de cómo la pone Render. Mismo razonamiento que el país
  en la v2 (#21).
- **Contar en memoria del proceso** (un `Map`): sin red, pero cada instancia tendría su contador y
  se pierde al reiniciar. Redis ya está para la caché.
- **Fallo cerrado** (si Redis falla, 429 o 503): Redis pasaría a ser un punto único de fallo de la
  redirección.

## Consecuencias

- Positivas:
  - El límite es un detalle de infraestructura: dominio y casos de uso no cambian. Quitarlo es no
    pasar `rateLimit` desde `main.ts`.
  - Lo prueban tests de la app con un limitador inyectado (`app.test.ts`: 429 con `Retry-After` y
    página en español sin registrar el clic, el código mal formado cuenta, `/health`, `/docs`,
    `/openapi.json` y `/api/links` nunca dan 429), tests de integración con Redis real y reloj fijo
    ([`redis-rate-limiter.integration.test.ts`](../../apps/api/src/infrastructure/rate-limit/redis-rate-limiter.integration.test.ts):
    N pasan y la N+1 se rechaza con los segundos correctos, otra ventana u otro cliente empiezan de
    cero, `TTL` de la clave igual a los segundos que faltan, Redis caído o colgado sin esperas) y
    una ejecución de k6 contra compose: 100 respuestas 302 y 50 respuestas 429 con `Retry-After`
    válido ([informe](../aprendizajes/prueba-de-carga-y-percentiles.md#el-límite-de-visitas-25)).
- Negativas / lo que aceptamos:
  - **Ráfaga de hasta el doble en el cambio de ventana**: un cliente puede hacer el límite en el
    último segundo de una ventana y otra vez el límite en el primero de la siguiente.
  - **Todas las ventanas cambian a la vez** (en cada minuto del reloj), no a los 60 s de la primera
    visita de cada cliente.
  - **Una visita rechazada también suma**: el `INCR` va antes de comparar. No cambia nada para el
    cliente (sigue rechazado hasta el final de la ventana), pero el contador no es «visitas
    servidas».
  - **IPv6**: cada dirección tiene su contador. Un cliente con un prefijo /64 puede rotar de
    dirección y esquivar el límite. Agrupar por /64 queda fuera.
  - **No sirve detrás de un proxy** hasta resolver la identidad del cliente: por eso la demo pública
    no lo tiene.
  - **Más latencia con Redis**: con caché y límite activos, cada redirección hace dos idas y
    vueltas a Redis (el `MULTI` del límite y el `GET` de la caché). Si Redis acepta la conexión
    pero no contesta, el peor caso es ~400 ms (200 ms de cada una) antes de ir a Postgres, mientras
    dure el cuelgue. Ese coste no se ha medido con el límite activo y alto.
- Cuándo revisarla: si la demo pública necesita el límite (habrá que resolver la identidad del
  cliente detrás del proxy), si aparece abuso que aproveche la ráfaga del cambio de ventana, o si
  una medición con el límite activo muestra que la ida y vuelta extra a Redis pesa.

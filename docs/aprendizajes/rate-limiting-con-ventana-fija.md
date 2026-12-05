# Rate limiting con ventana fija: el 429 de la redirección

> 2026-12-05 · v3 · #25 · decisión en
> [ADR 0011](../adr/0011-rate-limiting-de-la-redireccion-con-ventana-fija-en-redis.md)

## En pocas palabras

Desde la v3, si `RATE_LIMIT_PER_MINUTE` es mayor que 0 (y hay Redis), cada cliente puede visitar
enlaces cortos un número máximo de veces por minuto. La que se pasa recibe **429 Too Many
Requests**, una cabecera `Retry-After` con los segundos que faltan y una página en español; no se
lee el enlace ni se cuenta el clic. El recuento vive en Redis con una **ventana fija** de 60 s: un
contador por cliente y por minuto del reloj, que caduca solo. Viene **desactivado** porque, detrás
del proxy de Render, todos los visitantes parecerían el mismo cliente.

Comprobado con k6 contra compose con límite 100: 150 visitas seguidas desde una IP dieron 100
respuestas 302 y 50 respuestas 429, todas con `Retry-After` válido
([informe](prueba-de-carga-y-percentiles.md#el-límite-de-visitas-25)).

## La analogía

El torno de un gimnasio con bono de 100 entradas por hora en punto. Cada vez que pasas la tarjeta,
el torno apunta una raya en la hoja de esa hora (**contador de la ventana**). Con la raya 101 no
abre y la pantalla dice «vuelve dentro de 12 minutos» (**429 + `Retry-After`**). A las en punto se
cambia de hoja y todo el mundo empieza de cero; las hojas viejas se tiran solas (**caducidad de la
clave**). Si el torno pierde la conexión con la hoja, deja pasar a todo el mundo antes que dejar a
todo el mundo fuera (**fallo abierto**).

El fallo del sistema también se ve en la analogía: quien pasa 100 veces entre las 9:59 y las 10:00
y otras 100 entre las 10:00 y las 10:01 ha entrado 200 veces en dos minutos sin que el torno diga
nada (**la ráfaga del cambio de ventana**, abajo).

## El flujo

```mermaid
flowchart TD
    V["GET /x7k"] --> A{"¿límite activo y<br/>cliente identificado?"}
    A -- no --> C
    A -- sí --> M["Redis: MULTI · INCR ratelimit:&lt;ip&gt;:&lt;inicio&gt;<br/>· EXPIRE segundos restantes · EXEC<br/>(máx. 200 ms)"]
    M -- "error o vence" --> W["warn (sin clave ni IP)<br/>la visita pasa"] --> C
    M -- "recuento ≤ límite" --> C["¿código válido? → resolveLink<br/>→ 302, 404 o 410"]
    M -- "recuento > límite" --> R["429 · Retry-After<br/>página en español<br/>(no lee el enlace ni cuenta el clic)"]
```

## Cómo está hecho aquí

- **El limitador**
  ([`redis-rate-limiter.ts`](../../apps/api/src/infrastructure/rate-limit/redis-rate-limiter.ts)):
  una función `(clientId) => Promise<decisión>`. Calcula el inicio de la ventana con el reloj
  inyectado (`floor(ahora / 60 000) × 60 000`), arma la clave `ratelimit:<cliente>:<inicio>` y
  manda en un `MULTI` el `INCR` y el `EXPIRE`. Si el número que devuelve `INCR` pasa del límite,
  rechaza con los segundos que faltan para el final de la ventana.
- **`MULTI` para que nunca quede una clave sin caducidad**: si el `INCR` fuera solo y el proceso
  muriera antes del `EXPIRE`, la IP quedaría en Redis para siempre. `MULTI` … `EXEC` ejecuta los
  dos comandos seguidos, sin otro comando de otro cliente en medio.
- **`EXPIRE` y no `EXPIREAT`**: `EXPIREAT` recibe un instante («caduca a las 12:01:00») que Redis
  compara con **su** reloj. La app calcula la ventana con el reloj inyectado, que en los tests es
  fijo y en producción podría no coincidir con el de Redis. `EXPIRE 45` («dentro de 45 s») vale
  igual en los dos relojes.
- **`Retry-After = max(1, ceil((finVentana − ahora) / 1000))`**: segundos enteros redondeados hacia
  arriba, para no invitar a volver un instante antes de tiempo; y nunca 0, que significaría «ya».
  El test de integración lo fija con un reloj en 12:00:15,200 (faltan 44,8 s → `Retry-After` 45) y
  en 12:00:59,999 (→ 1).
- **Dónde se aplica**
  ([`redirect-route.ts`](../../apps/api/src/infrastructure/http/redirect-route.ts)): dentro del
  handler de `/:code`, **antes** de validar el código. Así cuenta también quien recorre códigos al
  azar, que la caché no frena (no guarda los inexistentes, ADR 0010). No se usa
  `app.use('/:code')` porque ese patrón encaja con cualquier ruta de un segmento: `/health` y
  `/docs` también podrían recibir 429.
- **Quién es el cliente**
  ([`socket-client.ts`](../../apps/api/src/infrastructure/http/socket-client.ts)): la IP del
  socket, con `getConnInfo` del adaptador de Node de Hono. No se lee `X-Forwarded-For`: la escribe
  el cliente y cualquiera puede inventarla. Si no hay dirección, la visita pasa sin consultar el
  límite.
- **Inyectado desde [`main.ts`](../../apps/api/src/main.ts)**: `rateLimit = { limiter,
identifyClient }` solo si hay Redis y el límite es mayor que 0. En los tests de la app,
  `identifyClient` lee una cabecera de prueba y el limitador es un `Map` que deja pasar N; nada de
  mocks de módulos.
- **La IP no sale de Redis**: vive en la clave hasta que caduca (como mucho, el resto del minuto).
  No va a Postgres, el aviso de fallo no la incluye y los logs de petición solo tienen método,
  ruta, estado y milisegundos.

## La ráfaga de hasta el doble

La ventana fija cuenta por minutos del reloj, no por «los últimos 60 s». Con límite 100:

| Hora         | Visitas | Ventana | Recuento | Respuesta |
| ------------ | ------- | ------- | -------- | --------- |
| 12:00:59,500 | 100     | 12:00   | 1 → 100  | 302       |
| 12:01:00,100 | 100     | 12:01   | 1 → 100  | 302       |

200 visitas aceptadas en 0,6 s, el doble del límite. Es el peor caso: dentro de cualquier periodo
de 60 s que cruce un cambio de ventana caben hasta 2 × límite. Se acepta porque el objetivo es
frenar a quien martillea durante minutos, no medir el ritmo al milisegundo, y se documenta en el
ADR 0011. Lo arreglaría una ventana deslizante o un token bucket (abajo).

Otras dos consecuencias de la ventana fija:

- **Todos cambian de ventana a la vez**, en cada minuto del reloj. Si muchos clientes estaban
  bloqueados, a las en punto vuelven todos juntos.
- **Una visita rechazada también suma** (el `INCR` va antes de comparar). Para el cliente no cambia
  nada: sigue rechazado hasta el final del minuto.

## Fallo abierto

El límite protege la redirección; si falla, la redirección no puede fallar con él.

- Si el `MULTI` falla (Redis caído) o no responde en **200 ms** (Redis colgado), la visita pasa.
  El tiempo y la función `withTimeout` son los mismos que usa la caché, ahora en
  [`redis-client.ts`](../../apps/api/src/infrastructure/cache/redis-client.ts).
- Un solo `warn` por racha de fallos (`rate limit failing, visits pass without limit`), sin la
  clave ni la IP.
- A diferencia de la caché, el limitador no mira si el cliente está listo: intenta el comando, que
  falla al momento (`disableOfflineQueue`), y así deja **su** aviso. En los logs se ve que el límite
  no funciona, no solo que Redis está caído.
- Coste: con caché y límite activos y Redis colgado, cada visita puede esperar ~400 ms (200 del
  límite y 200 de la caché) antes de ir a Postgres.

## Por qué viene desactivado

En Render la app está detrás de un proxy: la conexión TCP la abre el proxy, así que la IP del
socket es la suya para **todas** las visitas. Con el límite activo, todos compartirían un contador
y, al llegar al límite, la redirección daría 429 a todo el mundo. Leer `X-Forwarded-For` lo resolvería
solo si nadie pudiera saltarse el proxy, y `*.onrender.com` es accesible directamente. Por eso
`RATE_LIMIT_PER_MINUTE` vale 0 por defecto, la demo no lo tiene y
[`docs/despliegue.md`](../despliegue.md) avisa de no activarlo detrás de un proxy. En local no hay
proxy y compose lo activa con 600.

## Trade-offs (cuándo NO)

- **Cuando no sabes quién es el cliente.** Detrás de un proxy o un balanceador sin una cabecera de
  confianza, limitar por IP castiga a todos a la vez.
- **Cuando la ráfaga del borde importa.** Si el límite protege algo caro (envío de SMS, intentos de
  contraseña), 2 × límite en un segundo puede ser inaceptable: ventana deslizante o token bucket.
- **Con IPv6 tal cual.** Cada dirección es un cliente, y un cliente con un prefijo /64 tiene
  millones de direcciones para rotar. Lo habitual es agrupar por /64; aquí no se hace.
- **Alternativas**:
  - **Token bucket**: un cubo de N fichas que se rellena a ritmo constante; cada visita gasta una.
    Permite ráfagas controladas y no tiene bordes, pero guarda dos valores por cliente y necesita
    un script Lua para que leer y escribir sea atómico.
  - **Ventana deslizante**: un registro con la hora de cada visita (preciso, una entrada por visita)
    o una media ponderada de la ventana actual y la anterior (barata, aproximada).
  - **Límite global**: rechazaría también `/health` y Render reiniciaría la app.

## Preguntas de entrevista (con respuesta)

1. **«¿Qué algoritmo de rate limiting usaste y por qué?»** — Ventana fija de 60 s en Redis: una
   clave por cliente y minuto, `INCR` y `EXPIRE` en un `MULTI`. Es el más simple de explicar y de
   probar con un reloj fijo, y basta para frenar a quien martillea la redirección. Su defecto
   conocido es la ráfaga del cambio de ventana; token bucket o ventana deslizante lo quitan a
   cambio de más estado o un script Lua.
2. **«¿Qué es la ráfaga de hasta el doble?»** — Como la ventana va por minutos del reloj, un
   cliente puede hacer 100 visitas a las 12:00:59 y otras 100 a las 12:01:00: 200 en un segundo, y
   las dos tandas pasan porque caen en ventanas distintas. Lo acepto porque aquí no protejo algo
   caro por petición, y está documentado.
3. **«¿Por qué `EXPIRE` y no `EXPIREAT`?»** — `EXPIREAT` es un instante que Redis compara con su
   reloj, y yo calculo la ventana con el reloj de la app, que en los tests es fijo. Si no
   coinciden, la clave caducaría antes o después de tiempo. «Dentro de 45 s» significa lo mismo en
   los dos relojes. Y va en el mismo `MULTI` que el `INCR` para que ninguna clave se quede sin
   caducidad.
4. **«¿Cómo identificas al cliente y qué pasa detrás de un proxy?»** — Por la IP del socket. Detrás
   de un proxy, como el de Render, todas las visitas llegan con la IP del proxy y compartirían un
   contador; por eso el límite viene desactivado y está documentado no activarlo ahí. No leo
   `X-Forwarded-For` porque, si se puede llegar a la app sin pasar por el proxy, cualquiera la
   inventa.
5. **«¿Qué pasa si Redis se cae?»** — Fallo abierto: la visita pasa y se registra un aviso por
   racha de fallos, sin la IP. Cada intento tiene un límite de 200 ms. Prefiero perder el límite un
   rato a convertir Redis en un punto único de fallo de la redirección.

# Prueba de carga de la redirección

Script de [k6](https://grafana.com/docs/k6/latest/) que mide `GET /:code` contra la app de
`docker compose`. k6 no se instala: corre en el servicio `k6` de `compose.yaml` (perfil `carga`,
versión fijada), que monta esta carpeta en `/carga`. Método y resultados en `docs/aprendizajes/`.
El bot HTTP que compara visitas enviadas con clics contados (`clics.js`) tiene su propia sección,
[más abajo](#bot-http-de-clics-visitas-enviadas-frente-a-clics-contados).

## Qué hace

- `setup()` crea sus enlaces con `POST /api/links` (destinos `https://example.com/…`), con la clave
  de administración que compose pasa en `ADMIN_API_KEY` (la misma de la API, por un ancla YAML).
- 50 VU constantes en dos escenarios seguidos: `calentamiento` (10 s, no cuenta) y `medicion`
  (30 s). Las cifras salen de las submétricas `{scenario:medicion}`.
- No sigue la redirección y comprueba que la respuesta sea `302`. Si alguna no lo es, fallan los
  umbrales de `checks` y `http_req_failed`, k6 termina con error y **la ejecución no es válida**.

Patrones (`-e PATRON=…`):

| Patrón     | Enlaces | Cada petición va a… |
| ---------- | ------- | ------------------- |
| `reparto`  | 1 000   | uno al azar         |
| `caliente` | 1       | siempre el mismo    |

## Cómo lanzarla

Con la app levantada (imagen del commit que se mide) y el límite de visitas desactivado:

```
docker compose --env-file carga/con-cache.env up --build --detach --wait
```

Sin `--env-file`, compose activa el límite de visitas (`RATE_LIMIT_PER_MINUTE`, 600 por minuto y
cliente): k6 hace miles de visitas desde una sola IP, recibiría 429 y la ejecución no sería
válida. También activa la cola de clics (`CLICK_QUEUE_ENABLED=true`, ADR 0012). Todos los ficheros
`.env` de esta carpeta fijan el límite y la cola explícitamente:

| Fichero         | Caché (`LINK_CACHE_TTL_SECONDS`) | Límite (`RATE_LIMIT_PER_MINUTE`) | Cola (`CLICK_QUEUE_ENABLED`) | Para qué                                    |
| --------------- | -------------------------------- | -------------------------------- | ---------------------------- | ------------------------------------------- |
| `sin-cache.env` | `0`                              | `0`                              | `false`                      | v3: sin caché                               |
| `con-cache.env` | `300`                            | `0`                              | `false`                      | v3: con caché (línea base); bot síncrono    |
| `limite.env`    | `300`                            | `100`                            | `false`                      | v3: provocar el 429                         |
| `sin-cola.env`  | `300`                            | `0`                              | `false`                      | v4: escritura síncrona de los clics         |
| `con-cola.env`  | `300`                            | `0`                              | `true`                       | v4: clics por la cola; bot HTTP con la cola |

`sin-cola.env` y `con-cola.env` solo se diferencian en la cola: son la pareja que compara la v4
(#33: `resultados/<sin-cola|con-cola>-<patrón>-<n>.json`, 5 rondas en orden equilibrado; lecturas
de la sesión en `resultados/lecturas-v4.md` y método en el
[informe](../docs/aprendizajes/prueba-de-carga-cola-de-clics.md)).
`sin-cola.env` fija lo mismo que `con-cache.env`; se separan para que cada informe nombre su propia
configuración.

Cada patrón, guardando el resumen en `resultados/` (cambia el nombre en cada ejecución):

```
docker compose --profile carga run --rm --no-deps k6 run -e PATRON=reparto --summary-export resultados/linea-base-reparto-1.json redireccion.js
docker compose --profile carga run --rm --no-deps k6 run -e PATRON=caliente --summary-export resultados/linea-base-caliente-1.json redireccion.js
```

`--no-deps` evita que compose toque la app ya levantada. Las rutas son relativas a `/carga`, el
directorio de trabajo del contenedor. Si falla un umbral, k6 termina con código 99; cualquier
código distinto de 0 (también un error en `setup()`) descarta la ejecución. `--summary-export`
escribe el JSON aunque la ejecución no sea válida: bórralo o renómbralo para que no parezca una
medición.

La imagen de k6 corre con un usuario sin privilegios (uid 12345). Con Docker Desktop (Windows,
macOS) puede escribir en `resultados/` sin más. En Docker sobre Linux la carpeta montada conserva
los permisos del host: añade `--user "$(id -u):$(id -g)"` después de `run` para que k6 escriba
como tu usuario.

## Comparar sin caché y con caché

`sin-cache.env` (`LINK_CACHE_TTL_SECONDS=0`) y `con-cache.env` (`LINK_CACHE_TTL_SECONDS=300`)
eligen la configuración sin editar `compose.yaml`; los dos ponen `RATE_LIMIT_PER_MINUTE=0`, y
los tres ficheros de la v3, `CLICK_QUEUE_ENABLED=false` (escritura síncrona de los clics, como en
la v3; sin esa línea, compose activaría la cola y ya no reproducirían la v3). `--env-file`
sustituye al `.env` de la raíz para la interpolación de `compose.yaml`, y las únicas variables que
interpola son `LINK_CACHE_TTL_SECONDS`, `RATE_LIMIT_PER_MINUTE` y `CLICK_QUEUE_ENABLED`: por eso
solo cambian el TTL, el límite y la cola. Diferencia que no fijan: la v3 se midió con Redis sin
persistencia y desde la v4 compose lo ejecuta siempre con AOF `everysec`, así que los `SET` de la
caché y los `INCR` del límite también se escriben en el AOF (efecto no medido).

```
docker compose --env-file carga/sin-cache.env up --build --detach --wait
docker compose --env-file carga/con-cache.env up --build --detach --wait
```

Antes y después de cada ejecución de k6, cuenta las claves de Redis:

```
docker compose exec redis redis-cli dbsize
```

Sin caché debe dar 0 y con caché más de 0; si no cuadra, la ejecución se descarta. Para que cada
bloque empiece limpio, antes de cada bloque sin caché vacía Redis, y antes de cada bloque con caché
pon a 0 sus contadores de aciertos; al acabar el bloque, léelos (`keyspace_hits` y
`keyspace_misses`):

```
docker compose exec redis redis-cli flushall
docker compose exec redis redis-cli config resetstat
docker compose exec redis redis-cli info stats
```

Los resúmenes se guardan como `resultados/<config>-<patrón>-<n>.json`, con `<config>` =
`sin-cache` o `con-cache` (por ejemplo, `resultados/con-cache-reparto-2.json`).

En la tanda de #24, `sin-cache-*-2` están descartadas, `sin-cache-*-2r` son las válidas y
`descartada-sin-cache-caliente-2b` es la comprobación que no cuenta (ver el informe en
`docs/aprendizajes/prueba-de-carga-y-percentiles.md`, «Ejecuciones descartadas»).

## Provocar el límite de visitas

`limite.env` deja la caché como `con-cache.env` y baja el límite a 100 visitas por minuto y
cliente. Con ese fichero, las visitas que lo superan reciben 429 con `Retry-After`, así que
`redireccion.js` (que exige `302`) falla sus umbrales. Para ver el 429 está `limite.js`: crea un
enlace y hace 150 visitas seguidas desde una sola IP (1 VU, menos de un segundo en local).

```
docker compose --env-file carga/limite.env up --build --detach --wait
docker compose --profile carga run --rm --no-deps k6 run --summary-export resultados/limite-1.json limite.js
```

Las variables de la shell tienen prioridad sobre `--env-file`: si tienes `RATE_LIMIT_PER_MINUTE`,
`LINK_CACHE_TTL_SECONDS` o `CLICK_QUEUE_ENABLED` exportadas, ganan ellas. Antes de levantar
cualquier configuración, comprueba que el límite, el TTL y la cola son los esperados con
`docker compose --env-file carga/<fichero>.env config api` (mira `RATE_LIMIT_PER_MINUTE`,
`LINK_CACHE_TTL_SECONDS` y `CLICK_QUEUE_ENABLED` en `environment`).

Cómo leer el resultado (en la salida de k6 o en el JSON):

- `visitas_302`: redirecciones; como mucho 100 (el límite).
- `visitas_429`: visitas rechazadas; al menos 1.
- `visitas_429_con_retry_after` y `retry_after_valido`: 429 con `Retry-After` entero entre 1 y 60.
  En el JSON, `passes` de `retry_after_valido` cuenta las válidas y `fails` las que no.
- `visitas_otro_estado`: cualquier otro estado; debe ser 0.

Si todos los umbrales se cumplen (en `thresholds` del JSON, todos `false`), la ejecución es válida:
lo esperado es 100 × 302 y 50 × 429. Si `visitas_302` pasa de 100, la prueba cruzó el cambio de
ventana (las ventanas empiezan en cada minuto del reloj y el contador vuelve a 0): descarta el JSON
y repite. Si lanzas dos veces dentro del mismo minuto, la segunda comparte contador con la primera
y verá menos 302; sigue siendo válida, pero para ver el reparto 100/50 espera al minuto siguiente.

No lances `pnpm test:integration` en medio de una tanda: los tests de integración truncan las
tablas de la misma base de datos y cambiarían las condiciones entre ejecuciones.

## Bot HTTP de clics: visitas enviadas frente a clics contados

`clics.js` convierte «el total del bot coincide con el contado» en una comprobación de un solo
comando. No mide latencia: envía un número fijo de visitas a la redirección y, al terminar,
comprueba por la API que cada enlace contó exactamente las que recibió.

Por qué existe junto al bot en proceso (`pnpm --filter @sv-cortito/api bot`, ADR 0009): aquel
llama a los casos de uso con un reloj simulado para rellenar analíticas creíbles (países, horas),
pero no pasa por HTTP. Este recorre el camino completo de una visita real (`GET /:code`, con la
hora del servidor), que es el que cambia la cola de eventos de la v4. Los dos se quedan.

Qué hace:

- `setup()` crea 100 enlaces con `POST /api/links` (destinos `https://example.com/carga/clics/…`).
- Escenario `shared-iterations`: 20 VU se reparten 10 000 visitas (`-e VISITAS=…` y `-e VUS=…`
  para cambiarlos). Cada iteración tiene un número único en toda la prueba
  (`exec.scenario.iterationInTest`): va al enlace `iteración % 100` con el `User-Agent` de ejemplo
  del dispositivo `⌊iteración / 100⌋ % 4` (desktop, mobile, tablet, other; los mismos del bot en
  proceso). Con 10 000 visitas, cada enlace recibe 100: 25 de cada dispositivo. Así el resultado
  esperado se calcula sin compartir contadores entre VU.
- No sigue la redirección y exige `302` en todas.
- `teardown()` consulta `GET /api/links/{code}/stats` de los 100 enlaces cada segundo hasta que
  cuadran o pasan 60 s, registra las comprobaciones (etiquetadas `fase:teardown`) e imprime cuánto
  tardó en cuadrar: `Clics cuadrados en … ms (n consulta(s))`. Con la escritura síncrona debe
  cuadrar en la primera consulta; con la cola, lo que tarde el consumidor.
- Cuando cuadran, repite la consulta 5 s después y las comprobaciones usan esa segunda foto: con la
  cola, un clic contado de más puede llegar después de cuadrar, y así también hace fallar la
  ejecución. Si la segunda consulta ya no cuadra, lo dice: `…, pero 5 s después ya NO: …`.

Con la app levantada con el límite de visitas a 0 (son 10 000 visitas desde una IP). El fichero de
configuración elige el modo de escritura de los clics:

| Modo                   | Fichero         | Qué fija                                                                                   |
| ---------------------- | --------------- | ------------------------------------------------------------------------------------------ |
| Síncrono (sin cola)    | `con-cache.env` | Caché a 300 s, límite a 0 y `CLICK_QUEUE_ENABLED=false` explícito: la redirección escribe. |
| Con la cola de eventos | `con-cola.env`  | La misma configuración con `CLICK_QUEUE_ENABLED=true`: la redirección publica el clic.     |

```
docker compose --env-file carga/con-cache.env up --build --detach --wait
docker compose --profile carga run --rm --no-deps k6 run --summary-export resultados/clics-sincrono-1.json clics.js
```

Con la cola, además, el stream debe quedar vacío al acabar (ningún clic pendiente):

```
docker compose --env-file carga/con-cola.env up --build --detach --wait
docker compose --profile carga run --rm --no-deps k6 run --summary-export resultados/clics-cola-1.json clics.js
docker compose exec redis redis-cli xlen click-events
```

Umbrales (la ejecución es válida solo si se cumplen todos; si no, k6 termina con código 99):

| Umbral                                    | Qué significa                                                                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks` `rate==1`                        | Todas las comprobaciones, las de las visitas y las del `teardown()`, se cumplen.                                                                               |
| `checks{fase:visitas}` `rate==1`          | Todas las visitas respondieron `302`.                                                                                                                          |
| `checks{fase:teardown}` `rate==1`         | Por enlace: `totalClicks` (el contador) y la suma de `byDevice` (las filas de `clicks`) iguales a sus visitas, y `byDevice` igual al reparto; y la suma total. |
| `http_req_failed{fase:visitas}` `rate==0` | Ninguna visita con un estado distinto de `302`.                                                                                                                |
| `visitas_302` `count==VISITAS`            | Se enviaron exactamente las visitas pedidas y todas fueron `302`. Junto con la suma total del `teardown()`: contados = 302 enviadas.                           |

En la salida, las cinco comprobaciones aparecen con su nombre; si alguna falla, k6 dice cuántos
enlaces no cuadran y el `teardown()` imprime el detalle de los cinco primeros (esperado frente a
recibido). En el JSON, `checks{fase:teardown}` tiene `passes` (301 en una ejecución válida: 3 por
enlace más la suma total) y `fails` (0).

Comprobar que el `teardown()` hace fallar la ejecución: `-e ESPERADAS_DE_MAS=1` suma una visita
esperada a cada enlace sin enviarla. La ejecución espera los 60 s, falla las 301 comprobaciones del
`teardown()` y termina con código 99. Ese resumen no es una medición: no lo guardes.

### Ejecuciones

| Fichero                                     | Fecha      | Commit                               | Escritura                  | Resultado                                                                                                                                                                                                                                                                                      |
| ------------------------------------------- | ---------- | ------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resultados/clics-sincrono-1.json`          | 2026-12-06 | `0675a03` (app; script en `fc602a9`) | Síncrona                   | Código 0, todos los umbrales cumplidos. 10 000 × 302, 10 301/10 301 comprobaciones. `Clics cuadrados en 115 ms (1 consulta(s)): 10000 contados de 10000 esperados.`                                                                                                                            |
| `resultados/clics-cola-1.json`              | 2026-12-06 | `bf41051`                            | Cola                       | Código 0, todos los umbrales cumplidos. 10 301/10 301 comprobaciones. `Clics cuadrados en 4726 ms (5 consulta(s)) y confirmados 5 s después: 10000 contados de 10000 esperados.` 0 avisos en la API.                                                                                           |
| `resultados/clics-cola-redis-parado-1.json` | 2026-12-06 | `bf41051`                            | Cola, Redis parado a mitad | `-e VISITAS=100000`. Código 0, todos los umbrales cumplidos. 100 301/100 301 comprobaciones. `Clics cuadrados en 30605 ms (28 consulta(s)) y confirmados 5 s después: 100000 contados de 100000 esperados.` 6 308 clics escritos directo por el fallo abierto, un solo aviso de fallo abierto. |

Entorno: Docker Desktop en Windows 11, `con-cache.env` (caché a 300 s, límite a 0), sin cola (aún
no existe). Filas al empezar: 100 enlaces y 10 000 clics; al acabar, 200 y 20 000 (+100 y +10 000,
lo enviado). Ritmo: `iterations.rate` del JSON, 1 447,6 iteraciones por segundo (k6 lo calcula
sobre toda la prueba, no solo sobre el tramo de las visitas). Esta ejecución es anterior
a la consulta de confirmación de 5 s.

Las dos ejecuciones con la cola (#33) corrieron contra la API levantada con `con-cola.env`, con la
cola vacía al empezar. Para parar Redis a mitad hacen falta más visitas que las 10 000 por defecto (con
la cola duran 1,4 s): con `-e VISITAS=100000` (16 s), `docker compose stop redis` cuando el stream ya
crece y `docker compose start redis` unos segundos después. Detalle en el
[informe de la v4](../docs/aprendizajes/prueba-de-carga-cola-de-clics.md#bot-http-visitas-enviadas-frente-a-clics-contados).

Comprobación del `teardown()` (sin JSON guardado), el mismo día y con el mismo commit: con
`-e ESPERADAS_DE_MAS=1` (10 000 visitas) y con `-e VISITAS=1000 -e ESPERADAS_DE_MAS=1`, las dos
terminaron con código 99: `checks` y `checks{fase:teardown}` cruzados (301 fallos de 301), mientras
`checks{fase:visitas}`, `http_req_failed{fase:visitas}` y `visitas_302` se cumplían. Es decir, las
comprobaciones del `teardown()` entran en el umbral de `checks`.

## Cómo leer el resumen

- p50, p95 y p99: `http_req_duration{scenario:medicion}` (`med`, `p(95)`, `p(99)`).
- Peticiones por segundo: `count` de `http_reqs{scenario:medicion}` dividido entre 30. No el
  `rate`, que divide por la duración total (con calentamiento y `setup()`).
- Porcentaje de errores: `http_req_failed{scenario:medicion}` (debe ser 0). En el JSON de
  `--summary-export`, `passes` cuenta las peticiones fallidas y `fails` las correctas: son los
  valores verdadero y falso de la métrica, no aciertos y errores.
- En `thresholds` del JSON, `false` significa que el umbral **no** se cruzó: es lo correcto.

Cada ejecución crea enlaces y cada redirección inserta un clic: la base de datos crece entre
ejecuciones. Anota las filas de `links` y `clicks` al empezar:

```
docker compose exec db psql -U cortito -d cortito -c "select (select count(*) from links) as links, (select count(*) from clicks) as clicks"
```

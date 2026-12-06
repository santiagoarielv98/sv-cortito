# Prueba de carga y percentiles: la redirección sin caché y con caché

> 2026-12-05 · v3 · #22 (línea base) y #24 (informe sin caché contra con caché) · método fijado en
> la spec ([`docs/specs/v3.md`](../specs/v3.md), «Protocolo de medición») · la caché medida es la
> del [ADR 0010](../adr/0010-cache-de-enlaces-en-redis-con-cache-aside.md), explicada en
> [cache-aside con Redis](cache-aside-con-redis.md) · #25 añade la ejecución que provoca el 429
> ([El límite de visitas](#el-límite-de-visitas-25)) · la v4 compara sin cola y con cola de clics en
> [su propio informe](prueba-de-carga-cola-de-clics.md)

## En pocas palabras

**Línea base (#22).** Con 50 usuarios virtuales (VU) pidiendo `GET /:code` sin pausa, la
redirección del código de la v2 aguanta **~1 600 peticiones por segundo con p95 de 36 ms** cuando
las visitas se reparten entre 1 000 enlaces, y **~470 por segundo con p95 de 142 ms** cuando todas
van al mismo enlace. 0 % de errores en las seis ejecuciones. El enlace caliente rinde unas 3,4
veces menos: la hipótesis es la contención en la fila del contador (ADR 0003), pero no se midieron
las esperas de bloqueo, así que **no está demostrado**. Es la línea base **antes de Redis**.

**Sin caché contra con caché (#24).** Mismo commit, misma máquina, tres rondas alternadas. La
caché funcionó donde se midió (98,0–98,8 % de aciertos en Redis, ningún aviso de fallo; de
`con-cache-caliente-1` no hay estadísticas de aciertos), pero **no se puede afirmar que mejore la
redirección**:

- En `reparto`, las medianas apenas se mueven (1 454 frente a 1 569 req/s; p95 42 frente a 44 ms)
  y el rango con caché contiene todos los valores sin caché: la diferencia no se distingue del
  ruido.
- En `caliente`, la mediana con caché es mejor (457 frente a 399 req/s; p95 142 frente a 168 ms),
  pero queda casi igual que la línea base de la v2 (468 req/s), y la configuración sin caché salió
  más lenta que esa línea base sin explicación. No se puede separar «la caché ayuda» de «la tanda
  sin caché tuvo peor entorno». Además, la configuración con caché siempre corrió después, y
  contar la comprobación `-2b` en vez de la repetición `-2r` bajaría la ventaja de +14,8 % a
  +6,0 % en req/s.

Detalle, ejecuciones descartadas y lectura en
[Informe: sin caché contra con caché](#informe-sin-caché-contra-con-caché-24).

**El límite de visitas (#25).** Con límite 100 por minuto, 150 visitas seguidas desde una IP dan
100 respuestas 302 y 50 respuestas 429 con `Retry-After` válido. Con el límite a 0, la prueba de
carga sigue dando 0 % de errores (una ejecución por configuración: no es una medición comparable ni
mide el coste del límite). Ver [El límite de visitas](#el-límite-de-visitas-25).

## Qué es una prueba de carga

Analogía: para saber cuánta gente atiende una caja de supermercado no basta con cronometrar a un
cliente; hay que poner cola y ver cuántos salen por minuto y cuánto espera cada uno. Una prueba de
carga hace eso con un servidor: lanza muchas peticiones a la vez durante un tiempo fijo y mide
**cuántas atiende** (rendimiento) y **cuánto tarda cada una** (latencia), y si alguna falla.

No es un test: no dice si el código es correcto, sino cómo se comporta bajo presión en **un
entorno concreto**. Por eso el entorno se anota entero y las cifras solo se comparan entre
ejecuciones de la misma máquina.

## Qué mide cada métrica

| Métrica                    | Qué es                                                                      | De dónde sale en k6                              |
| -------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------ |
| **p50** (mediana)          | La mitad de las peticiones tardó menos que esto. La experiencia «típica».   | `med` de `http_req_duration{scenario:medicion}`  |
| **p95**                    | El 95 % tardó menos; 1 de cada 20 tardó más.                                | `p(95)` de la misma submétrica                   |
| **p99**                    | El 99 % tardó menos; 1 de cada 100 tardó más. La cola.                      | `p(99)` de la misma submétrica                   |
| **Peticiones por segundo** | Cuántas redirecciones completó el servidor por segundo durante la medición. | `count` de `http_reqs{scenario:medicion}` / 30 s |
| **% de errores**           | Respuestas distintas de 302 (o fallos de red) sobre el total.               | `rate` de `http_req_failed{scenario:medicion}`   |

- `http_req_duration` es envío + espera + recepción de la petición; no incluye DNS, conexión ni
  TLS.
- Las peticiones por segundo se calculan a mano con `count / 30` y no con el `rate` del resumen,
  porque ese `rate` divide entre la duración total de la ejecución, que incluye el `setup()` y el
  calentamiento. En `reparto-1`, `http_reqs{scenario:medicion}` tiene `count` 48 230 y `rate`
  1 185,4/s: ese `rate` reparte las peticiones de 30 s entre los ~40 s de la ejecución entera. Lo
  correcto es 48 230 / 30 = 1 607,7/s.

### Por qué p95 y p99, y no la media

La media mezcla a todos en un solo número y esconde la cola. Si 99 peticiones tardan 10 ms y una
tarda 2 s, la media es ~30 ms: no describe a nadie. El p99 dice «1 de cada 100 espera 2 s», que es
lo que nota el usuario y lo que se pone en un objetivo de servicio («p95 < 50 ms»).

Además, en una página que hace varias peticiones, la probabilidad de que **alguna** caiga en la
cola crece rápido: con 20 peticiones, casi dos de cada tres páginas (1 − 0,95²⁰ ≈ 64 %) tocan al
menos una por encima del p95. Por eso se vigila la cola y no el centro.

Aquí se informan p50, p95 y p99; la media (`avg`) queda en los JSON pero no se usa para decidir.

## Modelo cerrado frente a abierto

- **Cerrado** (`constant-vus`): hay un número fijo de usuarios (50). Cada uno manda una petición,
  espera la respuesta y manda la siguiente. Si el servidor va lento, llegan menos peticiones: la
  carga se adapta al servidor.
- **Abierto** (`constant-arrival-rate`): llegan N peticiones por segundo pase lo que pase, como el
  tráfico real de internet. Si el servidor va lento, las peticiones se acumulan y la latencia se
  dispara: muestra el punto de saturación.

**Por qué aquí cerrado**: la pregunta de la v3 es comparar la misma app con y sin caché, no buscar
el punto de rotura. Con el modelo cerrado la presión es la misma en las dos configuraciones (50
peticiones en vuelo siempre) y las dos métricas se leen juntas: si la caché acorta la latencia, el
rendimiento sube solo. Con el abierto habría que elegir antes una tasa, y una tasa que satura sin
caché y no con caché daría latencias incomparables (una cola creciendo frente a un servidor
holgado).

Lo que se pierde: el modelo cerrado sufre _coordinated omission_. Cuando el servidor se atasca, los
VU dejan de enviar, así que la espera que habrían sufrido las peticiones que no se enviaron no
aparece en los percentiles. La latencia medida es optimista frente a un tráfico real que no espera.

### La ley de Little como comprobación

En un sistema estable, **concurrencia = rendimiento × latencia**. Con 50 VU en un modelo cerrado:
rendimiento ≈ 50 / latencia media. Con la media de `http_req_duration{scenario:medicion}` de la
primera ejecución de cada patrón (JSON de `resultados/`):

- reparto-1: 50 / 0,0310 s ≈ 1 613 req/s; medido 1 607,7.
- caliente-1: 50 / 0,1078 s ≈ 464 req/s; medido 463,8.

Cuadra: casi todo el tiempo de cada iteración es la petición (k6 no añade pausas). Sirve para
detectar mediciones rotas: si no cuadrara, k6 estaría saturado o algo se estaría contando mal.

## Calentamiento

Los primeros segundos no representan el régimen estable: el pool de `pg` abre sus conexiones, V8
optimiza el código caliente (JIT), Postgres carga páginas en su caché. Medirlos mezclaría el
arranque con el funcionamiento normal. Por eso el script tiene dos escenarios de k6 en serie:

- `calentamiento`: 50 VU durante 10 s; sus peticiones no entran en las cifras.
- `medicion`: 50 VU durante 30 s, empieza a los 10 s (`startTime: '10s'`).

Las cifras salen solo de las submétricas `{scenario:medicion}`.

## Cómo está montada

| Pieza                                                 | Qué hace                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Servicio `k6` en [`compose.yaml`](../../compose.yaml) | Imagen `grafana/k6:1.3.0` (versión fijada, nunca `latest`). Perfil `carga`, así que `docker compose up` no lo arranca. Sin `depends_on`. Monta `./carga` en `/carga` y ataca a `http://api:3000` por la red de compose.                                            |
| Clave de administración                               | Ancla YAML `&admin-api-key` en la API y `*admin-api-key` en k6: la misma clave, escrita una vez, llega al script como `__ENV.ADMIN_API_KEY`. No aparece en el script.                                                                                              |
| [`carga/redireccion.js`](../../carga/redireccion.js)  | `setup()` crea sus enlaces con `POST /api/links` en lotes de 50 (1 000 en `reparto`, 1 en `caliente`); no depende de datos previos. Cada iteración pide `GET /:code` con `redirects: 0` y comprueba el `302`.                                                      |
| Umbrales                                              | `http_req_failed{scenario:medicion}` `rate==0` y `checks` `rate==1` juzgan: una respuesta distinta de 302 hace fallar la ejecución (código 99). Los de duración y recuento (`max>=0`, `count>=0`) solo existen para que k6 muestre esas submétricas en el resumen. |
| [`carga/README.md`](../../carga/README.md)            | Comandos, cómo leer el resumen y el JSON, y la consulta para contar filas.                                                                                                                                                                                         |
| `carga/resultados/`                                   | Los JSON de `--summary-export` de cada ejecución. En `.prettierignore` (salida de k6, no se formatea).                                                                                                                                                             |

Detalles que importan al leer los números:

- **Sin seguir la redirección**: se mide este servidor, no `example.com`.
- **`http.expectedStatuses(302)`**: por defecto k6 da por buena cualquier respuesta 2xx o 3xx, así
  que un 301 o un 200 pasarían. Con esto, solo el 302 es un éxito.
- **Una sola etiqueta `name: 'GET /:code'`**: con 1 000 URL distintas k6 crearía una serie de
  métricas por enlace.
- **Qué hace la API en cada redirección** (`resolve-link.ts` y `postgres-link-repository.ts`): una
  `SELECT` por clave primaria (`findByCode`) y, antes de responder, una transacción con
  `UPDATE links SET clicks = clicks + 1` y el `INSERT` en `clicks` (ADR 0003 y 0008). El bloqueo de
  fila que toma el `UPDATE` dura hasta el `COMMIT`, es decir, también durante el `INSERT`.

## Protocolo

El de la spec, sin cambios:

- Misma máquina, sin otras cargas pesadas, app levantada con
  `docker compose up --build --detach --wait` con la imagen del commit medido.
- 3 ejecuciones por patrón, **alternadas**: reparto-1, caliente-1, reparto-2, caliente-2,
  reparto-3, caliente-3. Alternar reparte entre los dos patrones cualquier deriva (la base de datos
  que crece, la máquina que se calienta) en vez de cargarla toda a uno.
- Se informa la **mediana y el rango** de cada métrica. Con 3 ejecuciones, la mediana es la del
  medio: una ejecución rara no la mueve, y el rango enseña cuánto varía.
- Una ejecución con algún error o check fallido no es válida. Las seis fueron válidas: 0 % de
  errores y checks al 100 %.

## Entorno

| Qué                    | Valor                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Fecha                  | 2026-12-05                                                                                                            |
| Commit medido          | `f89ab89` (rama `v3`). El código de la app es el de la v2 (merge `5bfbf27`); el commit solo añade la prueba.          |
| CPU                    | AMD Ryzen 7 8700F, 8 núcleos / 16 hilos                                                                               |
| Memoria y CPU visibles | 16 CPU y ~15,4 GiB visibles para Docker                                                                               |
| Sistema                | Windows 11 Pro 10.0.26300; Docker Engine 29.7.2 (Docker Desktop) sobre WSL2 (kernel 6.6.87.2-microsoft-standard-WSL2) |
| Postgres               | `postgres:18-alpine` de `compose.yaml`, configuración por defecto (`max_connections` 100)                             |
| Pool de `pg`           | 10 conexiones (por defecto de `pg`), `connectionTimeoutMillis` 5000 (`infrastructure/database/pool.ts`)               |
| k6                     | `grafana/k6:1.3.0`, en la **misma máquina** que la API y Postgres                                                     |
| Filas al empezar       | `links` 1 015 · `clicks` 70 588                                                                                       |
| Filas al acabar las 6  | `links` 4 018 · `clicks` 316 135                                                                                      |

La base de datos crece entre ejecuciones: cada ejecución de `reparto` crea 1 000 enlaces, cada una
de `caliente` uno, y cada redirección inserta un clic.

## Comandos exactos

Desde la raíz del repo:

```sh
docker compose up --build --detach --wait
docker compose exec db psql -U cortito -d cortito -c "select (select count(*) from links) as links, (select count(*) from clicks) as clicks"
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=reparto --summary-export resultados/linea-base-reparto-1.json redireccion.js
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=caliente --summary-export resultados/linea-base-caliente-1.json redireccion.js
# … reparto-2, caliente-2, reparto-3, caliente-3, en ese orden
```

- `--no-deps`: compose no toca la app ya levantada.
- `--quiet`: quita la barra de progreso; el resumen final sale igual. El README de `carga/` lo
  omite, no cambia las cifras.
- Las rutas `resultados/…` y `redireccion.js` son relativas a `/carga`, el directorio de trabajo
  del contenedor.

## Resultados de la línea base

Mediana de 3 ejecuciones y, entre paréntesis, el rango (mínimo–máximo). Escenario `medicion`,
latencias en ms.

| Patrón       | p50                    | p95                    | p99                    | Peticiones/s              | Errores |
| ------------ | ---------------------- | ---------------------- | ---------------------- | ------------------------- | ------- |
| **reparto**  | 30,45 (30,24–32,65)    | 35,88 (35,60–40,32)    | 44,94 (41,03–45,15)    | 1 598,4 (1 501,8–1 607,7) | 0 %     |
| **caliente** | 103,39 (102,13–104,52) | 141,64 (138,93–141,77) | 165,70 (163,18–167,27) | 468,4 (463,8–474,8)       | 0 %     |

<details>
<summary>Cada ejecución</summary>

| Ejecución  | p50    | p95    | p99    | `count` | Peticiones/s (`count` / 30) |
| ---------- | ------ | ------ | ------ | ------- | --------------------------- |
| reparto-1  | 30,24  | 35,60  | 45,15  | 48 230  | 1 607,7                     |
| caliente-1 | 104,52 | 141,77 | 167,27 | 13 915  | 463,8                       |
| reparto-2  | 30,45  | 35,88  | 41,03  | 47 953  | 1 598,4                     |
| caliente-2 | 102,13 | 138,93 | 163,18 | 14 244  | 474,8                       |
| reparto-3  | 32,65  | 40,32  | 44,94  | 45 053  | 1 501,8                     |
| caliente-3 | 103,39 | 141,64 | 165,70 | 14 052  | 468,4                       |

Los JSON completos están en [`carga/resultados/`](../../carga/resultados/)
(`linea-base-<patrón>-<n>.json`).

</details>

### Cómo leer los JSON

- `vus_max` sale **100**, no 50: k6 reserva VU para el posible solape del `gracefulStop` del
  calentamiento con la medición. Los VU activos medidos (`vus`) nunca pasaron de 50.
- Las iteraciones que acaban durante el `gracefulStop` de `medicion` también cuentan en `count`
  (como mucho 50): menos del 0,1 % en reparto y del 0,4 % en caliente.
- En `http_req_failed`, `passes` cuenta las peticiones **fallidas** y `fails` las correctas (son
  los valores verdadero y falso de la métrica). En `thresholds`, `false` significa que el umbral no
  se cruzó: lo correcto.
- Los JSON de `reparto` incluyen `setup_data` con los 1 000 códigos creados.

## Lectura de los resultados

**Lo medido**: el enlace caliente atiende ~3,4 veces menos peticiones por segundo (468 frente a
1 598) con ~3,4 veces más latencia en la mediana (103 frente a 30 ms). Las dos cosas a la vez, y
en la misma proporción, es lo que predice la ley de Little con 50 VU fijos. Las tres ejecuciones
de cada patrón son estables (rango de p50 de 2,4 ms en reparto y 2,4 ms en caliente), así que la
diferencia no es ruido.

**La hipótesis** (no demostrada): la causa es la **contención en la fila del contador**. En
`caliente` todas las transacciones hacen `UPDATE` de la misma fila; Postgres solo deja a una a la
vez, y el bloqueo dura hasta el `COMMIT`, así que las escrituras de ese enlace van en fila india.
En `reparto` cada transacción toca una fila distinta y pueden ir en paralelo, hasta las 10
conexiones del pool. Es justo el coste
que el ADR 0003 aceptó («todos los clics de un enlace popular compiten por la misma fila»).

Una cuenta que encaja con la hipótesis, sin probarla: si las escrituras del enlace caliente
estuvieran totalmente serializadas, 468 por segundo significaría que cada transacción retiene la
fila ~2,1 ms (1 / 468). Es un orden de magnitud razonable para `UPDATE` + `INSERT` + `COMMIT` con
escritura a disco, pero no se midió.

**Lo que haría falta para demostrarlo**: mirar `pg_stat_activity` (filas con
`wait_event_type = 'Lock'`) o `pg_locks` durante una ejecución de `caliente`. No se hizo. El ADR
0003 dice que se revisa «si la prueba de carga de la v3 muestra esperas por bloqueo de fila»: esta
línea base es compatible con ellas, pero no las muestra.

**Qué esperar de la caché (#23)** (escrito antes de medir): Redis solo evitará la `SELECT` por
clave primaria de `findByCode`; el `UPDATE` y el `INSERT` seguirán yendo a Postgres en cada
visita. Expectativa (no medida): mejora pequeña en `reparto` y casi nula en `caliente`, donde el
cuello sería la fila, no la lectura. Si la caché no mejora el caliente, eso refuerza la hipótesis;
quitar la contención es cosa de la v4 (eventos).

**Lo que salió (#24)**: en `reparto`, una diferencia que no se distingue del ruido, compatible con
«mejora pequeña». En `caliente`, la mediana con caché es mejor, pero no se puede separar de una
tanda sin caché más lenta que la línea base; el experimento no refuerza ni descarta la hipótesis
de la fila. Ver el [informe](#informe-sin-caché-contra-con-caché-24).

## Limitaciones

- **k6 comparte máquina** con la API y Postgres: compiten por CPU. Las cifras absolutas no valen
  para otra máquina ni para producción (Render + Neon); solo sirven para comparar configuraciones
  en esta.
- **Docker Desktop sobre WSL2** añade una capa de virtualización y red que un servidor Linux no
  tendría.
- **Modelo cerrado**: no dice cuánto tráfico abierto aguanta antes de saturar, y la latencia sufre
  _coordinated omission_ (optimista).
- **La base de datos crece** entre ejecuciones (de 70 588 a 316 135 clics). La alternancia reparte
  el efecto entre patrones, pero no lo elimina. `reparto-3` fue la más lenta de su patrón
  (1 501,8 req/s); que sea por el tamaño de la BD es una posibilidad, no comprobada.
- **3 ejecuciones** dan una mediana y un rango, no un intervalo de confianza.
- **No se midió dónde se va el tiempo**: ni esperas de bloqueo, ni espera por una conexión del
  pool (10 conexiones para 50 VU, así que parte de las peticiones esperan turno en Node), ni CPU
  de cada contenedor. La lectura de arriba es una hipótesis por eso.
- **Configuración por defecto** de Postgres y del pool: no se ajustó nada, a propósito, para medir
  lo que hay.

## Informe: sin caché contra con caché (#24)

### Qué se compara

El mismo commit con dos configuraciones, elegidas con `--env-file` sin tocar `compose.yaml`
([`carga/README.md`](../../carga/README.md)):

- **Sin caché** ([`carga/sin-cache.env`](../../carga/sin-cache.env), `LINK_CACHE_TTL_SECONDS=0`):
  con TTL 0, [`main.ts`](../../apps/api/src/main.ts) no crea el cliente de Redis y la aplicación
  usa directamente el repositorio de Postgres. La redirección hace lo mismo que en la v2: `SELECT`
  por clave primaria y la transacción `UPDATE` + `INSERT`. El contenedor de Redis sigue levantado
  (está en `compose.yaml`), pero la API no se conecta.
- **Con caché** ([`carga/con-cache.env`](../../carga/con-cache.env), `LINK_CACHE_TTL_SECONDS=300`):
  `findByCode` pasa por el decorador cache-aside del ADR 0010; el clic se sigue escribiendo en
  Postgres en cada visita.

Protocolo de la spec: 3 rondas alternadas (sin caché, con caché, sin caché…), y en cada bloque
`reparto` y luego `caliente`. Mismo script, 50 VU, calentamiento de 10 s y medición de 30 s. Cada
cambio de configuración recrea solo el contenedor de la API; Postgres y Redis siguen corriendo. Con
este orden (A, B, A, B…), la configuración con caché va siempre detrás de la sin caché: ver
[Limitaciones añadidas](#limitaciones-añadidas).

### Entorno

| Qué                    | Valor                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Fecha                  | 2026-12-05                                                                                                            |
| Commit medido          | `868df49` (rama `v3`)                                                                                                 |
| Imagen de la API       | La misma en todos los bloques (config `sha256:184d7c08…`): cada `up --build` reconstruyó desde la caché de build      |
| CPU                    | AMD Ryzen 7 8700F, 8 núcleos / 16 hilos                                                                               |
| Memoria y CPU visibles | 16 CPU y 16 580 280 320 bytes (~15,4 GiB) visibles para Docker                                                        |
| Sistema                | Windows 11 Pro 10.0.26300; Docker Engine 29.7.2 (Docker Desktop) sobre WSL2 (kernel 6.6.87.2-microsoft-standard-WSL2) |
| Imágenes               | `postgres:18-alpine`; `redis:8-alpine` (Redis 8.12.1); `grafana/k6:1.3.0`                                             |
| Pool de `pg`           | 10 conexiones (por defecto), `connectionTimeoutMillis` 5000                                                           |
| k6                     | En la **misma máquina** que la API, Postgres y Redis                                                                  |

El código de la app es el de `ac21840`, el último commit de #23: `868df49` solo añade los dos
`.env` de `carga/` y su README. El entorno es el mismo que el de la línea base de #22.

### Comandos exactos

Desde la raíz del repo, un comando cada vez:

```sh
docker compose --env-file carga/sin-cache.env up --build --detach --wait
docker compose exec api printenv LINK_CACHE_TTL_SECONDS          # 0
docker compose exec redis redis-cli flushall                     # Redis vacío antes de cada bloque sin caché
docker compose exec db psql -U cortito -d cortito -c "select (select count(*) from links) as links, (select count(*) from clicks) as clicks"
docker compose exec redis redis-cli dbsize                       # antes y después de cada ejecución
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=reparto --summary-export resultados/sin-cache-reparto-1.json redireccion.js
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=caliente --summary-export resultados/sin-cache-caliente-1.json redireccion.js
docker compose --env-file carga/con-cache.env up --build --detach --wait
docker compose exec api printenv LINK_CACHE_TTL_SECONDS          # 300
docker compose exec redis redis-cli config resetstat            # pone a 0 keyspace_hits/misses antes de cada bloque con caché
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=reparto --summary-export resultados/con-cache-reparto-1.json redireccion.js
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=caliente --summary-export resultados/con-cache-caliente-1.json redireccion.js
docker compose exec redis redis-cli info stats                   # keyspace_hits / keyspace_misses
docker compose logs api --no-log-prefix                          # buscar level 40/50 ("link cache failing")
```

Las rondas 2 y 3 repiten lo mismo cambiando el número del fichero. Dos desviaciones de esta
secuencia:

- **Ronda 1 con caché**: `info stats` se leyó justo después de `con-cache-reparto-1` y antes de
  `con-cache-caliente-1`, y después de `caliente-1` no se volvió a leer. En las rondas 2 y 3 se
  leyó después de `caliente`, como arriba.
- **Antes de `sin-cache-*-2r`** no se hizo `flushall`: Redis ya estaba a 0 y se comprobó con
  `dbsize` justo antes.

### Filas, Redis y logs

| Qué                                     | Valor                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Filas al empezar                        | `links` 3 · `clicks` 0                                                                                                    |
| Filas al acabar (con las descartadas)   | `links` 7 011 · `clicks` 514 241                                                                                          |
| Tamaño de la BD                         | 25 MB, medido durante la investigación de la perturbación, después de `sin-cache-caliente-2`; el tamaño final no se midió |
| Logs de la API en los bloques con caché | 0 líneas de nivel `warn` o `error` (40/50); ningún `link cache failing`, así que ningún `GET` ni `SET` venció los 200 ms  |

Los 514 241 clics coinciden exactamente con la suma de `checks.passes` de las 15 ejecuciones de
`resultados/` (calentamiento y medición, también las descartadas y la comprobación `-2b`): no se
perdió ningún clic.

La base de datos no empezó como la dejó la línea base (1 015 / 70 588 filas). No se comprobó por
qué se vació; lo más probable (hipótesis) es que los tests de integración de #23, que truncan las
tablas, se lanzaran entre las dos tandas.

Claves de Redis (`dbsize`) por ejecución:

| Ejecución                                   | Antes      | Después    |
| ------------------------------------------- | ---------- | ---------- |
| Sin caché, rondas 1, 2r y 3 (las 6 válidas) | 0          | 0          |
| `sin-cache-reparto-2` (descartada)          | 0          | 0          |
| `sin-cache-caliente-2` (descartada)         | 0          | no se leyó |
| `descartada-sin-cache-caliente-2b`          | no se leyó | 0          |
| Con caché, `reparto` (las tres rondas)      | 0          | 1 000      |
| Con caché, `caliente` (las tres rondas)     | 1 000      | 1 001      |

El 0 después de `-2b` es la misma lectura que se hizo justo antes de `-2r`. Ninguna ejecución se
descartó por `dbsize`.

Aciertos de Redis (`info stats`; contadores a 0 con `config resetstat` antes de cada bloque con
caché; cada lectura incluye `setup()`, calentamiento y medición):

| Ronda | Qué cubre                          | `keyspace_hits` | `keyspace_misses` | Tasa de acierto |
| ----- | ---------------------------------- | --------------- | ----------------- | --------------- |
| 1     | solo `con-cache-reparto-1`         | 52 232          | 1 039             | 98,0 %          |
| 2     | el bloque (`reparto` + `caliente`) | 77 037          | 1 032             | 98,7 %          |
| 3     | el bloque (`reparto` + `caliente`) | 87 047          | 1 032             | 98,8 %          |

Aciertos más fallos coinciden con las peticiones de cada lectura (suma de `checks.passes` de los
JSON): 53 271 en `con-cache-reparto-1`; 78 069 y 88 079 en los bloques 2 y 3.

Los fallos esperados son los primeros accesos: 1 000 en `con-cache-reparto-1` (ronda 1) y 1 001
por bloque en las rondas 2 y 3. Sobran 39 en la ronda 1 y 31 en las otras dos. La explicación
probable, no comprobada: visitas simultáneas al mismo código que llegan antes de que se guarde en
Redis (el `SET` no se espera). De `con-cache-caliente-1` no hay estadísticas de aciertos; solo se
sabe que `dbsize` pasó de 1 000 a 1 001, es decir, que su enlace se guardó. **Donde se midió, la
caché funcionó**: si no mejora algo, no es porque fallara.

### Resultados

Mediana de 3 ejecuciones y, entre paréntesis, el rango (mínimo–máximo). Escenario `medicion`,
latencias en ms truncadas a dos decimales (como en la línea base), peticiones por segundo =
`count` / 30. La línea base de la v2 (#22, otra tanda,
mismo entorno) va como control.

| Escenario    | Configuración       | p50                    | p95                    | p99                    | Peticiones/s              | Errores |
| ------------ | ------------------- | ---------------------- | ---------------------- | ---------------------- | ------------------------- | ------- |
| **reparto**  | sin caché           | 33,27 (32,58–33,96)    | 42,46 (41,13–54,70)    | 52,80 (47,87–71,85)    | 1 453,9 (1 346,2–1 469,1) | 0 %     |
| **reparto**  | con caché           | 30,15 (26,89–35,65)    | 43,61 (32,78–70,50)    | 49,40 (40,42–94,36)    | 1 569,3 (1 238,4–1 804,0) | 0 %     |
| **reparto**  | línea base v2 (#22) | 30,45 (30,24–32,65)    | 35,88 (35,60–40,32)    | 44,94 (41,03–45,15)    | 1 598,4 (1 501,8–1 607,7) | 0 %     |
| **caliente** | sin caché           | 121,32 (107,22–122,63) | 167,61 (144,39–174,40) | 196,61 (169,02–212,45) | 398,6 (396,2–451,3)       | 0 %     |
| **caliente** | con caché           | 105,72 (104,87–112,64) | 142,04 (141,00–152,87) | 167,08 (166,28–178,70) | 457,4 (429,4–463,1)       | 0 %     |
| **caliente** | línea base v2 (#22) | 103,39 (102,13–104,52) | 141,64 (138,93–141,77) | 165,70 (163,18–167,27) | 468,4 (463,8–474,8)       | 0 %     |

Las 12 ejecuciones válidas tuvieron 0 % de errores con 50 VU: no hizo falta bajar los VU.

<details>
<summary>Cada ejecución, en el orden en que se lanzaron</summary>

| #   | Ejecución                        | p50      | p95      | p99      | `count` | Peticiones/s | Estado                  |
| --- | -------------------------------- | -------- | -------- | -------- | ------- | ------------ | ----------------------- |
| 1   | sin-cache-reparto-1              | 33,96    | 54,70    | 71,85    | 40 386  | 1 346,2      | válida                  |
| 2   | sin-cache-caliente-1             | 121,32   | 174,40   | 212,45   | 11 885  | 396,2        | válida                  |
| 3   | con-cache-reparto-1              | 35,65    | 70,50    | 94,36    | 37 153  | 1 238,4      | válida                  |
| 4   | con-cache-caliente-1             | 105,72   | 142,04   | 167,08   | 13 721  | 457,4        | válida                  |
| 5   | sin-cache-reparto-2              | 46,44    | 157,21   | 200,68   | 22 966  | 765,5        | **descartada**          |
| 6   | sin-cache-caliente-2             | 1 138,17 | 2 004,11 | 2 272,75 | 1 365   | 45,5         | **descartada**          |
| 7   | descartada-sin-cache-caliente-2b | 111,83   | 154,46   | 183,54   | 12 947  | 431,6        | comprobación, no cuenta |
| 8   | sin-cache-reparto-2r             | 32,58    | 41,13    | 52,80    | 44 072  | 1 469,1      | válida                  |
| 9   | sin-cache-caliente-2r            | 122,63   | 167,61   | 196,61   | 11 959  | 398,6        | válida                  |
| 10  | con-cache-reparto-2              | 30,15    | 43,61    | 49,40    | 47 079  | 1 569,3      | válida                  |
| 11  | con-cache-caliente-2             | 112,64   | 152,87   | 178,70   | 12 883  | 429,4        | válida                  |
| 12  | sin-cache-reparto-3              | 33,27    | 42,46    | 47,87    | 43 616  | 1 453,9      | válida                  |
| 13  | sin-cache-caliente-3             | 107,22   | 144,39   | 169,02   | 13 538  | 451,3        | válida                  |
| 14  | con-cache-reparto-3              | 26,89    | 32,78    | 40,42    | 54 120  | 1 804,0      | válida                  |
| 15  | con-cache-caliente-3             | 104,87   | 141,00   | 166,28   | 13 894  | 463,1        | válida                  |

Todas con 0 % de errores, también las descartadas. Los JSON están en
[`carga/resultados/`](../../carga/resultados/) con el nombre de la columna «Ejecución».

Comprobación con la ley de Little (50 / latencia media del JSON): `sin-cache-reparto-3`,
50 / 0,03429 s ≈ 1 458 req/s, medido 1 453,9; `con-cache-reparto-2`, 50 / 0,03174 s ≈ 1 575,
medido 1 569,3; `con-cache-caliente-3`, 50 / 0,10797 s ≈ 463, medido 463,1. Cuadra: k6 no se
saturó.

</details>

### Ejecuciones descartadas

**Qué pasó.** Después de la ronda 1, la ronda 2 sin caché salió muy por debajo de todo lo demás:
`reparto` a 765,5 req/s con p95 de 157 ms (las otras sin caché: 1 346–1 469 req/s, p95 41–55 ms)
y `caliente` a 45,5 req/s con p50 de 1,1 s y un máximo de 3,12 s (las otras: 396–451 req/s). Las
dos con 0 % de errores.

**Qué se comprobó justo después**, sin tocar nada:

- Postgres sin esperas: en `pg_stat_activity` nada en `Lock`, solo los procesos de fondo y una
  sesión activa. Base de datos de 25 MB.
- Carga media de la VM de WSL2 ya en reposo: 1,95 / 1,59 / 0,85.
- Una ejecución de `caliente` inmediata, con la misma configuración
  (`descartada-sin-cache-caliente-2b.json`): 431,6 req/s y p95 de 154 ms, dentro de lo normal.

**Otros indicios de que fue el entorno**, sacados de los JSON (el ritmo del calentamiento es
aproximado: `checks.passes` − `count` de la medición, entre 10 s):

- Las dos ejecuciones empeoraron a mitad: `sin-cache-reparto-2` iba a unas 1 285 req/s en el
  calentamiento (35 815 − 22 966) y bajó a 765,5 en la medición; `sin-cache-caliente-2`, de unas
  295 (4 315 − 1 365) a 45,5.
- En `sin-cache-caliente-2` la ley de Little cuadra: 50 / 1,1046 s ≈ 45,3 req/s, medido 45,5. Las
  peticiones tardaban de verdad: k6 no estaba saturado ni contaba mal.

**Conclusión**: una perturbación pasajera del entorno, de algo de fuera de los contenedores. No se
pudo identificar: los comandos para ver la carga de Windows y de cada contenedor (`docker stats`,
`wmic`) no estaban permitidos en la sesión de medición. Se repitió la ronda completa, en su orden
(`reparto` y luego `caliente`) y en el mismo hueco de la alternancia, como `sin-cache-*-2r`. La
comprobación `-2b` no cuenta porque no forma parte de una ronda completa.

**Criterio, decidido después de ver los datos**: se descarta una ejecución si una repetición
inmediata, sin cambiar nada, da cifras normales; es decir, si la causa es el entorno y no la
configuración. No estaba escrito antes de medir, y descartar a posteriori puede sesgar un
resultado. Por eso:

- **Los ficheros siguen en el repo.** Las ejecuciones perturbadas conservan el nombre `-2`
  (`sin-cache-reparto-2.json`, `sin-cache-caliente-2.json`) porque en la sesión de medición no se
  podían renombrar ni borrar ficheros. **`-2` está descartada; `-2r` es la válida.**
- **Frente a las `-2`, el descarte perjudica a la caché**: si se usaran las `-2` en lugar de las
  `-2r`, la mediana sin caché bajaría a 1 346,2 req/s en `reparto` (de 1 453,9) y a 396,2 en
  `caliente` (de 398,6), y la caché parecería mejor de lo que dice la tabla.
- **Frente a `-2b`, elegir `-2r` favorece a la caché**: en `caliente`, si se usara `-2b`
  (431,6 req/s; p95 154,46 ms) en lugar de `-2r` (398,6; 167,61), la mediana sin caché sería
  431,6 req/s y p95 154,46 ms. La ventaja de la caché bajaría de +14,8 % a +6,0 % en req/s
  (457,4 / 431,6) y de −15,3 % a −8,0 % en p95 (142,04 / 154,46).
- **Usar `-2r` y no `-2b` también se decidió después de ver los datos.** Las dos son ejecuciones
  sin caché normales en el mismo hueco; el criterio de «ronda completa» es razonable, pero no
  estaba fijado antes.

### Por qué la configuración sin caché rinde menos que la línea base de la v2

**Lo medido**: sin caché, la redirección hace lo mismo que en la v2 y aun así rinde menos que la
línea base en los dos escenarios: `reparto` 1 453,9 frente a 1 598,4 req/s (−9 %) y p95 42,46
frente a 35,88 ms; `caliente` 398,6 frente a 468,4 req/s (−15 %) y p95 167,61 frente a 141,64 ms.
Ninguna ejecución sin caché válida llega al mínimo de la línea base (1 469,1 frente a 1 501,8 en
`reparto`; 451,3 frente a 463,8 en `caliente`).

Entre la línea base (`f89ab89`) y el commit medido (`868df49`), lo que cambia en `apps/` y
`compose.yaml` es la caché, su configuración, el servicio `redis` en compose y el comentario del
puerto (`git diff --stat f89ab89 868df49`). Con TTL 0, `main.ts` no crea el cliente de Redis, así
que el camino de la redirección es el de la v2.

**No está explicado.** Diferencias conocidas, todas hipótesis sin medir:

- **Otro momento de la máquina**: en esta tanda hubo una perturbación demostrada (ronda 2); pudo
  haber otras más pequeñas que no destacaron.
- **El contenedor de Redis levantado**, aunque la API no lo use en la configuración sin caché. En
  la línea base no existía.
- **La API se recreó entre bloques** (en #22 se levantó una vez): cada bloque empieza con un
  proceso de Node nuevo. El calentamiento de 10 s debería cubrirlo, pero no se comprobó.
- **La base de datos partió casi vacía** (3 enlaces, 0 clics, frente a 1 015 / 70 588). En
  principio favorecería, no perjudicaría.

Consecuencia: la comparación que vale es **sin caché contra con caché dentro de esta tanda**
(alternadas, aunque con caché siempre en el hueco posterior). La línea base dice que esta tanda corrió en un entorno más lento
que el de #22, no cuánto aporta la caché.

### Interpretación

**Lo medido:**

- **`reparto`**: con caché, la mediana mejora un 7,9 % en req/s (1 569,3 frente a 1 453,9) y un
  9,4 % en p50 (30,15 frente a 33,27 ms), pero el p95 es un 2,7 % peor (43,61 frente a 42,46). El
  rango con caché (1 238,4–1 804,0 req/s) contiene los tres valores sin caché, y lo mismo pasa con
  p50, p95 y p99. Además, las ejecuciones con caché mejoran una tras otra (1 238 → 1 569 → 1 804
  req/s) y las sin caché también suben de la 1 a la 2r. Como la configuración con caché va
  siempre detrás, una deriva que mejore con el tiempo la favorece en cada ronda. **Con 3
  ejecuciones no se puede afirmar una mejora en `reparto`**: la diferencia queda dentro del ruido.
- **`caliente`**: con caché, la mediana mejora un 14,8 % en req/s (457,4 frente a 398,6) y un
  15,3 % en p95 (142,04 frente a 167,61 ms). Los rangos se solapan menos (req/s: 429,4–463,1 con
  caché frente a 396,2–451,3 sin ella), pero se solapan: `sin-cache-caliente-3` (451,3) supera a
  `con-cache-caliente-2` (429,4). Y la configuración con caché queda casi igual que la línea base
  de la v2 (457,4 frente a 468,4 req/s, −2,3 %), mientras que la sin caché queda un 15 % por debajo.
  Con `-2b` en lugar de `-2r`, la ventaja bajaría a +6,0 % en req/s y −8,0 % en p95 (ver
  [Ejecuciones descartadas](#ejecuciones-descartadas)). **No se puede distinguir «la caché ayuda
  en caliente» de «la tanda sin caché tuvo peor entorno».** No está demostrado ni lo uno ni lo
  otro.
- **Por parejas** (cada ronda, sin caché contra con caché): en `caliente` gana la caché en las 3
  parejas (396,2/457,4; 398,6/429,4; 451,3/463,1 req/s) y en `reparto` en 2 de 3 (en la ronda 1
  gana sin caché, 1 346,2 frente a 1 238,4). Una prueba de signos con 3 de 3 da p = 0,5³ = 0,125
  (una cola): no es significativa. Y en cada pareja la caché ocupa el hueco posterior, así que una
  deriva favorable también explicaría ese resultado.
- **El enlace caliente sigue rindiendo unas 3,4–3,6 veces menos que el reparto** en las dos
  configuraciones (mediana de req/s: 3,6 sin caché, 3,4 con caché, 3,4 en la línea base).

**La hipótesis de partida** (spec y ticket): con 50 VU y 10 conexiones en el pool, lo que más pesa
es la espera por una conexión, más la transacción `UPDATE` + `INSERT` del clic; la caché solo
ahorra una `SELECT` por clave primaria, así que la mejora sería pequeña en `reparto` y nula en
`caliente`.

- En `reparto`, los datos son compatibles con «pequeña»: no se ve una diferencia mayor que el
  ruido.
- En `caliente`, los datos no confirman «nula» (la mediana con caché es mejor) ni la desmienten
  (no se puede separar del entorno). Una explicación posible, **no medida**: la `SELECT` y la
  transacción del clic piden cada una su conexión al pool (`resolve-link.ts` llama a `findByCode`
  y luego a `recordClick`); sin la `SELECT`, cada visita pide un turno menos.
- **No se midió dónde se va el tiempo**: ni la espera por una conexión del pool, ni las esperas
  de bloqueo (`pg_stat_activity` durante la carga), ni la CPU de cada contenedor. Que el cuello
  sea el pool o la fila del contador sigue siendo hipótesis.
- La API escribe una línea de log por petición (~10 MB por bloque), igual en las dos
  configuraciones. Es un coste que tampoco se midió.

### Siguientes pasos (propuesta, sin código)

- **Más ejecuciones o una máquina dedicada**: 5–10 rondas alternadas, o un entorno sin otras
  cargas, para separar la señal del ruido. Con 3 rondas en un escritorio compartido, una
  diferencia del 8–15 % no se distingue.
- **Un orden equilibrado** (A, B, B, A) o al azar, para que ninguna configuración ocupe siempre el
  hueco posterior.
- **El criterio de descarte, fijado antes de medir**: qué cuenta como perturbación y con qué
  ejecución se sustituye.
- **Muestrear `pg_stat_activity` durante `caliente`** (filas con `wait_event_type = 'Lock'`) para
  confirmar o descartar la contención en la fila (ADR 0003).
- **Medir la espera del pool** (por ejemplo, `waitingCount` del pool de `pg` durante la carga) para
  confirmar o descartar la hipótesis del pool. No es solo medir: hay que instrumentar el código de
  la API para exponer ese dato, así que va en un ticket propio o en la v4.
- **CPU por contenedor con `docker stats`** durante cada ejecución. Es un paso manual de
  Santiago: en el bucle de agentes ese comando está denegado.
- **v4, clics por eventos**: sacar la escritura de la ruta de la redirección, que es lo que según
  la hipótesis domina.
- **El log por petición** como coste a medir, con y sin él.

### Limitaciones añadidas

Además de las de la línea base:

- **Descarte a posteriori**: el criterio, y la elección de `-2r` frente a `-2b`, se fijaron
  después de ver la ronda perturbada (ver arriba).
- **La línea base es de otra tanda**: sirve como control del entorno, no para medir la caché.
- **Deriva a favor de la caché**: con el orden A, B, A, B, la configuración con caché va siempre
  detrás. Una deriva que mejore con el tiempo la favorece sistemáticamente, y los datos la
  muestran: con caché, `reparto` sube 1 238 → 1 569 → 1 804 req/s, sin que se sepa por qué
  (calentamiento de la máquina, base de datos, otra cosa). La alternancia no reparte esa deriva;
  es otro motivo para no afirmar una mejora.

## El límite de visitas (#25)

El rate limiting de la redirección
([ADR 0011](../adr/0011-rate-limiting-de-la-redireccion-con-ventana-fija-en-redis.md),
[nota](rate-limiting-con-ventana-fija.md)) añade dos cosas a esta carpeta: una ejecución que
**provoca** el 429 y la comprobación de que, con el límite a 0, la prueba de carga sigue siendo
válida. Son demostraciones de que funciona, no mediciones de rendimiento.

### Qué se ejecutó

| Fichero de resultados                  | Configuración                                                         | Script           |
| -------------------------------------- | --------------------------------------------------------------------- | ---------------- |
| `limite-1.json`                        | [`carga/limite.env`](../../carga/limite.env): límite 100, TTL 300     | `limite.js`      |
| `limite-cero-sin-cache-reparto-1.json` | [`carga/sin-cache.env`](../../carga/sin-cache.env): límite 0, TTL 0   | `redireccion.js` |
| `limite-cero-con-cache-reparto-1.json` | [`carga/con-cache.env`](../../carga/con-cache.env): límite 0, TTL 300 | `redireccion.js` |

Las tres, contra `docker compose` levantado con su fichero (`--env-file`). El código de la API de
`limite-1` es el de `987d336`, el último commit de #25 que toca `apps/` (los posteriores solo
añaden `carga/` y docs); de las dos de límite 0 no se anotó el commit ni el entorno. Los JSON están en [`carga/resultados/`](../../carga/resultados/). Comandos y cómo
leer el resultado, en [`carga/README.md`](../../carga/README.md), «Provocar el límite de visitas».

### El 429 de punta a punta

[`carga/limite.js`](../../carga/limite.js) crea un enlace en `setup()` y hace 150 visitas seguidas
con 1 VU, desde una sola IP y sin seguir la redirección. Cuenta cada estado en sus propias métricas
y solo da por buena la ejecución si se cumplen todos los umbrales: ninguna respuesta distinta de
302 o 429, al menos un 429, como mucho 100 respuestas 302 (más significaría que cruzó un cambio de
ventana) y todos los 429 con `Retry-After` entero entre 1 y 60.

Resultado de `limite-1.json`, con todos los umbrales en verde:

| Qué                                 | Valor   | Campo del JSON                                                   |
| ----------------------------------- | ------- | ---------------------------------------------------------------- |
| Respuestas 302                      | 100     | `visitas_302.count`                                              |
| Respuestas 429                      | 50      | `visitas_429.count`                                              |
| 429 con `Retry-After` válido (1–60) | 50      | `visitas_429_con_retry_after.count`, `retry_after_valido.passes` |
| Otro estado                         | 0       | `visitas_otro_estado.count`                                      |
| Peticiones fallidas                 | 0 / 151 | `http_req_failed` (`passes` / `passes + fails`)                  |
| Duración de la prueba (con setup)   | ~0,44 s | 150 / `iterations.rate` (342,9/s)                                |

- Las 151 peticiones son las 150 visitas más el `POST` del `setup()`.
- Exactamente el límite (100) pasa y el resto (50) se rechaza: la ejecución cayó entera dentro de
  una ventana de 60 s, como se pretendía.
- Después, en Redis había **una sola clave** `ratelimit:<ip>:<inicio de ventana>`, y los logs de la
  API solo tenían método, ruta, estado y milisegundos de cada petición, **sin la IP**
  (comprobación del orquestador, no está en el JSON).

### El límite a 0 no rompe la prueba de carga

Los dos ficheros de configuración de la comparación ponen `RATE_LIMIT_PER_MINUTE=0`; sin ellos,
compose activaría el límite de 600 por minuto y k6, que hace miles de visitas desde una IP,
recibiría 429. Una ejecución de `reparto` con cada uno:

| Ejecución                       | p50   | p95   | p99   | `count` | Peticiones/s (`count` / 30) | Errores | Claves `ratelimit:*` después |
| ------------------------------- | ----- | ----- | ----- | ------- | --------------------------- | ------- | ---------------------------- |
| limite-cero-sin-cache-reparto-1 | 30,67 | 39,76 | 48,66 | 47 108  | 1 570,3                     | 0 %     | no se leyó                   |
| limite-cero-con-cache-reparto-1 | 25,76 | 30,13 | 33,89 | 56 978  | 1 899,3                     | 0 %     | 0                            |

Escenario `medicion`, latencias en ms truncadas a dos decimales, como en el resto de la nota. Las
dos son válidas: umbrales en verde, checks al 100 % y `http_req_failed` a 0. Las claves
`ratelimit:*` no salen del JSON: las contó el orquestador con `redis-cli --scan` al terminar.

**Cómo leerlas**: es **una sola ejecución por configuración**. Comprueban que con el límite a 0 la
prueba sigue dando 0 % de errores y que, con caché, no se crea ninguna clave del límite. **No** son
una medición comparable con la tanda de #24 (otra tanda, una ejecución, sin alternar), así que no
dicen si la caché mejora ni si el código de #25 es más rápido o más lento. Y **no miden el coste
del límite**: con el límite a 0 la redirección no llama a Redis para contar. Ese coste (una ida y
vuelta más a Redis por visita) solo se vería con el límite activo y tan alto que k6 no lo alcance,
y no se midió.

## Preguntas de entrevista (con respuesta)

1. **«¿Por qué informas p95 y p99 y no la latencia media?»** — Porque la media esconde la cola:
   unas pocas peticiones muy lentas casi no la mueven, y son las que nota el usuario. El p95 dice
   «1 de cada 20 tarda más que esto», que es lo que se pone en un objetivo de servicio. Además,
   una página con muchas peticiones toca la cola casi seguro.
2. **«¿Qué diferencia hay entre modelo cerrado y abierto, y cuál usaste?»** — En el cerrado hay
   un número fijo de usuarios que esperan cada respuesta antes de pedir otra: si el servidor va
   lento, llegan menos peticiones. En el abierto llegan N por segundo pase lo que pase, como el
   tráfico real, y sirve para encontrar la saturación. Usé cerrado (50 VU) porque quería comparar
   con y sin caché bajo la misma presión, no buscar el punto de rotura. El precio es la
   _coordinated omission_: la latencia sale optimista.
3. **«¿Cómo sabes que tus números tienen sentido?»** — Con la ley de Little: en un sistema cerrado,
   rendimiento ≈ usuarios / latencia media. 50 / 0,031 s ≈ 1 600 req/s, y medí 1 608. Si no
   cuadrara, el generador estaría saturado o estaría contando mal. También alterno las
   configuraciones y repito tres veces para ver la dispersión.
4. **«El enlace caliente va 3,4 veces más lento. ¿Por qué?»** — Mi hipótesis es la contención en
   la fila del contador: cada visita hace `UPDATE … SET clicks = clicks + 1` en la misma fila y
   Postgres serializa esas escrituras hasta el `COMMIT`. Encaja con los números, pero no lo he
   demostrado: para eso miraría `pg_stat_activity` buscando esperas de tipo `Lock` durante la
   prueba. No lo afirmaría sin esa medida.
5. **«¿Por qué un calentamiento y por qué no usas el `rate` que da k6?»** — El arranque (conexiones
   del pool, JIT, caché de Postgres) no representa el régimen estable, así que los primeros 10 s
   van a un escenario aparte que no cuenta. Y el `rate` de k6 divide entre la duración total, con
   el `setup()` y el calentamiento; por eso calculo `count` de la submétrica `medicion` entre sus
   30 s.
6. **«¿La caché mejoró la redirección?»** — No lo puedo afirmar. Funcionó donde lo medí (98,0–98,8 %
   de aciertos), pero en el reparto la mediana con caché, un 8 % mejor en req/s, es solo una de
   tres ejecuciones muy dispersas: el rango con caché contiene los tres valores sin caché. En el
   enlace caliente la mediana con caché es un 15 % mejor, pero la configuración sin caché de esa
   tanda rindió un 15 % menos que la línea base de la v2 sin explicación, y la con caché quedó
   casi igual que esa línea base. Además, la caché siempre corrió después, y con otra ejecución
   sin caché igual de válida la ventaja bajaba al 6 %. No puedo separar el efecto de la caché del
   entorno. Lo esperable, porque la caché solo quita una `SELECT` por clave primaria y el clic se
   sigue escribiendo en Postgres en cada visita.
7. **«¿Cómo trataste una ejecución rara?»** — En una ronda, el reparto salió a la mitad de
   rendimiento y el caliente a poco más de la décima parte. Antes de tocar nada comprobé Postgres
   (sin esperas de bloqueo) y la carga de la máquina, y repetí la misma ejecución sin cambiar
   nada: salió normal. Lo atribuí al entorno, repetí la ronda entera en su sitio de la alternancia
   y dejé los ficheros originales en el repo. Digo que el criterio lo fijé después de ver los
   datos, y compruebo hacia dónde empuja el descarte: frente a las ejecuciones perturbadas
   perjudica a la caché, pero frente a la repetición suelta la favorece (la ventaja en caliente
   pasa del 6 % al 15 %). Por eso no lo uso para afirmar una mejora.
8. **«¿Para qué sirve medir otra vez la línea base si ya la tenías?»** — Como control. Las cifras
   de carga solo se comparan dentro de la misma tanda, y la línea base dice si la tanda es normal.
   Aquí no lo era: sin caché rendía menos que la v2 con el mismo código de redirección. Por eso
   comparo sin caché contra con caché alternadas, y no con caché contra la línea base antigua.
9. **«¿Cómo demostraste que el rate limiting funciona fuera de los tests?»** — Con un script de k6
   aparte contra compose con el límite a 100: 150 visitas seguidas desde una IP, y la ejecución
   solo vale si ninguna respuesta es distinta de 302 o 429, hay como mucho 100 redirecciones y
   todos los 429 traen un `Retry-After` entre 1 y 60. Salieron 100 y 50. Y comprobé lo contrario:
   con el límite a 0, la prueba de carga normal sigue con 0 % de errores. Lo que no medí es cuánto
   cuesta el límite activo, porque con el límite a 0 la redirección ni llama a Redis.

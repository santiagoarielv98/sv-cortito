# Prueba de carga y percentiles: la línea base de la redirección

> 2026-12-05 · v3 · #22 · método fijado en la spec ([`docs/specs/v3.md`](../specs/v3.md),
> «Protocolo de medición»); sin ADR nuevo: es la referencia contra la que se medirá la caché (#23)

## En pocas palabras

Con 50 usuarios virtuales (VU) pidiendo `GET /:code` sin pausa, la redirección del código de la v2
aguanta **~1 600 peticiones por segundo con p95 de 36 ms** cuando las visitas se reparten entre
1 000 enlaces, y **~470 por segundo con p95 de 142 ms** cuando todas van al mismo enlace. 0 % de
errores en las seis ejecuciones. El enlace caliente rinde unas 3,4 veces menos: la hipótesis es la
contención en la fila del contador (ADR 0003), pero no se midieron las esperas de bloqueo, así que
**no está demostrado**. Es la línea base **antes de Redis**.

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

**Qué esperar de la caché (#23)**: Redis solo evitará la `SELECT` por clave primaria de
`findByCode`; el `UPDATE` y el `INSERT` seguirán yendo a Postgres en cada visita. Expectativa (no
medida): mejora pequeña en `reparto` y casi nula en `caliente`, donde el cuello sería la fila, no
la lectura. Si la caché no mejora el caliente, eso refuerza la hipótesis; quitar la contención es
cosa de la v4 (eventos).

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

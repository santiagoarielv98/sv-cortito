# Prueba de carga con la cola de clics: sin cola contra con cola

> 2026-12-06 · v4 · #33 · protocolo y regla de decisión fijados antes de medir en la spec
> ([`docs/specs/v4.md`](../specs/v4.md), «Medición») · la cola medida es la del
> [ADR 0012](../adr/0012-clics-por-eventos-con-redis-streams.md), explicada en
> [Cola de clics: al menos una vez](cola-de-clics-al-menos-una-vez.md) · método de k6, percentiles y
> ley de Little en [Prueba de carga y percentiles](prueba-de-carga-y-percentiles.md)

## En pocas palabras

**¿Baja la latencia de la redirección con la cola?** Según la regla fijada antes de medir, **sí, en
los dos patrones**, pero **a costa de atraso**:

- `reparto` (1 000 enlaces): p95 de **40,57 ms** sin cola a **5,88 ms** con cola (medianas de 5
  rondas). El peor p95 con cola (6,16 ms) es mejor que el mejor sin cola (30,90 ms): los rangos no se
  solapan.
- `caliente` (un solo enlace): p95 de **117,87 ms** a **6,99 ms**. Peor con cola 7,27 ms, mejor sin
  cola 111,65 ms: tampoco se solapan.
- **La cola aplaza las escrituras**: al acabar k6 quedaban en el stream entre el 121 y el 122 % de
  las peticiones de la medición en `reparto` y entre el 65 y el 69 % en `caliente` (la regla pide
  decirlo a partir del 5 %). El consumidor tardó **~150 s** en vaciar la cola tras `reparto` y **~24 s**
  tras `caliente`. El ritmo al que de verdad se escriben los clics (clics de la medición entre 30 s
  más el vaciado) es de ~1 930 por segundo en `reparto` y ~6 000 en `caliente`: muy por debajo de las
  ~11 000 redirecciones por segundo que mide k6.
- **Lo que baja es la latencia de la redirección con un modelo cerrado** (50 VU sin pausa); si la
  cola además abarata las escrituras no lo decide esta medición.

**¿Se pierde algún clic?** **No, en lo medido**: en las 20 ejecuciones, las filas nuevas de `clicks`
igualan exactamente la suma de `checks.passes` (4 692 601 en total), y el bot HTTP cuadró enlace a
enlace con la cola activa (10 000 de 10 000) y parando Redis a mitad (100 000 de 100 000, 6 308 de
ellas escritas directo en Postgres por el fallo abierto), también en la confirmación de 5 s después.

**¿Dónde espera Postgres sin la cola?** En el enlace caliente, en una ejecución de diagnóstico
posterior con un muestreo que no altera la medición, **7,4 de las ~10 conexiones esperan un bloqueo de
otra transacción** (`Lock` /
`transactionid`): la contención en la fila del contador que la v3 solo podía suponer. Con la cola,
Postgres casi no trabaja durante la carga (1 conexión activa en el 40 % de las muestras, ninguna
espera de bloqueo). Ojo: el muestreo de la ronda 1 se hizo dentro de una transacción larga y **frenó
a la mitad** la ejecución sin cola que muestreaba; se descubrió con dos diagnósticos posteriores que
no cuentan en la tabla ([Dónde espera Postgres](#dónde-espera-postgres)).

## Qué se compara

El mismo commit e imagen con dos ficheros de configuración que solo se diferencian en la cola
([`carga/README.md`](../../carga/README.md)):

- **A, sin cola** ([`carga/sin-cola.env`](../../carga/sin-cola.env)): caché a 300 s, límite a 0,
  `CLICK_QUEUE_ENABLED=false`. Cada redirección escribe el clic en Postgres antes de responder (una
  transacción con el `INSERT` de la fila y el `UPDATE` del contador, ADR 0003 y 0008).
- **B, con cola** ([`carga/con-cola.env`](../../carga/con-cola.env)): lo mismo con
  `CLICK_QUEUE_ENABLED=true`. La redirección hace `XADD` al stream y responde; el consumidor del mismo
  proceso escribe lotes de hasta 100 eventos (ADR 0012).

Las dos con la caché activa: la lectura del enlace casi nunca va a Postgres. En cada bloque, de las dos
configuraciones, Redis contó entre 1 026 y 1 059 `keyspace_misses`, más o menos el primer acceso a cada
uno de los 1 001 enlaces del bloque (`info stats` en las
[lecturas](../../carga/resultados/lecturas-v4.md); los aciertos no se convierten en tasa porque incluyen
también las lecturas del sondeo y del consumidor).

## Protocolo

El de la spec, fijado antes de medir:

- `redireccion.js` sin cambios: 50 VU, 10 s de calentamiento y 30 s de medición, `reparto` y
  `caliente`.
- **5 rondas en orden equilibrado**: A B, B A, A B, B A, A B. En cada bloque, `reparto` y luego
  `caliente`.
- **Descarte** solo si k6 termina con código distinto de 0 o falla la comprobación de clics; ninguna
  por sus cifras.
- Después de cada ejecución: con cola, `XLEN click-events` al acabar k6 y tiempo hasta 0; en las dos,
  filas nuevas de `clicks` = suma de `checks.passes` del JSON.
- **Regla de decisión**: en cada patrón, «la cola baja la latencia» solo si la mediana del p95 con cola
  es menor **y** el peor p95 con cola es mejor que el mejor sin cola.
- **Ritmo sostenido**: clics escritos / (30 s + tiempo hasta `XLEN` = 0). Si `XLEN` al acabar supera el
  5 % de las peticiones de la medición, la conclusión lo dice. (La fórmula es pesimista: el vaciado
  incluye lo atrasado del calentamiento y el numerador no; ver abajo.)
- En la ronda 1, `pg_stat_activity` muestreado al menos 20 veces durante `caliente` de cada
  configuración.

Decisiones de ejecución que la spec no fijaba (tomadas antes de medir, iguales para A y B):

- **La API se recrea al empezar cada bloque** (`--force-recreate --no-deps api`), también entre dos
  bloques seguidos de la misma configuración (B | B, A | A): cada bloque empieza con un proceso de Node
  nuevo. Postgres y Redis no se reinician.
- **Sondeo de Redis en todas las ejecuciones**, también sin cola: un `EVAL` que devuelve `TIME`, `XLEN`
  y `entries-added` del stream cada 0,2 s (`redis-cli -r … -i 0.2`). Sin cola sirve para comprobar que
  no se publica nada (`entries-added` fijo en las 10). Con cola da el **fin de la publicación** (la
  primera muestra con el `entries-added` final: k6 ya no envía), el `XLEN` en ese momento y el
  **vaciado** (de esa muestra a la primera con `XLEN` 0). Precisión: ±0,2 s. Son ~3 comandos de Redis
  por muestra, despreciables frente a las ~10 000 operaciones por segundo de la carga.
- «Clics escritos» del ritmo sostenido = `count` de `http_reqs{scenario:medicion}`: los de los 30 s.
  El vaciado incluye también lo atrasado del calentamiento, así que el ritmo sale pesimista (por
  ejemplo, en `con-cola-reparto-1`, contando también el calentamiento: 421 023 clics / (40 s +
  139,5 s) ≈ 2 350 por segundo, frente a los 1 928 de la fórmula fijada).
- Por bloque: `config resetstat` de Redis al empezar, `info stats` al acabar y los logs de la API
  (líneas de nivel 40/50/60).

Desviaciones:

- **Ronda 1, `con-cola-reparto-1`**: el sondeo de 0,2 s duraba 90 s y no llegó a ver la cola vacía. Un
  segundo sondeo de 1 s la vio a 0 entre las 04:50:02.138 y las 04:50:03.459: vaciado de 139,5 s (entre
  138,2 y 139,5; se usa la cota superior). A partir de ahí, el sondeo dura 200–240 s.
- **Bloque 3**: las filas al empezar no se releyeron; se usa la lectura del final del bloque 2 (la API
  recreada no recibió visitas entre medias, y el recuento al final cuadró exacto).
- **Muestreo de `pg_stat_activity` en la ronda 1**: dentro de una sola transacción, y eso frenó la
  ejecución sin cola que muestreaba. Ver [Dónde espera Postgres](#dónde-espera-postgres).

## Entorno

| Qué              | Valor                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Fecha            | 2026-12-06, de 04:44 a 05:42 UTC                                                                                           |
| Commit medido    | `bf41051` (rama `v4`). El último commit que toca `apps/`, `compose.yaml` o `Dockerfile` es `5a9647f`                       |
| Imagen de la API | La misma en los 10 bloques y en los diagnósticos (config `sha256:f72721eb…`): cada `up --build` reconstruyó desde la caché |
| CPU y memoria    | AMD Ryzen 7 8700F, 8 núcleos / 16 hilos; 16 CPU y 16 580 280 320 bytes (~15,4 GiB) visibles para Docker                    |
| Sistema          | Windows 11 Pro 10.0.26300; Docker Engine 29.7.2 (Docker Desktop) sobre WSL2 (kernel 6.6.87.2)                              |
| Imágenes         | `postgres:18-alpine` (PostgreSQL 18.7); `redis:8-alpine` (Redis 8.12.1, AOF `everysec`); `grafana/k6:1.3.0`                |
| Pool de `pg`     | 10 conexiones (por defecto), `connectionTimeoutMillis` 5000                                                                |
| k6               | En la **misma máquina** que la API, Postgres y Redis                                                                       |
| Otros            | Un contenedor de Postgres de otro proyecto estaba levantado (sin carga conocida)                                           |
| Filas            | Al empezar: `links` 11, `clicks` 23 (8 MB). Al acabar las 20: `links` 10 021, `clicks` 4 692 624 (667 MB)                  |

## Comandos exactos

Desde la raíz del repo, un comando cada vez. Por bloque:

```sh
docker compose --env-file carga/sin-cola.env up --build --detach --wait --force-recreate --no-deps api   # o con-cola.env
docker compose exec api printenv CLICK_QUEUE_ENABLED LINK_CACHE_TTL_SECONDS RATE_LIMIT_PER_MINUTE
docker compose exec redis redis-cli config resetstat
docker compose exec redis redis-cli xlen click-events                                                     # con cola: 0 antes de empezar
docker compose exec db psql -U cortito -d cortito -tAc "select count(*) from clicks"
```

Por ejecución, el sondeo y k6 lanzados a la vez en segundo plano:

```sh
docker compose exec redis redis-cli --csv -r 1200 -i 0.2 eval "local t=redis.call('TIME') local n=redis.call('XLEN',KEYS[1]) local a=0 if redis.call('EXISTS',KEYS[1])==1 then local info=redis.call('XINFO','STREAM',KEYS[1]) for i=1,#info,2 do if info[i]=='entries-added' then a=info[i+1] end end end return {t[1],t[2],n,a}" 1 click-events
docker compose --profile carga run --rm --no-deps k6 run --quiet -e PATRON=reparto --summary-export resultados/con-cola-reparto-1.json redireccion.js
docker compose exec db psql -U cortito -d cortito -tAc "select count(*) from clicks"                      # con cola, cuando el sondeo ve XLEN 0
```

Al acabar el bloque: `docker compose exec redis redis-cli info stats` y `docker compose logs api
--no-log-prefix` (los avisos se cuentan con grep sobre la salida). Sin cola, el sondeo dura 60–80 s
(`-r 300` o `-r 400`). Las cifras de cada JSON se leyeron con un script de Node de un solo uso que no
está en el repo; salen directamente de los campos que dice [`carga/README.md`](../../carga/README.md)
(«Cómo leer el resumen»). Todas las lecturas, en orden, en
[`carga/resultados/lecturas-v4.md`](../../carga/resultados/lecturas-v4.md).

## Resultados

Mediana de 5 ejecuciones y, entre paréntesis, el rango (mínimo–máximo). Escenario `medicion`,
latencias en ms truncadas a dos decimales, peticiones por segundo = `count` / 30. **Errores
(`http_req_failed`): mediana y rango 0 % en las cuatro filas medidas** (0 % en las 20 ejecuciones). La línea base `con-cache` de la v3 (#24, otra tanda y otro código, mismo entorno, 3 rondas) va como
control del entorno: es la misma configuración que `sin-cola` con el código de la v3.

| Patrón       | Configuración           | p50                    | p95                    | p99                    | Peticiones/s                 |
| ------------ | ----------------------- | ---------------------- | ---------------------- | ---------------------- | ---------------------------- |
| **reparto**  | sin cola                | 29,77 (26,95–32,88)    | 40,57 (30,90–46,03)    | 46,14 (33,98–57,37)    | 1 610,1 (1 477,5–1 818,8)    |
| **reparto**  | con cola                | 4,04 (3,94–4,43)       | 5,88 (5,40–6,16)       | 7,18 (6,40–7,44)       | 11 588,8 (10 646,1–12 057,8) |
| **reparto**  | control: v3 `con-cache` | 30,15 (26,89–35,65)    | 43,61 (32,78–70,50)    | 49,40 (40,42–94,36)    | 1 569,3 (1 238,4–1 804,0)    |
| **caliente** | sin cola ¹              | 95,99 (91,19–194,52)   | 117,87 (111,65–334,52) | 136,76 (124,45–350,41) | 525,5 (248,7–558,5)          |
| **caliente** | con cola                | 4,17 (4,02–4,56)       | 6,99 (6,51–7,27)       | 8,68 (7,97–9,23)       | 10 750,5 (9 888,9–11 195,6)  |
| **caliente** | control: v3 `con-cache` | 105,72 (104,87–112,64) | 142,04 (141,00–152,87) | 167,08 (166,28–178,70) | 457,4 (429,4–463,1)          |

¹ Los extremos del rango de `caliente` sin cola (p50 máx. 194,52, p95 máx. 334,52, p99 máx. 350,41 y
peticiones/s mín. 248,7) salen de `sin-cola-caliente-1`, la ejecución que frenó el muestreo de
`pg_stat_activity` ([Dónde espera Postgres](#dónde-espera-postgres)).

<details>
<summary>Cada ejecución, en el orden en que se lanzaron</summary>

| #   | Ejecución           | p50    | p95    | p99    | `count` | Peticiones/s | Little (50 / avg) | `XLEN` al acabar | Vaciado (s) |
| --- | ------------------- | ------ | ------ | ------ | ------- | ------------ | ----------------- | ---------------- | ----------- |
| 1   | sin-cola-reparto-1  | 32,88  | 40,57  | 47,78  | 44 326  | 1 477,5      | 1 482,6           | —                | —           |
| 2   | sin-cola-caliente-1 | 194,52 | 334,52 | 350,41 | 7 460   | 248,7        | 248,7             | —                | —           |
| 3   | con-cola-reparto-1  | 4,33   | 6,03   | 7,18   | 326 834 | 10 894,5     | 11 077,9          | 395 198          | 139,5       |
| 4   | con-cola-caliente-1 | 4,35   | 6,99   | 8,68   | 309 192 | 10 306,4     | 10 471,3          | 214 145          | 24,45       |
| 5   | con-cola-reparto-2  | 4,43   | 6,16   | 7,40   | 319 384 | 10 646,1     | 10 823,2          | 387 091          | 137,67      |
| 6   | con-cola-caliente-2 | 4,56   | 7,27   | 8,84   | 296 666 | 9 888,9      | 10 040,6          | 193 118          | 22,04       |
| 7   | sin-cola-reparto-2  | 29,77  | 40,65  | 46,14  | 48 302  | 1 610,1      | 1 615,5           | —                | —           |
| 8   | sin-cola-caliente-2 | 98,06  | 130,13 | 154,70 | 15 178  | 505,9        | 506,4             | —                | —           |
| 9   | sin-cola-reparto-3  | 31,86  | 46,03  | 57,37  | 44 468  | 1 482,3      | 1 487,7           | —                | —           |
| 10  | sin-cola-caliente-3 | 95,99  | 117,87 | 136,76 | 15 764  | 525,5        | 525,8             | —                | —           |
| 11  | con-cola-reparto-3  | 4,04   | 5,88   | 7,44   | 347 665 | 11 588,8     | 11 792,3          | 425 466          | 150,3       |
| 12  | con-cola-caliente-3 | 4,17   | 7,02   | 9,23   | 322 516 | 10 750,5     | 10 923,3          | 214 237          | 23,65       |
| 13  | con-cola-reparto-4  | 4,03   | 5,56   | 6,57   | 353 055 | 11 768,5     | 11 979,0          | 426 384          | 149,69      |
| 14  | con-cola-caliente-4 | 4,12   | 6,74   | 8,33   | 328 290 | 10 943,0     | 11 120,9          | 216 269          | 24,25       |
| 15  | sin-cola-reparto-4  | 26,95  | 30,90  | 33,98  | 54 564  | 1 818,8      | 1 824,4           | —                | —           |
| 16  | sin-cola-caliente-4 | 92,94  | 113,18 | 127,48 | 16 439  | 548,0        | 548,6             | —                | —           |
| 17  | sin-cola-reparto-5  | 28,35  | 34,05  | 37,11  | 51 694  | 1 723,1      | 1 729,2           | —                | —           |
| 18  | sin-cola-caliente-5 | 91,19  | 111,65 | 124,45 | 16 754  | 558,5        | 558,9             | —                | —           |
| 19  | con-cola-reparto-5  | 3,94   | 5,40   | 6,40   | 361 734 | 12 057,8     | 12 272,6          | 440 259          | 152,9       |
| 20  | con-cola-caliente-5 | 4,02   | 6,51   | 7,97   | 335 869 | 11 195,6     | 11 382,1          | 230 872          | 25,85       |

Las 20 con código 0, umbrales en verde y 0 % de errores. Los JSON están en
[`carga/resultados/`](../../carga/resultados/) con el nombre de la columna «Ejecución». Las ejecuciones 2
y 4 tuvieron el muestreo de `pg_stat_activity`.

</details>

### La regla de decisión

| Patrón   | Mediana del p95 sin cola → con cola | Mejor sin cola | Peor con cola | ¿Rangos sin solapar? | Conclusión           |
| -------- | ----------------------------------- | -------------- | ------------- | -------------------- | -------------------- |
| reparto  | 40,57 → 5,88 ms                     | 30,90 ms       | 6,16 ms       | Sí                   | **Baja la latencia** |
| caliente | 117,87 → 6,99 ms                    | 111,65 ms      | 7,27 ms       | Sí                   | **Baja la latencia** |

La diferencia no es fina: el peor p95 con cola es unas 5 veces mejor que el mejor sin cola en
`reparto` y unas 15 veces en `caliente`. Quitar `sin-cola-caliente-1` (la que frenó el muestreo, ver
abajo) no cambia nada: el rango sin cola seguiría empezando en 111,65 ms.

### Atraso y ritmo sostenido

Con cola, k6 mide lo que tarda la redirección en publicar, no lo que tarda el clic en llegar a
Postgres. Esta tabla mide lo segundo. «% de la medición» = `XLEN` al acabar / `count` de la medición
(supera el 100 % en `reparto` porque el stream arrastra también lo atrasado del calentamiento).

| Patrón   | `XLEN` al acabar k6       | % de la medición | Vaciado (s)           | Ritmo de vaciado       | Ritmo sostenido             |
| -------- | ------------------------- | ---------------- | --------------------- | ---------------------- | --------------------------- |
| reparto  | 425 466 (387 091–440 259) | 120,8–122,4 %    | 149,69 (137,67–152,9) | ~2 810–2 880 eventos/s | 1 928,3 (1 904,8–1 977,8)/s |
| caliente | 214 237 (193 118–230 872) | 65,1–69,3 %      | 24,25 (22,04–25,85)   | ~8 760–9 060 eventos/s | 6 011,5 (5 678,5–6 051,4)/s |

Ritmo de vaciado = `XLEN` al acabar / vaciado. Ritmo sostenido = `count` / (30 s + vaciado). Por
ejecución: `reparto` 1 928,2; 1 904,8; 1 928,3; 1 964,8; 1 977,8 · `caliente` 5 678,5; 5 700,7;
6 011,5; 6 051,4; 6 013,8.

**El `XLEN` al acabar supera el 5 % en las 10 ejecuciones con cola. Por la regla de la spec: la cola
baja la latencia de la redirección a costa de atraso; aplaza las escrituras; si además las abarata
no lo decide esta medición (modelo cerrado, magnitudes no comparables).** Lo que se lee en las cifras:

- **Durante la carga, el consumidor escribe poco**: en `con-cola-reparto-1`, de 421 023 eventos
  publicados en ~39,5 s solo se escribieron 25 825 (~650 por segundo), y en `con-cola-caliente-1`, de
  400 546 en ~38,5 s, 186 401 (~4 800 por segundo). Al terminar k6, el mismo consumidor vacía a ~2 800 y ~8 800 por segundo.
  Comparte proceso y CPU con ~11 000 redirecciones por segundo (spec, decisión 4) y con k6, que corre en
  la misma máquina; cuánto pesa cada uno no se midió (`docker stats` no está permitido al bucle).
- **`reparto` vacía tres veces más despacio que `caliente`**. Explicación probable, no medida: un lote
  de 100 eventos de 1 000 enlaces distintos son un `INSERT` y hasta 100 `UPDATE` (uno por enlace,
  [`postgres-link-repository.ts`](../../apps/api/src/infrastructure/database/postgres-link-repository.ts));
  un lote del enlace caliente es un `INSERT` y un solo `UPDATE`.
- **Comparado con escribir en la visita**, el ritmo sostenido con cola es algo mayor en `reparto`
  (1 928 frente a 1 610 redirecciones escritas por segundo sin cola; los rangos, 1 905–1 978 y
  1 478–1 819, no se solapan) y unas 11 veces mayor en `caliente` (6 012 frente a 526). No son
  comparables y la regla de la spec no decide sobre ellas: es lectura, no conclusión. Por qué no son
  comparables: con el modelo cerrado, los 50 VU envían con cola ~7 veces más visitas que sin ella en
  `reparto` y ~20 veces más en `caliente`, así que cada configuración escribe con una carga distinta;
  y el numerador con cola deja fuera lo atrasado del calentamiento, que sí está en el vaciado.
- **Consistencia eventual con carga**: tras 40 s a ~11 000 visitas por segundo, el contador del panel
  va hasta ~2,5 minutos por detrás en `reparto`. La spec (decisión 9) y el ADR 0012 pedían revisarlo
  si el informe mostraba atrasos grandes con carga. **Decisión** (en la
  [revisión v4 del ADR 0012](../adr/0012-clics-por-eventos-con-redis-streams.md#revisión-v4-33)): se
  acepta el atraso y se documenta, sin aviso en el panel.
- **Hipótesis, no comprobada**: el atraso solo aparecería con cargas muy por encima de lo que Postgres
  aguanta sin la cola. Lo que se midió no basta para afirmarlo: durante la carga el consumidor escribió
  ~650 eventos por segundo en `reparto`, menos que los 1 610 por segundo de la escritura síncrona, así
  que también podría quedarse atrás con una carga parecida a la de sin cola. Se confirmaría con
  tráfico abierto (`constant-arrival-rate`) a ~1 000 visitas por segundo, comprobando si `XLEN` vuelve
  a ~0 durante la prueba.

### Ningún clic perdido en la carga

En cada una de las 20 ejecuciones, las filas nuevas de `clicks` (contadas después de que el sondeo viera
`XLEN` 0) igualan la suma de `checks.passes` de su JSON, que cuenta las redirecciones del calentamiento
y de la medición (cada una, un clic). En total, 23 → 4 692 624 filas: 4 692 601, la suma de los 20 JSON.
En las ejecuciones con cola, el `entries-added` del stream creció exactamente esa cantidad: se publicó
cada clic y ninguno se escribió por el fallo abierto (0 avisos en los logs de los 10 bloques).

### Ley de Little

Sin cola cuadra al 0,4 % o mejor (por ejemplo, `sin-cola-reparto-2`: 50 / 0,03095 s = 1 615,5 frente a
1 610,1 medido). Con cola, la estimación sale un 1,5–1,8 % por encima de lo medido
(`con-cola-reparto-1`: 50 / 0,0045135 s = 11 077,9 frente a 10 894,5): con peticiones de ~4,5 ms, los
~0,08 ms que k6 tarda entre una iteración y la siguiente ya pesan. Es coherente con un k6 muy cargado
en la misma máquina; no indica una medición rota, pero sí que con la cola la cifra absoluta depende
también de k6.

## Dónde espera Postgres

### Método

En la ronda 1, durante la medición de `caliente` de cada configuración, k6 y una consulta de `psql` se
lanzaron a la vez en segundo plano. La consulta, un bloque `DO` que espera 14 s (fin del calentamiento)
y toma **40 muestras cada 0,5 s** (20 s, dentro de los 30 s de la medición) de las conexiones de
cliente, sin contar la suya:

```sql
-- por muestra: pg_stat_clear_snapshot() para leer el estado actual, no la foto de la transacción
insert into s
select i, clock_timestamp(), coalesce(wait_event_type, '-'), coalesce(wait_event, '-'), coalesce(state, '-'), count(*)
from pg_stat_activity
where backend_type = 'client backend' and pid <> pg_backend_pid()
group by 3, 4, 5;
```

El método completo está en [`carga/pg-stat-activity.sql`](../../carga/pg-stat-activity.sql): la tabla
temporal, el bloque `DO` con el bucle, `pg_sleep` y `pg_stat_clear_snapshot`, las consultas de
agregado, ventana y detalle, y la variante con `COMMIT` entre muestras del diagnóstico 2. El primero,
sin `COMMIT`, es el que frenó la ejecución (abajo): no hay que reutilizarlo tal cual.

Después, una consulta agrupa las 40 muestras por `wait_event_type`, `wait_event` y `state`
(«por muestra» = total / 40). Se agrupa también por `state` para separar las conexiones ociosas
(`ClientRead` con `idle` es una conexión del pool esperando trabajo, no una espera de Postgres). La
ventana se comprobó con la hora del último `GET /:code` (logs de la API) o el fin de la publicación
(sondeo). Salidas completas en `carga/resultados/pg-stat-activity-*.txt`.

### Lo que salió en la ronda 1

| Configuración (ejecución) | Conexiones por muestra | Esperas principales (media por muestra)                                                                                   |
| ------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Sin cola (`caliente-1`)   | 10 (todo el pool)      | `LWLock` `MultiXactOffsetSLRU` 3,80 · sin espera 4,03 · `LWLock` `MultiXactMemberSLRU` 0,95 · `Lock` `transactionid` 0,23 |
| Con cola (`caliente-1`)   | 2                      | `ClientRead` ociosa 1,45 · activa sin espera 0,40 · `idle in transaction` 0,13; ninguna espera `Lock` ni `LWLock`         |

### El muestreo frenó la ejecución que muestreaba

`sin-cola-caliente-1` salió a 248,7 peticiones por segundo; las otras cuatro sin cola de ese patrón,
entre 505,9 y 558,5. La única diferencia conocida era el muestreo. Por eso, **después de ver los
datos**, se hicieron dos ejecuciones de diagnóstico con la configuración sin cola, que **no cuentan en la
tabla**:

| Diagnóstico                          | Muestreo                           | Peticiones/s | p95 (ms) | Esperas principales (media por muestra)                                         |
| ------------------------------------ | ---------------------------------- | ------------ | -------- | ------------------------------------------------------------------------------- |
| `diagnostico-pg-sin-cola-caliente`   | El de la ronda 1 (una transacción) | 228,8        | 333,85   | `MultiXactOffsetSLRU` 3,98 · sin espera 3,30 · `Lock` `transactionid` 1,45      |
| `diagnostico-pg-sin-cola-caliente-2` | Con `COMMIT` entre muestras        | 545,8        | 118,78   | **`Lock` `transactionid` 7,40** · sin espera 0,90 · `LWLock` `LockManager` 0,53 |

Con el mismo muestreo, la ejecución vuelve a caer a la mitad; con `COMMIT` entre muestras (40
`backend_xmin` distintos: ninguna transacción larga), rinde como las otras cuatro. **Hecho**: el bloque
`DO` sin `COMMIT` mantiene una sola transacción abierta ~34 s (14 s de espera y ~20 s de muestras) y eso, en esta máquina, reduce a la mitad
el rendimiento del enlace caliente sin cola y cambia las esperas que se ven. **Hipótesis, no
comprobada**: la transacción larga retiene el horizonte de limpieza (`xmin`), así que Postgres no puede
podar las versiones muertas de la fila del enlace, que se actualiza cientos de veces por segundo, y cada
`UPDATE` y cada comprobación de la clave ajena recorren más versiones y más _MultiXacts_ (los
identificadores que usa Postgres cuando varias transacciones bloquean la misma fila a la vez: aquí, el
`FOR KEY SHARE` de la clave ajena de `clicks` y el `UPDATE` del contador). Con la cola, la fila del
enlace se actualiza una vez por lote y `con-cola-caliente-1` quedó dentro de su rango (10 306,4; rango
9 888,9–11 195,6).

Consecuencias:

- `sin-cola-caliente-1` es válida según el criterio fijado (código 0, clics cuadrados) y **entra en el
  rango**: es el máximo del p95 sin cola. No cambia la conclusión.
- **Las esperas de la ronda 1 sin cola no describen una ejecución normal**. Las de una ejecución normal
  son las del diagnóstico 2: **casi todas las conexiones esperan a que otra transacción suelte la fila**
  (`Lock` / `transactionid`), que es la contención en la fila del contador que el ADR 0003 aceptó y la
  v3 no llegó a medir. Es un diagnóstico, una sola ejecución, decidido a posteriori; no forma parte del
  protocolo.
- Con la cola, Postgres no es el cuello de la redirección: durante la carga solo trabaja el consumidor
  (una conexión, activa en el 40 % de las muestras). Dónde se va entonces el tiempo de la redirección
  (CPU de Node, k6, Redis) no se midió.

## Bot HTTP: visitas enviadas frente a clics contados

`clics.js` ([`carga/README.md`](../../carga/README.md#bot-http-de-clics-visitas-enviadas-frente-a-clics-contados))
con `con-cola.env`, contra la API del bloque 10 (ya con la cola vacía):

| Ejecución                   | Visitas | Escritura                      | Resultado                                                                                   | Cuadró en                | Avisos de la API                          |
| --------------------------- | ------- | ------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------- |
| `clics-sincrono-1` (#29)    | 10 000  | Síncrona                       | 10 000 de 10 000                                                                            | 115 ms (1 consulta)      | No se anotaron                            |
| `clics-cola-1`              | 10 000  | Cola                           | 10 000 de 10 000, confirmados 5 s después                                                   | 4 726 ms (5 consultas)   | 0                                         |
| `clics-cola-redis-parado-1` | 100 000 | Cola, con Redis parado a mitad | 100 000 de 100 000, confirmados 5 s después; 93 692 por la cola y 6 308 directo en Postgres | 30 605 ms (28 consultas) | 5, uno de ellos del fallo abierto (abajo) |

Las dos nuevas terminaron con código 0 y los cinco umbrales cumplidos (`checks`, `checks{fase:visitas}`,
`checks{fase:teardown}`, `http_req_failed{fase:visitas}` y `visitas_302`): 10 301/10 301 y
100 301/100 301 comprobaciones, ninguna visita con un estado distinto de 302. Las filas de `clicks`
crecieron exactamente 10 000 y 100 000, y el stream quedó vacío.

Cómo se paró Redis en la segunda:

- **100 000 visitas en vez de 10 000** (`-e VISITAS=100000`; 1 000 por enlace, 250 por dispositivo). Con
  la cola, 10 000 visitas duran 1,4 s: no da tiempo a parar Redis a mano entre medias. Con 100 000
  duraron 16,1 s.
- Con las visitas en marcha (`XLEN` 16 213 a las 05:37:51.07, hora de Redis), `docker compose stop redis`
  y, al volver, `docker compose start redis` (Redis respondía a las 05:38:00.53 con `XLEN` 50 604). Los
  avisos de la caída son de las 05:37:53.93, así que Redis estuvo sin servicio unos 6–7 s. La barra de k6
  bajó de ~8 000 a ~1 300–1 400 visitas por segundo entre los segundos 5,9 y 9,9: ese tramo escribía
  directo en Postgres.
- Los 5 avisos, todos en el mismo milisegundo: «redis unavailable…» del cliente principal y del cliente
  del consumidor (`click-consumer`), «click queue consumer failing…», «link cache failing…» y **un único
  «click queue failing, clicks are written directly to postgres»**: el fallo abierto avisa una vez por
  racha, no una por visita, aunque escribió 6 308 clics directo.
- 6 308 = 100 000 − 93 692 publicados (`entries-added` al acabar, 4 382 902, menos el valor de antes,
  4 289 210, calculado sumando las 10 000 de `clics-cola-1` a la última lectura: no se leyó entre las
  dos). Si algún clic hubiera quedado a la vez en el stream y escrito directo (timeout ambiguo), el
  `event_id` lo habría contado una vez: el total cuadra exacto.
- El stream sobrevivió al reinicio: Redis se paró con un apagado ordenado y recargó el AOF. Esto **no
  prueba** el límite de AOF `everysec` (la caída sin apagado ordenado, decisión 7 de la spec), que sigue
  documentado y sin medir.

## Ejecuciones descartadas

**Ninguna.** Las 20 ejecuciones de la tabla terminaron con código 0 y con las filas cuadradas, así que
según el criterio fijado son todas válidas. Las dos de diagnóstico (`diagnostico-pg-*`) no son
descartes: se lanzaron después, fuera del protocolo, para entender el muestreo, y no entran en ninguna
cifra de la tabla.

## Control con la línea base de la v3

`sin-cola` es la configuración de la v3 con caché (`con-cache`) sobre el código de la v4 (clics con id
de evento, escritura `INSERT` + `UPDATE` en lotes de uno, Redis con AOF).

- **`reparto`**: sin cola 1 610,1 (1 477,5–1 818,8) req/s y p95 40,57 ms; la v3 con caché, 1 569,3
  (1 238,4–1 804,0) y 43,61 ms. Rangos solapados: el entorno se comporta igual.
- **`caliente`**: sin cola 525,5 (248,7–558,5) req/s y p95 117,87 ms; la v3, 457,4 (429,4–463,1) y
  142,04 ms. Las cuatro ejecuciones sin muestreo (505,9–558,5) superan el máximo de la v3. **No está
  explicado.** Diferencias conocidas, todas sin medir: el orden de la transacción (la v3 hacía `UPDATE`
  y luego `INSERT`; la v4, `INSERT` y luego `UPDATE`), el índice único de `event_id`, el AOF de Redis, la
  BD (casi vacía al empezar en las dos tandas, pero de distinto tamaño en cada momento) y que esta tanda
  recrea la API en cada bloque. Para esta comparación da igual: sin cola y con cola corrieron en la
  misma tanda, alternadas y en orden equilibrado.

## Limitaciones

- **Consumidor en el mismo proceso**: compite por CPU con la redirección; con un proceso aparte, el
  atraso podría ser otro (spec, decisión 4).
- **k6 en la misma máquina**: con la cola, k6 genera ~11 000 peticiones por segundo y compite por CPU con
  la API, Redis y Postgres. La latencia absoluta de ~4–6 ms depende también de k6 (ver Little). Solo
  vale para comparar configuraciones en esta máquina.
- **Modelo cerrado** (50 VU): la carga se adapta a la velocidad del servidor. Con la cola, los 50 VU
  envían ~7 veces más visitas que sin ella en `reparto` (~20× en `caliente`), y esas visitas son las que se acumulan en el stream. Con un
  tráfico abierto igual para las dos configuraciones, el atraso sería otro.
- **Límite de AOF `everysec`**: una caída de Redis sin apagado ordenado puede perder hasta ~1 s de
  eventos; no se probó (aquí Redis siempre se paró en orden).
- **La medición de esperas alteró una ejecución**: el muestreo de la ronda 1 con una transacción larga
  frenó `sin-cola-caliente-1`. Las esperas «normales» salen de un diagnóstico posterior, de una sola
  ejecución.
- **El bot con Redis parado usó 100 000 visitas**, no las 10 000 por defecto de la spec, para que diera
  tiempo a pararlo a mano. Un solo intento, con un corte de ~6–7 s.
- **CPU por contenedor sin medir**: `docker stats` está denegado al bucle; queda como paso manual de
  Santiago.
- **El vaciado tiene ±0,2 s** de precisión (±1 s en `con-cola-reparto-1`).
- **La BD crece** de 23 a ~4,7 millones de clics durante la tanda. El orden equilibrado reparte el
  efecto entre las dos configuraciones, pero no lo elimina. No se ve deriva: el ritmo de vaciado de
  `reparto` por ronda es estable (2 833, 2 812, 2 831, 2 848 y 2 879 eventos por segundo) y el p95 de
  `reparto` sin cola no empeora con las rondas (40,57; 40,65; 46,03; 30,90; 34,05 ms).

## Siguientes pasos (propuesta, sin código)

- **Escribir el lote con un solo `UPDATE` por lote** (por ejemplo, `UPDATE links … FROM (VALUES …)`) en
  vez de uno por enlace, y medir si el vaciado de `reparto` se acerca al de `caliente`. Toca el ADR 0008,
  que explica por qué ese `UPDATE` no garantiza por sí solo el orden de los bloqueos.
- **Medir el atraso con tráfico abierto** (`constant-arrival-rate`) a una tasa realista, en vez de con
  el modelo cerrado que dispara las visitas al quitar la espera.
- **Consistencia eventual con carga**: decidida (se acepta y se documenta; revisión v4 del ADR 0012).
  Se vuelve a abrir si una prueba con tráfico abierto muestra que `XLEN` no vuelve a ~0 o si la cola se
  activa en un despliegue con usuarios.
- **Muestrear siempre con `COMMIT` entre muestras** (o con `\watch` de `psql` desde un fichero), y
  repetir la ronda 1 sin cola con ese método para tener las esperas dentro del protocolo.
- **CPU por contenedor con `docker stats`** durante una ejecución con cola (paso manual de Santiago),
  para saber si el límite es Node, k6 o Postgres.
- **Probar el límite de AOF**: matar Redis sin apagado ordenado (`docker compose kill redis`) a mitad
  del bot y contar cuántos clics faltan.

## Preguntas de entrevista (con respuesta)

1. **«¿La cola bajó la latencia?»** — Sí, con una regla fijada antes de medir: 5 rondas en orden
   equilibrado, y solo lo afirmo si la mediana del p95 baja y los rangos no se solapan. El p95 pasó de
   ~41 a ~6 ms con 1 000 enlaces y de ~118 a ~7 ms con uno solo, y el peor con cola es varias veces
   mejor que el mejor sin cola. Pero la redirección solo publica un evento: el clic se escribe después.
2. **«¿Entonces es gratis?»** — No: aplaza el trabajo. Con 50 usuarios sin pausa y 1 000 enlaces, al
   acabar quedaban más eventos en la cola que peticiones medidas, y el consumidor tardó dos minutos y medio en vaciarla.
   El ritmo real de clics escritos fue de ~1 900 por segundo con 1 000 enlaces, no las 11 000
   redirecciones por segundo que mide k6. Lo digo en la conclusión porque la spec lo exigía a partir
   del 5 %.
3. **«¿Cómo sabes que no perdiste clics?»** — En cada ejecución cuento las filas nuevas de la tabla de
   clics cuando la cola está vacía y las comparo con las redirecciones que k6 contó: 4,7 millones,
   cuadradas a la unidad. Y un bot de k6 comprueba enlace a enlace, por la API, que cada enlace contó lo
   que recibió, también parando Redis a mitad: 100 000 de 100 000, 6 308 escritas directo por el fallo
   abierto.
4. **«¿Dónde esperaba Postgres sin la cola?»** — En el enlace caliente, la mayoría de las conexiones
   esperaban el bloqueo de fila de otra transacción (`Lock` / `transactionid` en `pg_stat_activity`):
   todas las visitas actualizan la misma fila del contador. Con la cola, Postgres casi no trabaja
   durante la carga.
5. **«¿Algo salió mal?»** — Mi primer muestreo de `pg_stat_activity` corría en una sola transacción de
   ~34 s y frenó a la mitad la ejecución que medía. Lo vi porque esa ejecución era la mitad de rápida que
   sus cuatro hermanas; lo confirmé con dos ejecuciones de diagnóstico, una con el mismo muestreo y otra
   con `COMMIT` entre muestras. La ejecución afectada no la descarté, porque mi criterio de descarte
   estaba fijado antes y no la cubría; la informo y compruebo que no cambia la conclusión.
6. **«¿Por qué la cola vacía más rápido con un enlace que con mil?»** — Probablemente por cómo escribo el
   lote: un `INSERT` de 100 filas y un `UPDATE` del contador por cada enlace distinto. Con un enlace es
   un `UPDATE`; con mil, hasta cien. No lo he medido; es lo siguiente que probaría.

# EXPLAIN de las agregaciones: ¿sirve el índice de `clicks`?

> 2026-12-05 · v2 · #20 · índice decidido en [ADR 0008](../adr/0008-tabla-de-clics-junto-al-contador.md);
> esta nota lo mide y lo mantiene, sin ADR nuevo

## En pocas palabras

`GET /api/links/{code}/stats` lanza tres `GROUP BY` sobre `clicks`, todos filtrando por
`link_code`. Con 100 000 clics entre 1 000 enlaces, el índice `clicks_link_code_idx` hace que un
enlace típico (30 clics) se resuelva en **0,16–0,39 ms tocando 34 páginas**, frente a **4,4 ms y
938 páginas** sin índice: sin él, Postgres lee la tabla entera y descarta 99 970 filas. Para el
enlace más popular (13 454 clics, el 13,5 % de la tabla) el índice se sigue usando, pero acaba
visitando todas las páginas de la tabla, así que la ganancia es pequeña (2,9–4,6 ms frente a
5,6 ms). Un índice cubriente (`INCLUDE`) mejoraría ese caso, pero ocupa 6 veces más: **se mantiene
el índice actual**.

## Cómo leer un plan (lo justo para esta nota)

```
HashAggregate                    ← 3. agrupa y cuenta (en memoria, con una tabla hash)
  -> Bitmap Heap Scan on clicks  ← 2. lee esas páginas de la tabla, en orden físico
       -> Bitmap Index Scan      ← 1. el índice dice en qué páginas están las filas del enlace
```

- Se lee de dentro afuera. `cost` es la estimación del planificador (unidades arbitrarias);
  `actual time` y `rows` son lo que pasó de verdad (`ANALYZE` ejecuta la consulta).
- `Buffers: shared hit=N`: páginas de 8 kB leídas de la caché de Postgres. Es la cifra más
  estable para comparar planes; el tiempo varía entre ejecuciones.
- **Bitmap scan** vs **index scan**: el bitmap primero apunta todas las páginas que necesita y
  luego las lee una vez cada una, en orden. Compensa cuando las filas son bastantes o están
  repartidas.
- **GroupAggregate + Sort** (pocas filas: ordena 30 y agrupa) vs **HashAggregate** (muchas filas:
  agrupa sin ordenar).

## Datos y entorno

| Qué                    | Valor                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Fecha                  | 2026-12-05                                                                               |
| Postgres               | 18.7 (imagen `postgres:18-alpine` de `compose.yaml`), configuración por defecto          |
| Parámetros relevantes  | `shared_buffers` 128MB, `work_mem` 4MB, `random_page_cost` 4, `effective_cache_size` 4GB |
| Generación             | bot de tráfico, semilla 2020: 1 000 enlaces, 100 000 clics, ventana de 30 días           |
| Duración del bot       | unos 6 min 30 s (20:51:58 → 20:58:22 UTC), secuencial                                    |
| Ventana de los clics   | 2026-11-05 00:01 → 2026-12-04 23:59 UTC                                                  |
| Tamaño                 | tabla `clicks` 7 480 kB (935 páginas); índice `clicks_link_code_idx` 912 kB              |
| Otros enlaces en la BD | 3 de desarrollo sin clics                                                                |
| Antes de medir         | `VACUUM ANALYZE links, clicks`                                                           |

Distribución por enlace (pesos 1, 1/2, 1/3… del bot): máximo 13 454, p90 132, **mediana 27**,
mínimo 5; los 10 enlaces más populares suman 39 380 clics (39 %). Es la distribución sesgada que
pide la spec: pocos enlaces con mucho tráfico y muchos con poco.

Enlaces medidos:

- **Típico**: `bot-2020-500`, 30 clics (cerca de la mediana).
- **Popular**: `bot-2020-1`, 13 454 clics (13,5 % de la tabla).

### Reproducirlo

En bash o Git Bash, desde la raíz del repo (el `<` no funciona en PowerShell):

```sh
docker compose up -d db                       # solo Postgres
cp -n .env.example .env                       # si no tienes .env: DATABASE_URL y ADMIN_API_KEY
pnpm install
pnpm --filter @sv-cortito/api db:migrate      # crea las tablas
pnpm --filter @sv-cortito/api bot --seed 2020 --links 1000 --clicks 100000 --days 30
docker compose exec -T db psql -U cortito -d cortito -c "vacuum analyze links, clicks"
docker compose exec -T db psql -U cortito -d cortito -v code=bot-2020-500 < docs/aprendizajes/explain-de-las-estadisticas.sql
docker compose exec -T db psql -U cortito -d cortito -v code=bot-2020-1 < docs/aprendizajes/explain-de-las-estadisticas.sql
# Comparación sin índice y con índice cubriente (transacción con ROLLBACK):
docker compose exec -T db psql -U cortito -d cortito -v code=bot-2020-500 < docs/aprendizajes/explain-comparar-indices.sql
docker compose exec -T db psql -U cortito -d cortito -v code=bot-2020-1 < docs/aprendizajes/explain-comparar-indices.sql
```

- El bot escribe en la BD de `DATABASE_URL` (la local de `.env`) y valida la configuración entera
  de la API, por eso pide también `ADMIN_API_KEY`. Los tests de integración vacían esa misma BD,
  así que hay que medir antes de lanzarlos.
- Si la semilla 2020 ya se usó, el bot termina con «Ya hay tráfico de esta semilla»: empieza de
  cero con `docker compose down -v` (borra la BD local) o usa otra semilla y otros códigos.
- Las horas de los clics dependen del día en que se lanza el bot (ventana de 30 días hacia atrás),
  así que el reparto por hora coincide pero las fechas no. Los recuentos por enlace sí se repiten
  con la misma semilla.
- [`explain-de-las-estadisticas.sql`](explain-de-las-estadisticas.sql) tiene las tres consultas
  con el mismo SQL que genera Drizzle en `countClicks`
  (`apps/api/src/infrastructure/database/postgres-link-repository.ts`), con el código como literal
  en lugar de `$1`. [`explain-comparar-indices.sql`](explain-comparar-indices.sql) hace la
  comparación del final.

No se cambió ningún parámetro del planificador (`enable_*`, `random_page_cost`…): los planes son
los que elige Postgres por sí mismo. Cada consulta se midió una vez, con la caché caliente (todo
`shared hit`, la tabla cabe entera en `shared_buffers`), salvo el índice cubriente de la
comparación: recién creado, sus páginas salen como `read` (leídas fuera de la caché de Postgres).
Repetir la comparación dio los mismos planes y buffers, pero el `Seq Scan` del enlace popular tardó
7,476 ms en vez de 5,645 ms: el tiempo varía entre ejecuciones; los buffers, no.

## Las tres consultas

```sql
-- Por país
select "country", count(*) from "clicks"
where "clicks"."link_code" = $1 group by "clicks"."country";

-- Por dispositivo
select "device", count(*) from "clicks"
where "clicks"."link_code" = $1 group by "clicks"."device";

-- Por hora (UTC)
select extract(hour from "clicks"."clicked_at" at time zone 'UTC')::int, count(*) from "clicks"
where "clicks"."link_code" = $1
group by extract(hour from "clicks"."clicked_at" at time zone 'UTC')::int;
```

## Enlace típico (`bot-2020-500`, 30 clics): usa el índice

Las tres consultas tienen el mismo plan; cambia solo la clave de agrupación. Por país:

```
GroupAggregate  (cost=122.40..122.70 rows=5 width=11) (actual time=0.249..0.252 rows=5.00 loops=1)
  Group Key: country
  Buffers: shared hit=34
  ->  Sort  (cost=122.40..122.48 rows=34 width=3) (actual time=0.242..0.243 rows=30.00 loops=1)
        Sort Key: country
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=34
        ->  Bitmap Heap Scan on clicks  (cost=4.56..121.53 rows=34 width=3) (actual time=0.048..0.189 rows=30.00 loops=1)
              Recheck Cond: ((link_code)::text = 'bot-2020-500'::text)
              Heap Blocks: exact=29
              Buffers: shared hit=31
              ->  Bitmap Index Scan on clicks_link_code_idx  (cost=0.00..4.55 rows=34 width=0) (actual time=0.032..0.033 rows=30.00 loops=1)
                    Index Cond: ((link_code)::text = 'bot-2020-500'::text)
                    Index Searches: 1
                    Buffers: shared hit=2
Planning Time: 1.561 ms
Execution Time: 0.394 ms
```

| Agregación  | Plan                                                         | Grupos | Buffers | Ejecución |
| ----------- | ------------------------------------------------------------ | ------ | ------- | --------- |
| País        | Bitmap Index Scan → Bitmap Heap Scan → Sort → GroupAggregate | 5      | 34      | 0,394 ms  |
| Dispositivo | igual                                                        | 3      | 34      | 0,155 ms  |
| Hora        | igual                                                        | 15     | 34      | 0,176 ms  |

<details>
<summary>Planes de dispositivo y hora del enlace típico</summary>

```
GroupAggregate  (cost=122.40..122.69 rows=4 width=15) (actual time=0.110..0.112 rows=3.00 loops=1)
  Group Key: device
  Buffers: shared hit=34
  ->  Sort  (cost=122.40..122.48 rows=34 width=7) (actual time=0.105..0.107 rows=30.00 loops=1)
        Sort Key: device
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=34
        ->  Bitmap Heap Scan on clicks  (cost=4.56..121.53 rows=34 width=7) (actual time=0.030..0.056 rows=30.00 loops=1)
              Recheck Cond: ((link_code)::text = 'bot-2020-500'::text)
              Heap Blocks: exact=29
              Buffers: shared hit=31
              ->  Bitmap Index Scan on clicks_link_code_idx  (cost=0.00..4.55 rows=34 width=0) (actual time=0.023..0.023 rows=30.00 loops=1)
                    Index Cond: ((link_code)::text = 'bot-2020-500'::text)
                    Index Searches: 1
                    Buffers: shared hit=2
Planning Time: 0.103 ms
Execution Time: 0.155 ms
```

```
GroupAggregate  (cost=122.65..123.50 rows=34 width=12) (actual time=0.106..0.110 rows=15.00 loops=1)
  Group Key: ((EXTRACT(hour FROM (clicked_at AT TIME ZONE 'UTC'::text)))::integer)
  Buffers: shared hit=34
  ->  Sort  (cost=122.65..122.74 rows=34 width=4) (actual time=0.103..0.105 rows=30.00 loops=1)
        Sort Key: ((EXTRACT(hour FROM (clicked_at AT TIME ZONE 'UTC'::text)))::integer)
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=34
        ->  Bitmap Heap Scan on clicks  (cost=4.56..121.79 rows=34 width=4) (actual time=0.050..0.077 rows=30.00 loops=1)
              Recheck Cond: ((link_code)::text = 'bot-2020-500'::text)
              Heap Blocks: exact=29
              Buffers: shared hit=31
              ->  Bitmap Index Scan on clicks_link_code_idx  (cost=0.00..4.55 rows=34 width=0) (actual time=0.019..0.019 rows=30.00 loops=1)
                    Index Cond: ((link_code)::text = 'bot-2020-500'::text)
                    Index Searches: 1
                    Buffers: shared hit=2
Planning Time: 0.118 ms
Execution Time: 0.176 ms
```

</details>

Lo que dice el plan:

- **El índice se usa** (`Bitmap Index Scan on clicks_link_code_idx`): 2 páginas de índice para
  encontrar las 30 filas.
- Las 30 filas están en **29 páginas distintas** (`Heap Blocks: exact=29`). El bot inserta los
  clics en orden cronológico mezclando enlaces, así que las filas de un enlace quedan repartidas
  por la tabla (`pg_stats.correlation` de `link_code` = 0,02, casi nula). Por eso elige bitmap y no
  un index scan simple.
- **Estimación buena**: espera 34 filas y salen 30. `link_code` tiene 997 valores distintos en las
  estadísticas; para los que no están entre los más comunes, reparte el resto a partes iguales.
- El primer `Planning Time` (1,5 ms) es mayor que los siguientes (0,1 ms) porque la conexión carga
  el catálogo la primera vez (`Planning: Buffers: shared hit=118` frente a 8–12).

## Enlace popular (`bot-2020-1`, 13 454 clics): índice, pero toda la tabla

| Agregación  | Plan                                                 | Grupos | Buffers | Ejecución |
| ----------- | ---------------------------------------------------- | ------ | ------- | --------- |
| País        | Bitmap Index Scan → Bitmap Heap Scan → HashAggregate | 5      | 947     | 4,395 ms  |
| Dispositivo | igual                                                | 4      | 947     | 2,967 ms  |
| Hora        | igual (hash de 289 kB)                               | 24     | 947     | 4,639 ms  |

Por hora:

```
HashAggregate  (cost=1443.15..1680.33 rows=13553 width=12) (actual time=4.375..4.392 rows=24.00 loops=1)
  Group Key: (EXTRACT(hour FROM (clicked_at AT TIME ZONE 'UTC'::text)))::integer
  Batches: 1  Memory Usage: 289kB
  Buffers: shared hit=947
  ->  Bitmap Heap Scan on clicks  (cost=169.33..1375.39 rows=13553 width=4) (actual time=0.392..3.381 rows=13454.00 loops=1)
        Recheck Cond: ((link_code)::text = 'bot-2020-1'::text)
        Heap Blocks: exact=935
        Buffers: shared hit=947
        ->  Bitmap Index Scan on clicks_link_code_idx  (cost=0.00..165.94 rows=13553 width=0) (actual time=0.330..0.330 rows=13454.00 loops=1)
              Index Cond: ((link_code)::text = 'bot-2020-1'::text)
              Index Searches: 1
              Buffers: shared hit=12
Planning Time: 0.095 ms
Execution Time: 4.639 ms
```

<details>
<summary>Planes de país y dispositivo del enlace popular</summary>

```
HashAggregate  (cost=1341.51..1341.56 rows=5 width=11) (actual time=4.284..4.286 rows=5.00 loops=1)
  Group Key: country
  Batches: 1  Memory Usage: 32kB
  Buffers: shared hit=947
  ->  Bitmap Heap Scan on clicks  (cost=169.33..1273.74 rows=13553 width=3) (actual time=0.478..2.933 rows=13454.00 loops=1)
        Recheck Cond: ((link_code)::text = 'bot-2020-1'::text)
        Heap Blocks: exact=935
        Buffers: shared hit=947
        ->  Bitmap Index Scan on clicks_link_code_idx  (cost=0.00..165.94 rows=13553 width=0) (actual time=0.412..0.413 rows=13454.00 loops=1)
              Index Cond: ((link_code)::text = 'bot-2020-1'::text)
              Index Searches: 1
              Buffers: shared hit=12
Planning Time: 0.934 ms
Execution Time: 4.395 ms
```

```
HashAggregate  (cost=1341.51..1341.55 rows=4 width=15) (actual time=2.917..2.918 rows=4.00 loops=1)
  Group Key: device
  Batches: 1  Memory Usage: 32kB
  Buffers: shared hit=947
  ->  Bitmap Heap Scan on clicks  (cost=169.33..1273.74 rows=13553 width=7) (actual time=0.386..1.699 rows=13454.00 loops=1)
        Recheck Cond: ((link_code)::text = 'bot-2020-1'::text)
        Heap Blocks: exact=935
        Buffers: shared hit=947
        ->  Bitmap Index Scan on clicks_link_code_idx  (cost=0.00..165.94 rows=13553 width=0) (actual time=0.324..0.324 rows=13454.00 loops=1)
              Index Cond: ((link_code)::text = 'bot-2020-1'::text)
              Index Searches: 1
              Buffers: shared hit=12
Planning Time: 0.080 ms
Execution Time: 2.967 ms
```

</details>

**Por qué el planificador elige este plan:**

- Sabe que el enlace es popular: `bot-2020-1` está el primero en `most_common_vals` con
  frecuencia 0,1355, así que estima 13 553 filas (salen 13 454).
- Con 13 454 filas repartidas por la tabla, hay una fila de este enlace en **cada una de las 935
  páginas** (`Heap Blocks: exact=935`). El bitmap lee cada página una vez y en orden físico; un
  index scan simple iría a la tabla una vez por fila, en el orden del índice, saltando de página
  en página.
- Frente al `Seq Scan` (coste estimado 2 185 en el plan sin índice de la comparación, más abajo),
  el `Bitmap Heap Scan` de país y dispositivo sale más barato (1 274; 1 375 en el de hora, que suma
  el cálculo de `extract`): lee las mismas páginas, pero solo comprueba las filas que el índice
  marca en vez de evaluar el filtro sobre las 100 000.
- Agrupa con **HashAggregate** porque ordenar 13 454 filas para agruparlas en 4–24 grupos costaría
  más. La tabla hash de la hora ocupa 289 kB y las de país y dispositivo 32 kB. La diferencia
  cuadra con las estimaciones de grupos (`rows=13553` en la hora frente a 5 y 4): el planificador no
  sabe que `extract(hour …)` solo da 24 valores. Es la explicación más probable, no comprobada por
  dentro. En cualquier caso cabe de sobra en `work_mem` (4 MB): un solo lote, sin disco.

## Comparación: sin índice y con índice cubriente

Medido con [`explain-comparar-indices.sql`](explain-comparar-indices.sql), dentro de una
transacción que termina en `ROLLBACK`, así que el esquema no cambia. El índice cubriente es
`create index … on clicks (link_code) include (clicked_at, device, country)`. Consulta por país:

| Índice                                                         | Enlace típico                        | Enlace popular                         |
| -------------------------------------------------------------- | ------------------------------------ | -------------------------------------- |
| `(link_code)`, el actual — 912 kB                              | Bitmap, 34 buffers, 0,394 ms         | Bitmap, 947 buffers, 4,395 ms          |
| Ninguno                                                        | Seq Scan, 938 buffers, 4,388 ms      | Seq Scan, 935 buffers, 5,645 ms        |
| `(link_code) INCLUDE (clicked_at, device, country)` — 5 776 kB | Index Only Scan, 4 buffers, 0,143 ms | Index Only Scan, 100 buffers, 2,887 ms |

**Sin índice** cambia el nodo de abajo: `Bitmap Index Scan + Bitmap Heap Scan` pasa a
`Seq Scan … Filter … Rows Removed by Filter: 99970`. Para el enlace típico es leer 935 páginas en
vez de 34 para quedarse con 30 filas: el índice es la diferencia entre O(filas del enlace) y
O(filas de la tabla), y esa distancia crece con cada clic. Para el popular apenas cambia, porque el
bitmap ya leía todas las páginas:

```
HashAggregate  (cost=2252.77..2252.82 rows=5 width=11) (actual time=5.608..5.609 rows=5.00 loops=1)
  Group Key: country
  Batches: 1  Memory Usage: 32kB
  Buffers: shared hit=935
  ->  Seq Scan on clicks  (cost=0.00..2185.00 rows=13553 width=3) (actual time=0.008..4.274 rows=13454.00 loops=1)
        Filter: ((link_code)::text = 'bot-2020-1'::text)
        Rows Removed by Filter: 86546
        Buffers: shared hit=935
Planning Time: 0.067 ms
Execution Time: 5.645 ms
```

**Con el índice cubriente** aparece `Index Only Scan … Heap Fetches: 0`: todas las columnas que
usan las consultas están en el índice, así que no visita la tabla. El popular baja de 947 a 100
buffers y de ~4,4 a ~2,9 ms. **No se adopta**, porque:

- Ocupa **6,3 veces más** (5 776 kB frente a 912 kB; casi lo que la tabla, 7 480 kB) y cada
  redirección escribe esa entrada más grande. La redirección es el camino caliente; las
  estadísticas, no.
- La mejora es de ~1,5 ms en el peor enlace, a este volumen.
- El `Index Only Scan` necesita que el _visibility map_ marque las páginas como visibles para
  todos. Aquí acaba de pasar `VACUUM`. Hipótesis no medida: con clics entrando sin parar, las
  páginas recientes no estarían marcadas hasta el siguiente autovacuum, y esas filas obligarían a
  leer la tabla (`Heap Fetches` > 0), así que la ganancia real sería menor que la medida.

Queda anotado como alternativa descartada en el
[ADR 0008](../adr/0008-tabla-de-clics-junto-al-contador.md), para revisarlo en la v3, cuando haya
pruebas de carga que digan si las estadísticas o las escrituras son el cuello de botella.

## Lo que no se midió

- **Con el parámetro `$1`**: la API manda la consulta parametrizada (sentencia sin nombre de
  `node-postgres`), que Postgres planifica con el valor real, como aquí con el literal. No se
  comprobó con `EXPLAIN (GENERIC_PLAN)` ni con una sentencia preparada con nombre.
- **Caché fría**: todo fue `shared hit`. Con la tabla en disco, la diferencia entre 34 y 938
  páginas pesaría más, no menos.
- **Volúmenes mayores** que 10⁵ clics, ni la latencia de la ruta HTTP completa (eso es la v3, con
  k6).
- **Repeticiones**: cada tiempo es una sola ejecución (la comparación se repitió una vez al
  verificar el script); no hay medias ni percentiles.
- **El índice cubriente con escrituras continuas**: solo se midió justo después de `VACUUM`.
- **La transacción `REPEATABLE READ`** que agrupa las cuatro lecturas en la API: aquí cada consulta
  va suelta.

## Preguntas de entrevista (con respuesta)

1. **«¿Cómo sabes que una consulta usa un índice?»** — `EXPLAIN (ANALYZE, BUFFERS)`: tiene que
   aparecer un nodo `Index Scan`, `Index Only Scan` o `Bitmap Index Scan` con el índice, y los
   buffers deben ser del orden de las filas buscadas, no de la tabla. Aquí: 34 buffers con índice
   frente a 938 sin él.
2. **«El índice existe y el plan lo usa, pero lee toda la tabla. ¿Por qué?»** — Porque el valor
   es muy frecuente (13,5 % de las filas) y sus filas están repartidas por todas las páginas
   (correlación casi nula). El bitmap al menos lee cada página una vez y en orden. Si el valor
   fuera aún más frecuente, el planificador pasaría a `Seq Scan`, y estaría bien.
3. **«¿Qué es un índice cubriente y cuándo no lo pondrías?»** — Un índice que incluye
   (`INCLUDE`) las columnas que la consulta necesita, para responder sin ir a la tabla
   (`Index Only Scan`). No lo pondría si la tabla recibe muchas escrituras y la consulta no es el
   camino crítico: cada fila nueva paga un índice más grande, y con escrituras continuas el
   _visibility map_ no está al día y la ventaja se reduce.
4. **«¿Por qué `Bitmap Heap Scan` y no `Index Scan`?»** — El index scan va a la tabla una vez por
   fila, en el orden del índice: con filas dispersas son lecturas aleatorias repetidas. El bitmap
   junta primero las páginas y las lee una vez cada una en orden físico. Compensa en cuanto hay
   más de unas pocas filas o están dispersas.
5. **«¿Por qué no forzaste el plan con `enable_seqscan = off`?»** — Porque así se mide un plan que
   en producción nunca se ejecutaría. Si el plan sale mal, hay que arreglar la causa (estadísticas,
   índice o consulta), no esconderla. La spec lo prohibía.

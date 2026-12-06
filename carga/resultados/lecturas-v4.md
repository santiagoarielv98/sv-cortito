# Lecturas de la tanda de #33 (2026-12-06, horas en UTC)

Notas tomadas durante la sesión de medición, en el orden en que se hicieron. Fuente de las cifras del
informe `docs/aprendizajes/prueba-de-carga-cola-de-clics.md`. Los valores de k6 salen de los JSON de
esta carpeta (`med`, `p(95)`, `p(99)`, `avg` de `http_req_duration{scenario:medicion}`; `count` de
`http_reqs{scenario:medicion}`; `rps` = `count` / 30; `little` = 50 / `avg`).

- Imagen de la API: config `sha256:f72721ebd3a6…`, la misma en los 10 bloques y en los diagnósticos (commit
  `bf41051`; último commit que toca `apps/`, `compose.yaml` o `Dockerfile`: `5a9647f`).
- Docker 29.7.2 (Docker Desktop), 16 CPU y 16 580 280 320 bytes visibles, WSL2 6.6.87.2; Postgres 18.7;
  Redis 8.12.1; k6 1.3.0.
- Filas al empezar: `links` 11, `clicks` 23, BD 8 182 kB. Stream: `XLEN` 0, `entries-added` 23.
- Cada bloque: `docker compose --env-file carga/<config>.env up --build --detach --wait --force-recreate --no-deps api`,
  `printenv` de las tres variables, `config resetstat` de Redis; al final, `info stats` y `docker compose logs api`
  (líneas de nivel 40/50/60 contadas con grep).
- Sondeo de Redis en paralelo a cada ejecución: `TIME`, `XLEN` y `entries-added` cada 0,2 s. Fin de la publicación =
  primera muestra con el `entries-added` final; vaciado = de esa muestra a la primera con `XLEN` 0.

## Bloque 1 (ronda 1, A = sin-cola)

- printenv `false` / `300` / `0`.
- sin-cola-reparto-1: clics 23 → 57 267 (+57 244 = `checks.passes`). Código 0. `XLEN` 0 y `entries-added` 23 en
  todo el sondeo. p50 32,88 · p95 40,57 · p99 47,78 · avg 33,72 · count 44 326 · rps 1 477,5 · little 1 482,6.
- sin-cola-caliente-1 (con muestreo de `pg_stat_activity`, transacción larga): clics 57 267 → 69 718 (+12 451).
  Código 0. Sondeo sin publicaciones. p50 194,52 · p95 334,52 · p99 350,41 · avg 201,05 · count 7 460 · rps 248,7 ·
  little 248,7. Último `GET /:code` en los logs: 04:45:34.358; muestras 04:45:13.439–04:45:32.975 (40).
- Fin: `keyspace_hits` 70 765, `keyspace_misses` 1 030 (incluye las ~3 lecturas por muestra del sondeo). Logs: 0
  avisos.

## Bloque 2 (ronda 1, B = con-cola)

- printenv `true` / `300` / `0`; `XLEN` 0.
- con-cola-reparto-1: clics 69 718 → 490 741 (+421 023 = `checks.passes`). Código 0. p50 4,33 · p95 6,03 · p99 7,18 ·
  avg 4,51 · count 326 834 · rps 10 894,5 · little 11 077,9. Publicados 421 023. Fin de la publicación 04:47:43.911,
  `XLEN` 395 198. El sondeo de 0,2 s duró 90 s y no llegó a 0 (04:48:34, `XLEN` 252 998); un segundo sondeo cada 1 s
  vio 898 a las 04:50:02.138 y 0 a las 04:50:03.459: vaciado 139,5 s (entre 138,2 y 139,5). Lectura manual del
  agente justo al acabar k6: 375 398.
- con-cola-caliente-1 (con muestreo de `pg_stat_activity`, transacción larga): clics 490 741 → 891 287 (+400 546).
  Código 0. p50 4,35 · p95 6,99 · p99 8,68 · avg 4,77 · count 309 192 · rps 10 306,4 · little 10 471,3. Fin de la
  publicación 04:51:29.707, `XLEN` 214 145; 0 a las 04:51:54.154: 24,45 s. Muestras 04:51:08.654–04:51:28.186.
- Fin: `keyspace_hits` 868 001, `keyspace_misses` 1 039, `expired_keys` 2 001, `total_forks` 13 (reescrituras del
  AOF). Logs: 0 avisos. El sondeo de 1 s siguió vivo hasta ~05:18 (una lectura por segundo).

## Bloque 3 (ronda 2, B)

- printenv `true` / `300` / `0`; `XLEN` 0; clics al empezar 891 287 (la lectura anterior, no se releyó).
- con-cola-reparto-2: clics → 1 304 008 (+412 721). Código 0. p50 4,43 · p95 6,16 · p99 7,40 · avg 4,61 · count
  319 384 · rps 10 646,1 · little 10 823,2. Fin 04:56:21.463, `XLEN` 387 091; 0 a las 04:58:39.131: 137,67 s.
- con-cola-caliente-2: clics 1 304 008 → 1 691 227 (+387 219). Código 0. p50 4,56 · p95 7,27 · p99 8,84 · avg 4,97 ·
  count 296 666 · rps 9 888,9 · little 10 040,6. Fin 05:00:31.422, `XLEN` 193 118; 0 a las 05:00:53.466: 22,04 s.
- Fin: hits 847 694, misses 1 032, forks 13. Logs: 0 avisos.

## Bloque 4 (ronda 2, A)

- printenv `false` / `300` / `0`.
- sin-cola-reparto-2: clics 1 691 227 → 1 754 992 (+63 765). Código 0. p50 29,77 · p95 40,65 · p99 46,14 · avg 30,94 ·
  count 48 302 · rps 1 610,1 · little 1 615,5. Sondeo sin publicaciones.
- sin-cola-caliente-2: clics → 1 775 258 (+20 266). Código 0. p50 98,06 · p95 130,13 · p99 154,70 · avg 98,73 · count
  15 178 · rps 505,9 · little 506,4. Sondeo sin publicaciones.
- Fin: hits 84 748, misses 1 033. Logs: 0 avisos.

## Bloque 5 (ronda 3, A)

- sin-cola-reparto-3: clics 1 775 258 → 1 833 619 (+58 361). Código 0. p50 31,86 · p95 46,03 · p99 57,37 · avg 33,60 ·
  count 44 468 · rps 1 482,3 · little 1 487,7. Sondeo: 300/300 muestras con `XLEN` 0 y sin publicar.
- sin-cola-caliente-3: clics → 1 854 536 (+20 917). Código 0. p50 95,99 · p95 117,87 · p99 136,76 · avg 95,09 · count
  15 764 · rps 525,5 · little 525,8. Sondeo limpio.
- Fin: hits 79 954, misses 1 026. Logs: 0 avisos.

## Bloque 6 (ronda 3, B)

- con-cola-reparto-3: clics 1 854 536 → 2 308 628 (+454 092). Código 0. p50 4,04 · p95 5,88 · p99 7,44 · avg 4,24 ·
  count 347 665 · rps 11 588,8 · little 11 792,3. Fin 05:09:30.115, `XLEN` 425 466; 0 a las 05:12:00.416: 150,3 s.
- con-cola-caliente-3: clics → 2 728 466 (+419 838). Código 0. p50 4,17 · p95 7,02 · p99 9,23 · avg 4,57 · count
  322 516 · rps 10 750,5 · little 10 923,3. Fin 05:13:38.852, `XLEN` 214 237; 0 a las 05:14:02.499: 23,65 s.
- Fin: hits 924 513, misses 1 037, forks 15. Logs: 0 avisos.

## Bloque 7 (ronda 4, B)

- con-cola-reparto-4: clics 2 728 466 → 3 182 988 (+454 522). Código 0. p50 4,03 · p95 5,56 · p99 6,57 · avg 4,17 ·
  count 353 055 · rps 11 768,5 · little 11 979,0. Fin 05:17:38.802, `XLEN` 426 384; 0 a las 05:20:08.495: 149,69 s.
- con-cola-caliente-4: clics → 3 603 758 (+420 770). Código 0. p50 4,12 · p95 6,74 · p99 8,33 · avg 4,49 · count
  328 290 · rps 10 943,0 · little 11 120,9. Fin 05:21:47.471, `XLEN` 216 269; 0 a las 05:22:11.719: 24,25 s.
- Fin: hits 925 519, misses 1 059, forks 15. Logs: 0 avisos.

## Bloque 8 (ronda 4, A)

- sin-cola-reparto-4: clics 3 603 758 → 3 674 178 (+70 420). Código 0. p50 26,95 · p95 30,90 · p99 33,98 · avg 27,40 ·
  count 54 564 · rps 1 818,8 · little 1 824,4. Sondeo limpio.
- sin-cola-caliente-4: clics → 3 695 893 (+21 715). Código 0. p50 92,94 · p95 113,18 · p99 127,48 · avg 91,14 · count
  16 439 · rps 548,0 · little 548,6. Sondeo limpio.
- Fin: hits 92 710, misses 1 027. Logs: 0 avisos.

## Bloque 9 (ronda 5, A)

- sin-cola-reparto-5: clics 3 695 893 → 3 762 027 (+66 134). Código 0. p50 28,35 · p95 34,05 · p99 37,11 · avg 28,91 ·
  count 51 694 · rps 1 723,1 · little 1 729,2. Sondeo limpio.
- sin-cola-caliente-5: clics → 3 784 168 (+22 141). Código 0. p50 91,19 · p95 111,65 · p99 124,45 · avg 89,46 · count
  16 754 · rps 558,5 · little 558,9. Sondeo limpio.
- Fin: hits 88 845, misses 1 032. Logs: 0 avisos.

## Bloque 10 (ronda 5, B)

- con-cola-reparto-5: clics 3 784 168 → 4 253 951 (+469 783). Código 0. p50 3,94 · p95 5,40 · p99 6,40 · avg 4,07 ·
  count 361 734 · rps 12 057,8 · little 12 272,6. Fin 05:29:55.666, `XLEN` 440 259; 0 a las 05:32:28.566: 152,9 s.
- con-cola-caliente-5: clics → 4 692 624 (+438 673). Código 0. p50 4,02 · p95 6,51 · p99 7,97 · avg 4,39 · count
  335 869 · rps 11 195,6 · little 11 382,1. Fin 05:34:05.366, `XLEN` 230 872; 0 a las 05:34:31.218: 25,85 s.
- Fin: hits 960 288, misses 1 032, forks 15. Logs: 0 avisos.
- Al acabar las 20: `links` 10 021, `clicks` 4 692 624 (4 692 601 nuevos = suma de `checks.passes` de los 20 JSON),
  BD 667 MB.

## Bot HTTP con la cola (misma API del bloque 10)

- clics-cola-1 (10 000 visitas, 20 VU): código 0, todos los umbrales. Visitas en 1,4 s. «Clics cuadrados en 4726 ms
  (5 consulta(s)) y confirmados 5 s después: 10000 contados de 10000 esperados.» (05:37:23). 10 301/10 301
  comprobaciones. Clics 4 692 624 → 4 702 624. `XLEN` 0. Logs de los 3 últimos minutos: 0 avisos.
- clics-cola-redis-parado-1 (`-e VISITAS=100000`, 20 VU): lanzado en segundo plano; `TIME` de Redis 1796535471.066814
  con `XLEN` 16 213 (visitas en marcha); `docker compose stop redis`; `docker compose start redis`; `TIME`
  1796535480.529397 con `XLEN` 50 604. La barra de k6 baja de ~8 000 a ~1 300–1 400 visitas por segundo entre los
  5,9 s y los 9,9 s. Visitas en 16,1 s. Código 0, todos los umbrales: «Clics cuadrados en 30605 ms (28 consulta(s)) y
  confirmados 5 s después: 100000 contados de 100000 esperados.» (05:38:40). 100 301/100 301 comprobaciones,
  `http_req_failed` 0 de 103 000. Clics 4 702 624 → 4 802 624. `XLEN` 0.
  `entries-added` 4 382 902 al acabar; antes de esta ejecución, 4 289 210 calculado (4 279 210 tras la tanda +
  10 000 del bot anterior, que no se leyó): 93 692 publicadas y 6 308 escritas directo en Postgres.
  Avisos (5, todos en el milisegundo 1796535473929–935): «redis unavailable…» del cliente principal y del
  `click-consumer`, «click queue consumer failing…», «link cache failing…» y **un** «click queue failing, clicks are
  written directly to postgres» (el fallo abierto, uno por racha).

## Diagnósticos posteriores (decididos después de ver los datos; no cuentan en la tabla)

- diagnostico-pg-sin-cola-caliente (sin-cola, API recreada; mismo muestreo de la ronda 1, transacción larga): clics
  4 802 624 → 4 814 633 (+12 009). Código 0. p50 212,89 · p95 333,85 · p99 380,65 · rps 228,8. Último GET 05:41:01.332;
  muestras 05:40:38.237–05:40:57.772.
- diagnostico-pg-sin-cola-caliente-2 (misma API; muestreo con `COMMIT` entre muestras): clics → 4 836 589 (+21 956).
  Código 0. p50 90,79 · p95 118,78 · p99 138,09 · rps 545,8. Último GET 05:42:08.645; muestras
  05:41:46.017–05:42:05.556; 40 `backend_xmin` distintos del muestreador.

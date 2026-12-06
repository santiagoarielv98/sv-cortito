# Prueba de carga de la redirección

Script de [k6](https://grafana.com/docs/k6/latest/) que mide `GET /:code` contra la app de
`docker compose`. k6 no se instala: corre en el servicio `k6` de `compose.yaml` (perfil `carga`,
versión fijada), que monta esta carpeta en `/carga`. Método y resultados en `docs/aprendizajes/`.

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
válida. Los tres ficheros de esta carpeta fijan el límite explícitamente.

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
eligen la configuración sin editar `compose.yaml`; los dos ponen `RATE_LIMIT_PER_MINUTE=0`.
`--env-file` sustituye al `.env` de la raíz para la interpolación de `compose.yaml`, y las únicas
variables que interpola son `LINK_CACHE_TTL_SECONDS` y `RATE_LIMIT_PER_MINUTE`: por eso solo
cambian el TTL y el límite.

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

Las variables de la shell tienen prioridad sobre `--env-file`: si tienes `RATE_LIMIT_PER_MINUTE` o
`LINK_CACHE_TTL_SECONDS` exportadas, ganan ellas. Antes de levantar cualquier configuración,
comprueba que el límite y el TTL son los esperados con
`docker compose --env-file carga/<fichero>.env config api` (mira `RATE_LIMIT_PER_MINUTE` y
`LINK_CACHE_TTL_SECONDS` en `environment`).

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

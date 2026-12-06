# ADR 0003: Contador atómico de clics en la fila del enlace

- Fecha: 2026-11-29
- Estado: Aceptada; revisada por [ADR 0008](0008-tabla-de-clics-junto-al-contador.md) (tabla de
  clics junto al contador); revisada el 2026-12-05 tras la prueba de carga de la v3, sin cambios
  (ver «Revisión» al final), y en la v4 con las esperas medidas (ver «Revisión v4»)

## Contexto

La v1 solo necesita el total de clics por enlace. Muchas redirecciones del mismo enlace pueden
llegar a la vez, y no se puede perder ninguna. También hay que garantizar que un código (generado
o alias) no se repita aunque dos altas lleguen a la vez, y listar los enlaces del más reciente al
más antiguo. Explicación en `docs/aprendizajes/indices-y-escrituras-concurrentes.md`.

## Decisión

Una tabla `links` con el código como **clave primaria**, una columna `clicks` que se incrementa
con **una sola sentencia atómica** y un **índice por `created_at` descendente**.

- Alta: `INSERT … ON CONFLICT (code) DO NOTHING RETURNING code`. Si no devuelve fila, el código
  estaba cogido. La BD decide; no hay «comprobar y luego insertar».
- Clic: `UPDATE links SET clicks = clicks + 1 WHERE code = $1`. Postgres bloquea la fila durante
  la actualización, así que las sumas simultáneas se encadenan sin perderse.
- Listado: `ORDER BY created_at DESC LIMIT 100`, servido por el índice.
- Migraciones con Drizzle (`apps/api/drizzle/`), aplicadas por `pnpm db:migrate` antes de
  arrancar la API.

## Alternativas consideradas

- **Leer, sumar en Node y escribir**: dos peticiones simultáneas leen 5 y ambas escriben 6: se
  pierde un clic (_lost update_). El test de 100 clics simultáneos lo demuestra.
- **Una fila por clic (tabla `clicks`)**: la necesitaré en la v2 para analíticas por país y
  dispositivo, pero en la v1 no aporta nada y multiplica las filas. Se añadirá entonces.
- **Comprobar si el código existe y luego insertar**: dos altas pueden comprobar a la vez, ver
  «libre» y la segunda fallaría con un error no controlado. `ON CONFLICT` lo resuelve en la BD.
- **Ejecutar las migraciones al arrancar `main.ts`**: con varias instancias arrancando a la vez
  competirían. Un paso separado es más explícito.

## Consecuencias

- Positivas: conteo exacto con concurrencia; unicidad garantizada por la BD; listado indexado.
- Negativas / lo que aceptamos: todos los clics de un enlace popular compiten por la misma fila
  (contención). Es el cuello de botella que se medirá en la v3 y que la v4 (eventos) eliminará.
- Cuándo revisarla: en la v2 (añadir la tabla de clics) o si la prueba de carga de la v3 muestra
  esperas por bloqueo de fila.

## Revisión 2026-12-05: prueba de carga de la v3 (#22 y #24)

**La decisión no cambia.** Lo que dicen las mediciones
([informe](../aprendizajes/prueba-de-carga-y-percentiles.md#informe-sin-caché-contra-con-caché-24)):

- Las esperas por bloqueo de fila **siguen sin medirse**: ninguna de las dos tandas muestreó
  `pg_stat_activity` ni `pg_locks` durante la carga. La única consulta a `pg_stat_activity` se hizo
  en reposo, al investigar una ejecución perturbada, y no mostró esperas.
- Con todas las visitas al mismo enlace, la redirección rinde unas 3,4–3,6 veces menos que con
  1 000 enlaces, en las dos configuraciones (mediana de req/s: 398,6 frente a 1 453,9 sin caché;
  457,4 frente a 1 569,3 con caché). Es **compatible** con la contención en la fila del contador,
  pero **no la demuestra**.
- Como la condición de revisión («si muestra esperas por bloqueo de fila») no se cumple ni se
  descarta, la decisión se mantiene. Quitar la escritura de la ruta de la redirección sigue siendo
  el plan de la v4 (eventos); medir las esperas durante el escenario `caliente` queda propuesto en
  el informe.

## Revisión v4: esperas medidas y cola de clics (#33)

**La decisión se mantiene** (contador en la fila, suma atómica en Postgres). Lo que dicen las cifras
([informe](../aprendizajes/prueba-de-carga-cola-de-clics.md#dónde-espera-postgres)):

- **Las esperas por bloqueo de fila ya se han visto.** Con todas las visitas al mismo enlace y sin la
  cola, un muestreo de `pg_stat_activity` (40 muestras en 20 s, con `COMMIT` entre muestras) encontró
  de media **7,4 de las ~10 conexiones del pool esperando `Lock` / `transactionid`**: esperan a que otra
  transacción termine y suelte la fila del enlace. Es la contención que esta decisión aceptó. Matiz: es
  una ejecución de diagnóstico posterior al protocolo; el muestreo de la ronda 1 se hizo en una
  transacción larga que frenó a la mitad la ejecución que medía y cambió las esperas (sobre todo
  `LWLock` `MultiXactOffsetSLRU`).
- **La condición de revisión («si la prueba muestra esperas por bloqueo de fila») se cumple, y la
  respuesta ya existe: la cola de clics** ([ADR 0012](0012-clics-por-eventos-con-redis-streams.md)). Con
  ella, la redirección no toca la fila y el consumidor suma una vez por enlace y lote; en el mismo
  escenario, Postgres no mostró ninguna espera de bloqueo y el p95 de la redirección bajó de 117,87 a
  6,99 ms (medianas de 5 rondas, rangos sin solapar).
- **Sin la cola** (por defecto, y siempre en Render) la contención sigue: el enlace caliente rinde unas
  3 veces menos que el reparto (525,5 frente a 1 610,1 peticiones por segundo). Cambiar el contador
  (por ejemplo, repartirlo en varias filas por enlace) no hace falta mientras la cola resuelva el caso
  que se mide; se revisaría si la demo pública tuviera tráfico concentrado y no pudiera usar la cola.

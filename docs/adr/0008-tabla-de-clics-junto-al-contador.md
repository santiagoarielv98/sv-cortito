# ADR 0008: Tabla de clics junto al contador

- Fecha: 2026-12-05
- Estado: Aceptada; revisada en la v4 (id de evento y lotes, #28; escritura por lotes con carga, #33)
- Revisa: [ADR 0003](0003-contador-atomico-de-clics-e-indices.md), que ya anunciaba esta tabla para
  la v2

## Contexto

La v2 promete analíticas por país, dispositivo y hora (spec `docs/specs/v2.md`). Con el contador
`clicks` de la v1 solo se sabe cuántas veces se abrió un enlace, no cuándo ni desde qué. Hace
falta guardar cada clic, sin convertir la visita en un dato personal, y sin que el total y el
detalle se desincronicen cuando llegan muchas redirecciones a la vez. Explicación de la
transacción en `docs/aprendizajes/transaccion-contador-y-fila-de-clic.md`.

## Decisión

**Una tabla `clicks` con una fila por redirección contada, escrita en la misma transacción que
el `UPDATE` del contador, que se mantiene.**

- Columnas: `id bigint generated always as identity`, `link_code` (clave ajena a `links`),
  `clicked_at timestamptz`, `device text` con `CHECK` sobre `desktop | mobile | tablet | other` y
  `country char(2)` nulo (ISO 3166-1 alfa-2). Índice `clicks_link_code_idx` por el código: las
  estadísticas siempre filtran por enlace.
- El puerto `LinkRepository` cambia `incrementClicks(code)` por `recordClick(click)`. Postgres
  hace `UPDATE links SET clicks = clicks + 1` e `INSERT INTO clicks` dentro de
  `db.transaction`: o se guardan los dos o ninguno. El repositorio en memoria hace lo mismo.
- El dispositivo lo decide `classifyDevice` (dominio) con reglas explícitas sobre el
  `User-Agent`; los rastreadores y las vistas previas de enlaces caen en `other`. Sin librerías.
- El país de las visitas reales es `null` en la v2 (decidido en la spec, #21). Solo el bot de
  tráfico aporta país.
- **Se mantiene el contador** `clicks`: el listado lo sigue leyendo de la fila del enlace, y
  contar filas de `clicks` por enlace en cada listado sería más caro cuanto más tráfico haya.
  Además conserva los clics anteriores a la v2, que no tienen fila.
- **No se guarda la IP ni el `User-Agent` completo**: con la IP (o con un `User-Agent` raro) una
  visita puede identificar a una persona. Para las analíticas basta con la categoría del
  dispositivo, y un dato que no se guarda no se puede filtrar ni hay que justificarlo.
- `device` como `text` + `CHECK` en vez de `pgEnum`: añadir una categoría es cambiar una
  restricción, no un `ALTER TYPE`, y la lista sale de la misma constante del dominio
  (`DEVICE_TYPES`).

## Alternativas consideradas

- **Quitar el contador y contar filas**: una sola fuente de verdad, pero el listado haría un
  `count(*)` por enlace y los clics de la v1 desaparecerían.
- **Escribir el contador y la fila sin transacción**: si el `INSERT` falla después del `UPDATE`,
  el total sube y el desglose no; con concurrencia ya no cuadrarían. El test «si la fila del clic
  no se puede guardar, el contador no cambia» lo comprueba.
- **Una sola sentencia con CTE** (`WITH u AS (UPDATE … RETURNING code) INSERT … SELECT … FROM u`):
  también es atómica y ahorra viajes a la BD, pero se lee peor que dos sentencias dentro de una
  transacción explícita. Se puede revisar si la v3 mide que esos viajes importan.
- **Guardar el `User-Agent` completo y clasificar al leer**: permitiría reclasificar, pero guarda
  un dato que puede identificar al visitante.
- **Librería de análisis de `User-Agent`**: más precisa, pero es una dependencia nueva para cuatro
  categorías.
- **Índice cubriente `(link_code) INCLUDE (clicked_at, device, country)`** (medido en #20): las
  estadísticas no tocarían la tabla (`Index Only Scan`), y el enlace más popular baja de 947 a 100
  páginas leídas, pero el índice ocupa 6,3 veces más y lo pagaría cada redirección
  (sin medir; lo dirá k6 en la v3). Se mantiene
  `(link_code)`; se revisa en la v3 con las pruebas de carga
  ([nota](../aprendizajes/explain-de-las-agregaciones.md)).

## Consecuencias

- Positivas: total y desglose cuadran con concurrencia (test de 100 redirecciones simultáneas →
  contador 100 y 100 filas); la visita no guarda datos personales; el esquema muestra a simple
  vista qué se guarda.
- Negativas / lo que aceptamos:
  - Cada redirección hace dos escrituras y una transacción: algo más de latencia y una fila más
    por clic. La tabla crece con el tráfico.
  - El contador y las filas pueden diferir en los enlaces con clics de la v1: esa diferencia son
    los «clics sin detalle».
  - **Limitación conocida**: desde iPadOS 13, Safari en iPad envía el mismo `User-Agent` que
    Safari en macOS, así que esos iPad se clasifican como `desktop`. Distinguirlos exigiría
    JavaScript en el navegador (pantalla táctil), y la redirección es un 302 sin página.
  - Las reglas del clasificador son heurísticas: un navegador raro puede caer en `other`.
- Cuándo revisarla: si la prueba de carga de la v3 muestra que la transacción es el cuello de
  botella, o en la v4, cuando los clics vayan por eventos.

## Revisión v4: id de evento y registro en lotes (#28)

**La decisión se mantiene** (tabla de clics, contador, una transacción, nada de IP ni
`User-Agent`). Cambia cómo se escribe, para preparar la cola de clics de la v4 (spec
`docs/specs/v4.md`; la decisión de la cola irá en el ADR 0012):

- **Columna `event_id uuid` nula con índice único `clicks_event_id_idx`** (migración
  `0002_add_click_event_id`). Cada clic lleva un id que genera el caso de uso de la redirección
  en el momento de la visita (`generateEventId`, `crypto.randomUUID` en `main.ts`). Es nula porque
  las filas anteriores no tienen id, y Postgres admite varios nulos en un índice único.
- **Por qué**: una cola que entrega «al menos una vez» puede escribir el mismo clic dos veces
  (reintento tras un fallo, consumidor caído antes de confirmar, timeout ambiguo del productor).
  Con un id que nace en la visita, `INSERT … ON CONFLICT (event_id) DO NOTHING` ignora la
  repetición y el clic cuenta una vez. El id de la entrada de Redis no sirve: nace en Redis y la
  escritura directa del fallo abierto no lo tendría.
- **El puerto cambia `recordClick(click)` por `recordClicks(clicks)`**: un lote en una
  transacción. Inserta las filas ordenadas por `event_id`, suma a cada enlace solo las filas
  insertadas de verdad (`RETURNING`) con un `UPDATE … SET clicks = clicks + n` por enlace, en orden
  de código. Los dos órdenes fijos evitan que dos lotes simultáneos se interbloqueen. La redirección
  llama con un lote de uno; el consumidor de la cola, con lotes de hasta 100.
- **Se mantiene la garantía original**: si falla una sentencia, no queda nada del lote (ni filas ni
  contador). Lo comprueban los tests de integración del repositorio.
- **Sigue sin guardarse IP ni `User-Agent`**: el id de evento es aleatorio y no dice nada del
  visitante.
- Descartado: una tabla aparte de eventos procesados (otra escritura por clic para lo mismo que
  hace el índice único) y deduplicar en Redis (se perdería si Redis pierde sus datos).

## Revisión v4: escritura por lotes medida con carga (#33)

**La decisión se mantiene.** Lo que dicen las cifras
([informe](../aprendizajes/prueba-de-carga-cola-de-clics.md#atraso-y-ritmo-sostenido)):

- **Sin perder la garantía**: en las 20 ejecuciones de carga (4 692 601 clics) y en el bot HTTP con
  Redis parado a mitad (100 000 visitas, 6 308 escritas directo y el resto por la cola), las filas de
  `clicks` y el contador cuadraron exactamente con las visitas. Ningún evento repetido sumó dos veces.
- **Es coherente con que el lote quite la contención del enlace caliente**: con la cola, el consumidor
  vacía ~8 800–9 100 eventos por segundo de un solo enlace (un `INSERT` y un `UPDATE` por lote de 100).
  No se midió aparte qué parte se debe al lote y qué parte a que solo escribe una conexión.
- **Pero con muchos enlaces distintos el lote rinde tres veces menos**: ~2 800–2 900 eventos por segundo
  con 1 000 enlaces. Explicación probable, no medida: un lote de 100 eventos de enlaces distintos hace
  hasta 100 `UPDATE`, uno por enlace y en serie dentro de la transacción. Durante la carga, además, el
  consumidor comparte proceso con la redirección y escribe mucho menos (~650 eventos por segundo en
  `reparto`), así que el stream acumula atraso: ~2,5 minutos tras 40 s de carga máxima.
- **Propuesta, sin decidir ni implementar**: sumar todos los enlaces del lote con un solo
  `UPDATE links … FROM (VALUES …)` y medir el vaciado de `reparto`. Es la alternativa «una sentencia»
  que este ADR ya dejaba abierta «si la v3 mide que esos viajes importan». Mantiene la atomicidad, pero
  **no garantiza por sí sola el orden de los bloqueos**: el orden en que el `UPDATE` bloquea las filas
  depende del plan, no del orden de `VALUES`. Para conservar la protección contra interbloqueos habría
  que bloquear antes, en la misma transacción, con
  `SELECT code FROM links WHERE code = ANY($1) ORDER BY code FOR NO KEY UPDATE`, o aceptar que el
  orden solo está garantizado con un único consumidor (la escritura directa del fallo abierto y la
  redirección sin cola también escriben). Si se implementa, el test de integración del lote en un
  sentido y en el contrario (`postgres-link-repository.integration.test.ts`) tiene que seguir en verde.
- **El índice cubriente** sigue sin medirse con carga: esta tanda no lo comparó.

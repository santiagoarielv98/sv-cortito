# Niveles de aislamiento: leer las estadísticas en una sola foto

> 2026-12-05 · v2 · decisión en la [spec v2](../specs/v2.md) (apartado «Estadísticas»), sin ADR

## En pocas palabras

`GET /api/links/{code}/stats` hace **cuatro lecturas**: el contador del enlace y tres
agregaciones (por país, por dispositivo y por hora). Si entre una lectura y otra entra un clic,
cada una vería un estado distinto de la base de datos y los números no cuadrarían. Leyéndolas
dentro de una transacción `REPEATABLE READ`, las cuatro ven **la misma foto** (snapshot), aunque
siga habiendo clics mientras tanto.

Y la hora se agrupa con `AT TIME ZONE 'UTC'` para que no dependa de la zona horaria configurada
en la conexión.

## Qué es una foto (snapshot)

Postgres no bloquea a quien lee: cada consulta ve una **foto** de los datos confirmados en un
instante, y los cambios que se confirmen después no aparecen en ella (MVCC: cada fila guarda qué
transacción la creó y quién la ve). El nivel de aislamiento decide **cuándo se hace la foto**:

| Nivel                          | Foto                                                            |
| ------------------------------ | --------------------------------------------------------------- |
| `READ COMMITTED` (por defecto) | Una nueva **por sentencia**                                     |
| `REPEATABLE READ`              | Una **por transacción**, en su primera sentencia                |
| `SERIALIZABLE`                 | Como `REPEATABLE READ` + detecta conflictos entre transacciones |

Analogía: `READ COMMITTED` es mirar el marcador de un partido cuatro veces durante el juego;
`REPEATABLE READ` es hacerle una foto al marcador y leer los cuatro datos de la foto.

## Por qué `READ COMMITTED` no basta aquí

El panel calcula los «clics sin detalle» como `totalClicks − suma del desglose` (son los clics de
la v1, que solo sumaban al contador). Con una foto por sentencia:

```
stats (READ COMMITTED)                    redirección
SELECT clicks FROM links      → 5
                                          BEGIN; clicks + 1; INSERT fila; COMMIT
SELECT country, count(*) …    → suma 6
resultado: sin detalle = 5 − 6 = −1  ✘
```

Con `REPEATABLE READ` el `SELECT` por país usa la misma foto que el del contador: ve 5 filas, no 6. El clic nuevo saldrá en la siguiente consulta, pero nunca a medias. Además, las tres
agregaciones suman lo mismo entre sí.

Cambiar el orden (agregaciones primero, contador después) no lo arregla: el error pasaría a ser un
«clic sin detalle» de más, positivo pero falso.

En el código: `countClicks` en
[`postgres-link-repository.ts`](../../apps/api/src/infrastructure/database/postgres-link-repository.ts)
pasa `{ isolationLevel: 'repeatable read', accessMode: 'read only' }` a `db.transaction`, y
Drizzle abre `BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY` en una sola conexión del pool.

## Por qué no necesita reintentos

En `REPEATABLE READ`, Postgres aborta una transacción con un error de serialización
(`could not serialize access due to concurrent update`) cuando intenta **modificar o bloquear**
una fila que otra transacción cambió después de su foto. La de estadísticas es `READ ONLY`: no
escribe ni bloquea nada, así que ese error no puede darse y no hace falta un bucle de reintento.
Una transacción que escribiera en `REPEATABLE READ` o `SERIALIZABLE` sí lo necesitaría.

`READ ONLY` además lo hace explícito: si alguien añade un `UPDATE` dentro, Postgres lo rechaza.

## La hora en UTC: `AT TIME ZONE 'UTC'`

`clicked_at` es `timestamptz`: guarda un instante absoluto. Pero `extract(hour from …)` sobre un
`timestamptz` devuelve la hora **en la zona horaria de la sesión** (el ajuste `TimeZone` de la
conexión). El mismo clic a las 01:30 UTC sería la hora 1 en un servidor en UTC y la 22 en uno
configurado en Buenos Aires.

`clicked_at AT TIME ZONE 'UTC'` convierte el instante a la hora de reloj de UTC (un `timestamp`
sin zona), y `extract` sobre eso ya no mira la sesión:

```ts
const hour = sql<number>`extract(hour from ${clicks.clickedAt} at time zone 'UTC')::int`;
```

Dos detalles de esa línea:

- **Es `sql` de Drizzle** porque Drizzle no tiene helper para `extract`. No es el motivo de
  revisión del [ADR 0001](../adr/0001-hono-react-postgres-en-monorepo-pnpm.md) («Drizzle impide
  escribir una agregación»): la agregación (`groupBy` + `count()`) sí es de Drizzle; solo la
  expresión de la hora va en SQL.
- **`'UTC'` va literal en el SQL, no como parámetro.** Si fuera `${'UTC'}`, Drizzle lo enviaría
  como `$1` en el `SELECT` y `$2` en el `GROUP BY`; para Postgres serían dos expresiones distintas
  y rechazaría la consulta (la columna del `SELECT` no estaría en el `GROUP BY`).

## Cómo se prueba (y qué no)

- **Hora**: el test de integración «byHour no cambia con otra zona horaria de sesión»
  ([`app.integration.test.ts`](../../apps/api/src/infrastructure/http/app.integration.test.ts))
  abre una conexión con `set time zone 'America/Argentina/Buenos_Aires'`, comprueba con
  `show time zone` que se aplicó y espera exactamente las mismas estadísticas que en UTC.
- **Aislamiento: ningún test lo fija.** Reproducir la carrera exige meter un clic confirmado justo
  entre dos `SELECT` de la misma petición (dos conexiones coordinadas o un gancho en el
  repositorio solo para el test). Se acepta así: el nivel es una opción de una línea a la vista en
  `countClicks`, y la razón queda en este documento y en la spec. Si alguien la quita, los tests
  seguirán en verde.

## Trade-offs (cuándo NO)

- Una foto larga retiene versiones antiguas de filas que `VACUUM` no puede limpiar mientras dure.
  Aquí son cuatro `SELECT` cortos; no metas trabajo lento dentro.
- Alternativa: una sola sentencia con subconsultas o CTE también ve una sola foto, incluso en
  `READ COMMITTED`. Se pagaría con SQL a mano menos legible que cuatro consultas de Drizzle.
- Si el panel tolerase un desfase de un clic (y no mostrara una resta), `READ COMMITTED` bastaría.
- `REPEATABLE READ` no evita todas las anomalías entre transacciones que escriben (por ejemplo, el
  _write skew_); para eso está `SERIALIZABLE`, con reintentos.

## Preguntas de entrevista (con respuesta)

1. **«¿Qué diferencia hay entre `READ COMMITTED` y `REPEATABLE READ` en Postgres?»**: en
   `READ COMMITTED` cada sentencia ve una foto nueva de lo confirmado; en `REPEATABLE READ` toda
   la transacción usa la foto tomada en su primera sentencia, así que leer dos veces da lo mismo.
2. **«¿Por qué una transacción para leer, si no escribes nada?»**: no es por atomicidad sino por
   aislamiento: para que varias lecturas relacionadas vean el mismo estado. Sin ella, un clic
   entre la lectura del contador y la del desglose daría clics sin detalle negativos.
3. **«¿Hay que reintentar las transacciones `REPEATABLE READ`?»**: las que escriben, sí: pueden
   fallar con un error de serialización si otra transacción cambió la misma fila. Una de solo
   lectura no puede tener ese conflicto, así que no.
4. **«¿Qué devuelve `extract(hour from …)` sobre un `timestamptz`?»**: la hora en la zona de la
   sesión, no en UTC. Por eso se convierte antes con `AT TIME ZONE 'UTC'`; si no, el resultado
   cambia según cómo esté configurada la conexión.
5. **«¿Cómo comprobarías que el nivel de aislamiento importa?»**: con dos conexiones: la primera
   abre la transacción y lee el contador; la segunda registra un clic y confirma; la primera lee
   el desglose. En `READ COMMITTED` el desglose incluye el clic nuevo; en `REPEATABLE READ`, no.
   Aquí no está automatizado por su coste (ver «Cómo se prueba»).

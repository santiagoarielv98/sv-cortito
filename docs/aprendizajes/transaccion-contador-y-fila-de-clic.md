# La transacción contador + fila de clic

> 2026-12-05 · v2 · decisión en [ADR 0008](../adr/0008-tabla-de-clics-junto-al-contador.md)

## En pocas palabras

Desde la v2, cada clic escribe en **dos sitios**: suma uno al contador del enlace (`links.clicks`)
y añade una fila en `clicks` con la hora, el dispositivo y el país. Si las dos escrituras van
sueltas y una falla, el total y el desglose dejan de cuadrar. Metiéndolas en **una transacción**,
Postgres garantiza que se guardan las dos o ninguna.

## El problema: dos escrituras que deben ir juntas

```
sin transacción                         con transacción
UPDATE links SET clicks = clicks + 1    BEGIN
  → clicks = 6  ✔                        UPDATE links SET clicks = clicks + 1
INSERT INTO clicks (…)                   INSERT INTO clicks (…)   ✘ falla
  ✘ falla (país mal, BD caída…)         ROLLBACK  → clicks sigue en 5, sin fila
resultado: total 6, filas 5  ✘          resultado: total 5, filas 5  ✔
```

La «A» de ACID (atomicidad) es justo esto: un grupo de sentencias se comporta como una sola.

## Cómo está hecho

```ts
await db.transaction(async (tx) => {
  await tx
    .update(links)
    .set({ clicks: sql`${links.clicks} + 1` })
    .where(eq(links.code, code));
  await tx.insert(clicks).values({ linkCode: code, clickedAt, device, country });
});
```

Drizzle abre `BEGIN` en una conexión del pool, ejecuta las dos sentencias **en esa misma
conexión** y hace `COMMIT`. Si cualquiera lanza un error, hace `ROLLBACK` y el error sube hasta la
ruta (500). Con `pool.query` sueltas no valdría: cada consulta podría ir por una conexión distinta
y una transacción vive dentro de una conexión.

## ¿Y con 100 clics a la vez?

El `UPDATE` bloquea la fila del enlace **hasta el final de la transacción** (no hasta el final de
la sentencia). Las 100 transacciones del mismo enlace se encadenan: cada una suma sobre el valor
que dejó la anterior y añade su fila. Resultado: contador 100 y 100 filas, que es lo que
comprueba el test de integración.

El precio: el bloqueo dura un poco más que en la v1 (ahora incluye el `INSERT`), así que un enlace
muy popular hace más cola. Es la contención que medirá la v3 y que la v4 (eventos) quita.

## Cómo se prueba

- **Atomicidad**: el test «si la fila del clic no se puede guardar, el contador no cambia» manda
  un país de tres letras (la columna es `char(2)`): el `INSERT` falla y el contador sigue en 0.
- **Concurrencia**: 100 redirecciones simultáneas por HTTP contra Postgres real → contador 100 y
  100 filas.

## Trade-offs (cuándo NO)

- Si los dos datos pudieran desincronizarse un rato sin problema (consistencia eventual), una
  cola de eventos escala mejor que una transacción por clic: es el plan de la v4.
- Las transacciones largas retienen bloqueos y conexiones del pool: dentro solo lo imprescindible,
  nada de llamadas HTTP ni trabajo lento.

## Preguntas de entrevista (con respuesta)

1. **«¿Qué garantiza una transacción?»**: ACID. Atomicidad (todo o nada), consistencia (se
   respetan las restricciones), aislamiento (las transacciones concurrentes no se pisan según el
   nivel elegido) y durabilidad (lo confirmado sobrevive a una caída).
2. **«¿Por qué no basta con dos `pool.query` seguidas?»**: porque cada una puede ir por una
   conexión distinta y en modo autocommit; si la segunda falla, la primera ya está confirmada.
3. **«¿Cuánto dura el bloqueo de fila de un `UPDATE`?»**: hasta el `COMMIT` o `ROLLBACK` de la
   transacción, no hasta el final de la sentencia.
4. **«¿Por qué mantener un contador si puedes contar filas?»**: el listado lee un número ya
   calculado en vez de hacer `count(*)` por enlace; a cambio hay que mantener los dos en la misma
   transacción para que cuadren.

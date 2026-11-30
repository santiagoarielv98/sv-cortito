# Índices y escrituras concurrentes

> 2026-11-29 · fase 4 · decisión en [ADR 0003](../adr/0003-contador-atomico-de-clics-e-indices.md)

## En pocas palabras

Cuando dos peticiones tocan el mismo dato a la vez, la lógica «leer → decidir en Node →
escribir» falla, porque entre leer y escribir el dato puede cambiar. La solución es dejar que
**la base de datos haga la operación entera en una sola sentencia**: un índice único para que no
haya códigos repetidos y un `UPDATE … SET clicks = clicks + 1` para que no se pierdan clics.

## El problema: «lost update»

```
petición A              BD (clicks)            petición B
  SELECT clicks ──────►     5     ◄────── SELECT clicks
  (5 + 1 = 6)                                (5 + 1 = 6)
  UPDATE clicks = 6 ──►     6
                            6     ◄────── UPDATE clicks = 6     ← se perdió un clic
```

Con `UPDATE links SET clicks = clicks + 1`, Postgres bloquea la fila mientras suma: B espera a
que termine A y suma sobre 6. Resultado: 7.

El alias repetido es el mismo problema con altas: dos peticiones comprueban «¿existe
`mi-evento`?», las dos ven que no y las dos intentan guardarlo. Con la clave primaria (índice
único) y `INSERT … ON CONFLICT DO NOTHING`, solo una inserción gana; la otra no inserta nada y lo
sabemos porque `RETURNING` no devuelve fila.

## Índices

Un índice es como el índice alfabético de un libro: en vez de leer todas las páginas (recorrer
toda la tabla), vas directo a la entrada. Cuesta espacio y hace algo más lentas las escrituras,
porque cada alta actualiza también el índice.

| Índice                   | Para qué                                                           |
| ------------------------ | ------------------------------------------------------------------ |
| Clave primaria en `code` | Buscar el enlace en cada redirección y garantizar que no se repite |
| `created_at DESC`        | Listar los más recientes sin ordenar toda la tabla                 |

## Trade-offs (cuándo NO)

- No pongas índices «por si acaso»: cada uno ralentiza las escrituras. Solo para consultas reales.
- El contador en la fila concentra todos los clics de un enlace popular en una sola fila: con
  muchísimo tráfico, las sumas hacen cola. Por eso en la v4 los clics irán por eventos.

## Preguntas de entrevista (con respuesta)

1. **«¿Qué es un lost update y cómo lo evitas?»** — Dos transacciones leen el mismo valor, lo
   modifican en la aplicación y la segunda pisa a la primera. Se evita con una actualización
   atómica en la BD (`SET x = x + 1`), con bloqueo explícito (`SELECT … FOR UPDATE`) o con
   control optimista por versión.
2. **«¿Por qué no comprobar antes de insertar si el alias existe?»** — Porque entre comprobar e
   insertar otra petición puede insertarlo (condición de carrera). La unicidad la tiene que
   garantizar un índice único en la BD.
3. **«¿Cuándo NO añadirías un índice?»** — En columnas que no se usan para filtrar ni ordenar, en
   tablas pequeñas o con muchísimas escrituras y pocas lecturas: el coste de mantenerlo supera
   lo que ahorra.
4. **«¿Cómo comprobarías que la consulta usa el índice?»** — Con `EXPLAIN ANALYZE`: debe aparecer
   un `Index Scan` en lugar de un `Seq Scan`.

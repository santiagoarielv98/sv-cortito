# ADR 0002: Códigos aleatorios base62 y redirección temporal 302

- Fecha: 2026-11-29
- Estado: Aceptada

## Contexto

Cada enlace necesita un código corto (`cortito.dev/x7k`) que sea corto, único y difícil de
adivinar: la gente acorta enlaces privados (documentos compartidos «con quien tenga el enlace») y
un código predecible permitiría recorrerlos todos. Además, el producto existe para **contar
clics** y los enlaces pueden **caducar**, así que cada visita tiene que pasar por mi servidor.
Explicación completa en `docs/aprendizajes/diseno-de-la-redireccion.md`.

## Decisión

Códigos **aleatorios de 7 caracteres base62** y redirección **302** sin caché.

- Generación con `crypto` de Node (aleatoriedad criptográfica, no `Math.random`). 62⁷ ≈ 3,5
  billones de combinaciones.
- La unicidad la garantiza un índice `UNIQUE` en la base de datos. Si el código sorteado ya
  existe, se sortea otro, hasta **3 intentos**; si los 3 chocan, es un fallo real y se devuelve
  error 500 (con un millón de enlaces, cada intento choca con probabilidad ~1 entre 3,5 millones).
- **Alias personalizado**: mismo espacio de códigos. Si ya existe, error `409 Conflict` («alias
  repetido»), sin reintentar.
- Redirección: **`302 Found`** con `Location` y `Cache-Control: no-store`.
- Código que nunca existió: **`404`**. Enlace caducado: **`410 Gone`**. Ambos con una página HTML
  sencilla, porque los abre una persona desde el navegador.

## Alternativas consideradas

- **Contador + base62**: sin colisiones, pero los códigos son secuenciales y se pueden recorrer
  (`/1`, `/2`…), y revelan cuántos enlaces hay. Ofuscarlo (Sqids) solo lo disimula.
- **Hash de la URL truncado**: al recortar el hash aparecen colisiones igualmente, y dos personas
  que acortan la misma URL con caducidades distintas compartirían código.
- **301 / 308 (permanentes)**: el navegador cachea la redirección y las visitas siguientes no
  llegan al servidor: se pierden clics y un enlace caducado seguiría funcionando para quien lo
  tenga en caché.
- **307 en vez de 302**: equivalente aquí (abrir un enlace siempre es GET); 302 es el más común y
  el que espera cualquiera que lea el código.
- **404 también para caducados**: más opaco, pero peor para el usuario, que no sabe si escribió
  mal el enlace o si caducó.

## Consecuencias

- Positivas: códigos imposibles de recorrer; todos los clics se cuentan; la caducidad se aplica
  al momento.
- Negativas / lo que aceptamos: cada clic es una petición a mi servidor y una consulta a la base
  de datos (es justo lo que mediré con k6 y aliviaré con Redis en la v3); hay que programar el
  reintento ante colisión; el 410 revela que un código existió.
- Cuándo revisarla: si la tasa de colisiones medida deja de ser despreciable (pasar a 8
  caracteres), o si en la v3 la carga de redirecciones obliga a aceptar algo de caché en el
  navegador.

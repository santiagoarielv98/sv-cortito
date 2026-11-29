# Diseño de la redirección en un acortador

> 2026-11-29 · fase 2 · decisión en [ADR 0002](../adr/0002-codigos-aleatorios-base62-y-redireccion-302.md)

## En pocas palabras

Un acortador hace dos cosas: **inventar un código** para cada enlace y, cuando alguien lo abre,
**responder con una redirección** para que el navegador vaya al destino. El código tiene que ser
corto, único y difícil de adivinar; la redirección tiene que ser **temporal** para que cada
visita pase por el servidor y se pueda contar y caducar.

## 1. Generar el código

Base62 = los 62 caracteres `0-9 a-z A-Z`. Con 7 caracteres hay 62⁷ ≈ 3,5 billones de códigos.

| Estrategia              | A favor                  | En contra                                                       |
| ----------------------- | ------------------------ | --------------------------------------------------------------- |
| Contador → base62       | Nunca colisiona          | Secuencial: se puede recorrer (`/1`, `/2`…) y revela el volumen |
| **Aleatorio** (elegida) | Imposible de adivinar    | Puede repetirse (rara vez): hay que detectarlo y reintentar     |
| Hash de la URL truncado | Misma URL → mismo código | Colisiones al truncar; mezcla enlaces de personas distintas     |

Analogía: el contador es el número de la cola de la carnicería (nunca se repite, pero sabes que
tras el 41 viene el 42); el aleatorio es una matrícula sorteada (no adivinas la siguiente, pero
alguien comprueba que no esté asignada). Falla en que, en la carnicería, adivinar el siguiente
número no abre ninguna puerta; aquí sí.

```
crear enlace
     │
     ▼
sortear 7 caracteres base62 (crypto) ──► INSERT
                                           │
                       ┌───────────────────┴──────────────────┐
                       ▼                                      ▼
                 guardado: listo                 ya existía (índice UNIQUE)
                                                              │
                                              sortear otro (máx. 3 intentos)
```

El **alias personalizado** es el mismo problema sin sorteo: si ya existe → `409 Conflict`.

## 2. Redirigir

El servidor no «lleva» al navegador: responde con un 3xx y una cabecera `Location`, y es el
navegador quien hace la segunda petición.

```
navegador                 cortito.dev                     destino.com
   │  GET /x7k                 │                               │
   │─────────────────────────►│                               │
   │  302  Location: destino  │  (aquí se cuenta el clic)     │
   │◄─────────────────────────│                               │
   │  GET /                                                    │
   │──────────────────────────────────────────────────────────►│
```

|                          | Temporal | Permanente |
| ------------------------ | -------- | ---------- |
| Puede cambiar POST → GET | **302**  | 301        |
| Mantiene el método       | 307      | 308        |

- **Permanente (301/308)**: el navegador la cachea y las siguientes visitas no llegan al
  servidor → clics perdidos y caducidad que no se aplica.
- **Temporal (302/307)**: cada visita pasa por el servidor. Elegido 302 + `Cache-Control:
no-store`. Abrir un enlace siempre es GET, así que 302 y 307 son equivalentes aquí.

## 3. Enlace que no existe o caducó

- `404 Not Found`: nunca existió.
- `410 Gone`: existió y caducó a propósito. Más claro para el usuario; revela que existió (aquí
  da igual).
- Ambos con página HTML: lo abre una persona, no una máquina.

## Trade-offs (cuándo NO)

- No uses aleatorio si el identificador no tiene que ser secreto y quieres orden (facturas
  internas): ahí el contador es más simple.
- No uses 302 si no necesitas contar ni caducar (un redireccionamiento de una web que se mudó de
  dominio): ahí 301/308 ahorra peticiones y ayuda al SEO.
- El 302 cuesta una petición al servidor por clic: es el precio de medir, y lo que la caché de la
  v3 abaratará.

## Preguntas de entrevista (con respuesta)

1. **«¿Por qué no un contador, si nunca colisiona?»** — Porque hace los enlaces recorribles: con
   probar `/1`, `/2`… se ven destinos privados. La colisión del aleatorio se resuelve con un
   índice `UNIQUE` y un reintento; la previsibilidad no tiene arreglo después. El contador vale si
   el id no es secreto.
2. **«¿301 o 302 en un acortador?»** — Si cuento clics o hay caducidad, 302: el 301 se cachea en
   el navegador y las visitas siguientes no llegan al servidor. Si solo quiero redirigir para
   siempre, 301.
3. **«¿Cómo garantizas que el código es único con muchas peticiones a la vez?»** — No comprobando
   antes de insertar (dos peticiones pueden comprobar a la vez y ambas ver «libre»), sino con un
   índice `UNIQUE` en la base de datos: la BD es quien decide y la segunda inserción falla. Ese
   fallo se traduce en reintento (aleatorio) o en `409` (alias). Se prueba en la fase 4.
4. **«¿Cuál es la probabilidad de colisión?»** — Con N enlaces guardados, cada código nuevo choca
   con probabilidad N / 62⁷. Con un millón, ~1 entre 3,5 millones por intento.

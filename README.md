# sv-cortito

Acortador de enlaces con analíticas, al estilo de bit.ly. Un acortador a secas es de tutorial; el
objetivo de este es **medir, optimizar y demostrarlo con números**.

> Estado: v1 en construcción (fase 2: diseño de la redirección decidido; aún sin implementar).

## Qué hace (v1)

- Crea un enlace corto, con alias y caducidad opcionales.
- Redirige con el código HTTP adecuado y cuenta los clics.
- Lista los enlaces con sus clics.

## Cómo funciona la redirección

```
navegador                 cortito.dev                     destino.com
   │  GET /x7k                 │                               │
   │─────────────────────────►│ busca x7k · cuenta el clic    │
   │  302  Location: destino  │                               │
   │◄─────────────────────────│                               │
   │  GET /                                                    │
   │──────────────────────────────────────────────────────────►│
```

- Códigos aleatorios de 7 caracteres base62: imposibles de recorrer; la unicidad la garantiza un
  índice `UNIQUE` y se reintenta si choca.
- `302` (temporal) y sin caché: cada visita pasa por el servidor, así se cuenta y se puede caducar.
- `404` si el código no existe; `410` si caducó.

Por qué así: [ADR 0002](docs/adr/0002-codigos-aleatorios-base62-y-redireccion-302.md) ·
[nota de aprendizaje](docs/aprendizajes/diseno-de-la-redireccion.md).

## Por qué existe

Es mi primer proyecto backend del portfolio: diseño de API, uso de la base de datos y, en las
versiones siguientes, caché y pruebas de carga con resultados medidos.

## Cómo levantarlo

Necesitas Docker. Un solo comando levanta la base de datos y la API:

```sh
docker compose up --build
curl http://localhost:3000/health   # {"status":"ok","database":"up"}
```

Para desarrollar (Node 24 y pnpm):

```sh
docker compose up -d db   # solo Postgres
cp .env.example .env
pnpm install
pnpm dev                  # API en http://localhost:3000, se recarga al guardar
pnpm check                # tipos, lint, formato y tests unitarios
pnpm test:integration     # tests contra el Postgres de docker compose
```

## Documentación

- [Roadmap y plan de la v1](docs/roadmap.md)
- [Decisiones (ADR)](docs/adr/)

## Cómo lo construí

Pendiente: se completa al publicar la v1 (incluye cómo usé IA, `../docs/decisiones/0002`).

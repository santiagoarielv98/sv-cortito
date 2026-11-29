# ADR 0001: Hono + React + PostgreSQL en un monorepo pnpm

- Fecha: 2026-11-29
- Estado: Propuesta

## Contexto

`sv-cortito` es un acortador de enlaces cuyo valor está en medir y optimizar (latencia p95 y
peticiones por segundo en la v3). Es mi primer proyecto backend del portfolio y quiero aprender
diseño de API, uso de la base de datos y arquitectura hexagonal ligera (`docs/principios.md` §2).
NestJS ya lo uso a diario en el trabajo, así que aquí aporta poco aprendizaje nuevo.

Restricciones: TypeScript estricto, validación en el borde, tests de integración contra Postgres
real, un comando para levantarlo todo y un frontend con un framework (en próximos proyectos
probaré otros).

## Decisión

Backend en **Hono** sobre Node 24, **PostgreSQL** con **Drizzle** y frontend en **React + Vite**,
en un monorepo pnpm con dos apps.

- `apps/api`: Hono con capas `domain` ← `application` ← `infrastructure`. Las dependencias se
  conectan a mano en un único punto de arranque (composition root), sin contenedor de DI.
- Validación con Zod y documentación OpenAPI generada desde esos mismos esquemas
  (`@hono/zod-openapi`).
- Drizzle para el esquema y las migraciones; las migraciones generadas se revisan como SQL.
- `apps/web`: React + Vite con una copia de `tokens.css` del portfolio (ADR 0001 de `proyectos/`:
  no se comparte código entre repos). En producción, la API sirve el build estático: un solo
  contenedor, un solo despliegue.
- Tests con Vitest; los de integración contra Postgres en Docker (Compose en local, servicio de
  GitHub Actions en CI).

## Alternativas consideradas

- **NestJS**: lo uso a diario y arrancaría rápido, pero sus decoradores y la DI implícita esconden
  justo la arquitectura que quiero aprender a montar («sin magia», principio 4), y su peso
  ensucia las mediciones de la v3.
- **Fastify**: maduro y rápido, pero no aporta nada que Hono no tenga aquí y tampoco es lo que uso
  a diario.
- **Kysely en vez de Drizzle**: SQL más puro, pero habría que montar las migraciones aparte.
- **Next.js en vez de React + Vite**: duplicaría el servidor; un panel detrás de una clave no
  necesita SSR.

## Consecuencias

- Positivas: la arquitectura se ve en el código; dependencia mínima del framework en las
  mediciones; un solo despliegue.
- Negativas / lo que aceptamos: menos estructura de serie (los errores de diseño son míos); Hono
  sale menos en ofertas que NestJS; el monorepo añade algo de configuración.
- Cuándo revisarla: si el composition root manual supera ~150 líneas o se vuelve difícil de
  seguir, o si Drizzle impide escribir una consulta de agregación que necesite en la v2.

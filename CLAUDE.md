# sv-cortito · contexto para Claude

Acortador de enlaces con analíticas; demuestra diseño de API, índices, caché y rendimiento
medido. Las reglas comunes están en `../CLAUDE.md` y `../docs/principios.md` (se cargan solas si
la sesión se abre dentro de `proyectos/`).

## Estructura

```
apps/api/src/
  domain/          ShortCode, Link, Result: puro, sin dependencias
  application/     casos de uso (createLink, resolveLink, listLinks) y puertos
  infrastructure/  http (Hono + OpenAPI, sirve la web) · database (Drizzle, migraciones)
  test-support/    repositorio en memoria, app de pruebas, setup de integración
  main.ts          composition root · migrate.ts: aplica migraciones
apps/api/drizzle/  migraciones SQL generadas (`pnpm --filter @sv-cortito/api db:generate`)
apps/web/src/      React + Vite por features (session, links) · lib/api.ts · styles/tokens.css
e2e/               Playwright + axe contra docker compose
render.yaml        despliegue gratuito activo (Render + Neon, ADR 0005, docs/despliegue.md)
infra/aws/         Terraform de AWS: preparado y validado en CI, NO aplicado (ADR 0004)
docs/adr/      decisiones de este repo
docs/aprendizajes/  una nota por concepto nuevo
docs/roadmap.md     versiones, fases y preguntas abiertas
```

## Comandos

```
docker compose up --build   # todo: Postgres + API en :3000
docker compose up -d db     # solo Postgres, para pnpm dev y los tests de integración
pnpm dev                    # API :3000 + Vite :5173 con recarga (lee .env)
pnpm check                  # el gate: typecheck + lint + prettier + tests unitarios
pnpm test:integration       # *.integration.test.ts contra Postgres real (aplica migraciones)
pnpm test:e2e               # Playwright + axe contra docker compose (levantarlo antes)
pnpm build                  # build de la web
```

## Reglas propias de este repo

- Claude escribe el código (también el núcleo); Santiago pide explicaciones cuando las quiere.
  Los conceptos nuevos se explican con `/explicame`, que decide y deja ADR y nota.
- `tokens.css` de la web usa la paleta Material de MUI (ADR 0006), ya no es copia del portfolio:
  solo tokens semánticos, elevación con sombra, `--accent-text` para texto. Página nueva de la
  web = añadirla a `e2e/` con axe.
- Rutas nuevas de primer nivel (`/algo`) = añadir `algo` a los alias reservados en
  `domain/short-code.ts`; si no, un alias podría taparla. La redirección `/:code` va la última.
- Cada concepto nuevo deja ADR si hay decisión, diagrama en el README y nota en
  `docs/aprendizajes/`.
- Nada de caché, rate limiting, bot de tráfico ni eventos en la v1 (ver roadmap).
- **No crear recursos en AWS** (`terraform apply`, `deploy-aws.yml`) sin que Santiago lo pida.
- Nada personal en el código (licencia MIT, se puede clonar): URLs, claves y repos van por
  variables de entorno o `*.example`.

## Convenciones técnicas

- Node 24 ejecuta el TypeScript directamente (type stripping): sin build. Por eso los imports
  relativos llevan `.ts` y está activo `erasableSyntaxOnly` (nada de `enum` ni `namespace`).
- Tests: `*.test.ts` unitarios (rápidos, sin infra); `*.integration.test.ts` contra Postgres.
- Dependencias externas (BD, reloj…) entran por parámetro desde `main.ts`, nunca se importan
  directamente en la lógica: así los tests unitarios usan dobles sin mocks de módulos.
- TypeScript fijado a la 6: typescript-eslint aún no soporta la 7.
- Errores del caso de uso → HTTP con un `Record` exhaustivo (`link-routes.ts`): un error nuevo no
  compila hasta tener su código y su mensaje.

## Estado

Roadmap e iteraciones: `docs/roadmap.md`. Decisiones: `docs/adr/`.

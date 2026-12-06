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
                   cache (decorador cache-aside, ADR 0010) · rate-limit (ADR 0011)
                   click-queue (cola de clics en Redis Streams, ADR 0012): Redis opcional
  test-support/    repositorio en memoria, app de pruebas, setup de integración, Redis de pruebas
  main.ts          composition root · migrate.ts: aplica migraciones
apps/api/drizzle/  migraciones SQL generadas (`pnpm --filter @sv-cortito/api db:generate`)
apps/web/src/      React + Vite por features (session, links) · lib/api.ts · styles/tokens.css
e2e/               Playwright + axe contra docker compose
render.yaml        despliegue gratuito activo (Render + Neon, ADR 0005, docs/despliegue.md)
infra/aws/         Terraform de AWS: preparado y validado en CI, NO aplicado (ADR 0004)
docs/adr/      decisiones de este repo
docs/aprendizajes/  una nota por concepto nuevo
docs/roadmap.md     versiones, fases y preguntas abiertas
docs/specs/ · docs/versiones/   spec de cada versión y resumen para revisarla (los escriben agentes)
docs/agents/        config de las skills de Pocock (tracker, etiquetas, glosario) y progreso del bucle
.claude/agents/     el equipo: producto, implementador, revisor, datos-rendimiento, qa, docente
.claude/skills/     skills de mattpocock/skills (MIT, copiadas sin cambios; ADR 0007)
.claude/bucle/      bucle autónomo: bucle.ps1 + iteracion.md (prompt de cada iteración)
```

## Comandos

```
docker compose up --build      # todo: Postgres + Redis + API en :3000
docker compose up -d db redis  # Postgres y Redis, para pnpm dev y los tests de integración
pnpm dev                    # API :3000 + Vite :5173 con recarga (lee .env)
pnpm check                  # el gate: typecheck + lint + prettier + tests unitarios
pnpm test:integration       # *.integration.test.ts contra Postgres y Redis reales (aplica migraciones)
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
- La cola de clics existe y es opcional (`CLICK_QUEUE_ENABLED`, ADR 0012): activa en compose y
  fuera de Render. La caché y el límite de visitas son opcionales por variables de entorno
  (ADR 0010 y 0011); el despliegue de Render no los tiene.
- **No crear recursos en AWS** (`terraform apply`, `deploy-aws.yml`) sin que Santiago lo pida.
- Nada personal en el código (licencia MIT, se puede clonar): URLs, claves y repos van por
  variables de entorno o `*.example`.

## Equipo de agentes (experimento de este repo, ADR 0007)

Herramienta base: skills de Matt Pocock (AI Hero). Otros proyectos prueban otras (ECC,
Gentleman): la comparativa está en `../docs/referencias/herramientas-de-agentes.md`.

| Agente              | Para qué                                                         | Escribe       |
| ------------------- | ---------------------------------------------------------------- | ------------- |
| `producto`          | Versión del roadmap → `docs/specs/vN.md` + issues verticales     | Spec e issues |
| `implementador`     | Un ticket con TDD y commits atómicos en la rama de la versión    | Código        |
| `revisor`           | Revisión del diff con contexto limpio contra principios y reglas | Nada          |
| `datos-rendimiento` | Migraciones, índices, `EXPLAIN ANALYZE`, k6                      | Notas         |
| `qa`                | Imagen con compose, e2e + axe claro/oscuro                       | e2e           |
| `docente`           | ADR, notas de aprendizaje, README, `docs/versiones/vN.md`        | Docs          |

Flujo:

- **Con Santiago**: `/grill-with-docs` o `/to-spec` → `/to-tickets` → `/implement #n` →
  `/code-review`; al final `/retro`. Sus skills propias (`/nueva-tarea`, `/pre-pr`, `/adr`,
  `/explicame`) siguen valiendo.
- **Sin Santiago**: `./.claude/bucle/bucle.ps1 -Version v2` (`-Una` para una sola iteración).
  Cada iteración es una sesión nueva que toma un ticket `ready-for-agent` de la versión, lo
  implementa, lo revisa y lo cierra en la rama `vN`. Al acabar la versión deja el PR `vN → main`
  listo con `docs/versiones/vN.md`. **Los agentes nunca mergean a `main`**: Santiago lee el
  resumen, se asegura de poder explicarlo y mergea.
- Permisos del bucle en `.claude/settings.json` (los crea y revisa Santiago, no un agente).

## Agent skills

### Issue tracker

GitHub Issues del propio repo, con `gh`; una etiqueta de versión (`v2`…) por ticket. See
`docs/agents/issue-tracker.md`.

### Triage labels

Las cinco por defecto (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`,
`wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` en la raíz (se crea cuando haga falta) y `docs/adr/`. See
`docs/agents/domain.md`.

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

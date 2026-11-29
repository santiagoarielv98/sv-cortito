# sv-cortito · contexto para Claude

Acortador de enlaces con analíticas; demuestra diseño de API, índices, caché y rendimiento
medido. Las reglas comunes están en `../CLAUDE.md` y `../docs/principios.md` (se cargan solas si
la sesión se abre dentro de `proyectos/`).

## Estructura

```
apps/api/src/  Hono: main.ts (composition root) · config.ts · infrastructure/ (http, database)
               domain/ y application/ llegan en las fases 3-5
apps/web/      React + Vite (fase 7)
docs/adr/      decisiones de este repo
docs/aprendizajes/  una nota por concepto nuevo
docs/roadmap.md     versiones, fases y preguntas abiertas
```

## Comandos

```
docker compose up --build   # todo: Postgres + API en :3000
docker compose up -d db     # solo Postgres, para pnpm dev y los tests de integración
pnpm dev                    # API con recarga (lee ../../.env)
pnpm check                  # el gate: typecheck + lint + prettier + tests unitarios
pnpm test:integration       # *.integration.test.ts contra Postgres real
```

## Reglas propias de este repo

- **El núcleo lo escribe Santiago** (fases 2-5: redirección, dominio, persistencia, conteo). Modo
  aprender: explicar, proponer el siguiente paso pequeño y revisar; no dar la solución completa.
- Cada concepto nuevo deja ADR si hay decisión, diagrama en el README y nota en
  `docs/aprendizajes/`.
- Nada de caché, rate limiting, bot de tráfico ni eventos en la v1 (ver roadmap).

## Convenciones técnicas

- Node 24 ejecuta el TypeScript directamente (type stripping): sin build. Por eso los imports
  relativos llevan `.ts` y está activo `erasableSyntaxOnly` (nada de `enum` ni `namespace`).
- Tests: `*.test.ts` unitarios (rápidos, sin infra); `*.integration.test.ts` contra Postgres.
- Dependencias externas (BD, reloj…) entran por parámetro desde `main.ts`, nunca se importan
  directamente en la lógica: así los tests unitarios usan dobles sin mocks de módulos.
- TypeScript fijado a la 6: typescript-eslint aún no soporta la 7.

## Estado

Roadmap e iteraciones: `docs/roadmap.md`. Decisiones: `docs/adr/`.

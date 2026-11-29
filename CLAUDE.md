# sv-cortito · contexto para Claude

Acortador de enlaces con analíticas; demuestra diseño de API, índices, caché y rendimiento
medido. Las reglas comunes están en `../CLAUDE.md` y `../docs/principios.md` (se cargan solas si
la sesión se abre dentro de `proyectos/`).

## Estructura

```
apps/api/      Hono: domain ← application ← infrastructure (fase 1)
apps/web/      React + Vite (fase 7)
docs/adr/      decisiones de este repo
docs/aprendizajes/  una nota por concepto nuevo
docs/roadmap.md     versiones, fases y preguntas abiertas
```

## Comandos

Se definen en la fase 1 (`pnpm check` será el gate: typecheck + lint + test + build).

## Reglas propias de este repo

- **El núcleo lo escribe Santiago** (fases 2-5: redirección, dominio, persistencia, conteo). Modo
  aprender: explicar, proponer el siguiente paso pequeño y revisar; no dar la solución completa.
- Cada concepto nuevo deja ADR si hay decisión, diagrama en el README y nota en
  `docs/aprendizajes/`.
- Nada de caché, rate limiting, bot de tráfico ni eventos en la v1 (ver roadmap).

## Estado

Roadmap e iteraciones: `docs/roadmap.md`. Decisiones: `docs/adr/`.

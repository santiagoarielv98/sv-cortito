# Progreso del bucle · v3

Una línea por iteración: fecha, ticket, resultado y aprendizaje útil para las siguientes.

- 2026-12-05 · #22 · Cerrado (1 feat + 3 docs, revisor en 2 rondas y datos-rendimiento sin bloqueantes, gate en verde) · El implementador montó k6 y lo probó; el orquestador midió (6 ejecuciones alternadas, ~1,5 min cada una) y el docente escribió la nota. Línea base: reparto p95 35,88 ms y 1 598 req/s; caliente p95 141,64 ms y 468 req/s. `rm`, `git clean`, `docker version` y `wmic` están denegados; `docker info --format`, `docker compose exec db cat /proc/cpuinfo` y `docker compose exec db psql … -c` sí funcionan. Quedan sin versionar `carga/resultados/prueba-humo*.json`: nunca usar `git add carga/`, añadir los ficheros uno a uno. `gh issue comment --body-file -` falla sin stdin: escribir el cuerpo en el scratchpad. Para #23/#24: ejecutar con `--quiet`, anotar `redis-cli dbsize` antes y después y comparar contra esta línea base.

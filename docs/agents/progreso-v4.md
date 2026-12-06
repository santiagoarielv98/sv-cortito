# Progreso · v4

Una línea por ticket: fecha, ticket, resultado y aprendizaje útil para los siguientes. En la v4
el orquestador es la sesión de Claude Code con Santiago (sin `bucle.ps1`), con los mismos agentes.

- 2026-12-06 · #28 · Cerrado (2 commits, revisor sin bloqueantes, check e integración en verde) · El orden y la deduplicación por `eventId` comparan texto: en #30 normalizar el UUID a minúsculas en la frontera de la cola (Zod acepta mayúsculas y Postgres las trata como iguales).
- 2026-12-06 · #29 · Cerrado (2 commits, revisor sin bloqueantes, check e integración en verde) · Base síncrona: 10 000/10 000 clics contados. El implementador no hace push: lo hace el orquestador. Pendientes para #30: confirmar el recuento unos segundos después de cuadrar, y un fichero de carga por modo (síncrono / con cola) con `CLICK_QUEUE_ENABLED` explícito.
- 2026-12-06 · #30 · Cerrado (4 commits + 1 de #29, revisor sin bloqueantes, check, integración, build y e2e en verde) · Las entradas leídas y no confirmadas solo se reclaman con `XAUTOCLAIM` (#32): por eso #32 va antes que #31, que activa la cola en compose. Para #32: test explícito de pendientes tras fallo de Postgres, cambiar los `sleep(150)` por esperas observables y subir el margen `< 200` a `< 300`. Para #31 (ADR 0012): logger hijo para el cliente del consumidor, por qué un cliente nuevo y no `duplicate()` (pierde el listener de `error`), y la cola de comandos de node-redis que crece con Redis colgado. El limitador de visitas espera 200 ms por visita con Redis caído (preexistente, de la v3).

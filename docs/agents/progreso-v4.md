# Progreso · v4

Una línea por ticket: fecha, ticket, resultado y aprendizaje útil para los siguientes. En la v4
el orquestador es la sesión de Claude Code con Santiago (sin `bucle.ps1`), con los mismos agentes.

- 2026-12-06 · #28 · Cerrado (2 commits, revisor sin bloqueantes, check e integración en verde) · El orden y la deduplicación por `eventId` comparan texto: en #30 normalizar el UUID a minúsculas en la frontera de la cola (Zod acepta mayúsculas y Postgres las trata como iguales).
- 2026-12-06 · #29 · Cerrado (2 commits, revisor sin bloqueantes, check e integración en verde) · Base síncrona: 10 000/10 000 clics contados. El implementador no hace push: lo hace el orquestador. Pendientes para #30: confirmar el recuento unos segundos después de cuadrar, y un fichero de carga por modo (síncrono / con cola) con `CLICK_QUEUE_ENABLED` explícito.

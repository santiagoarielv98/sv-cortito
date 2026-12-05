# ADR 0007: Equipo de agentes con las skills de Matt Pocock y bucle autónomo por versión

- Fecha: 2026-12-05
- Estado: Aceptada

## Contexto

La v1 está publicada. Quedan la v2 (bot de tráfico y panel), la v3 (carga, caché y rate
limiting) y la v4 opcional (clics por eventos). Quiero que el proyecto avance sin que yo dirija
cada paso y, a la vez, comparar herramientas de agentes: cada proyecto prueba una distinta y al
final me quedo con lo que mejor funcione.

El repo ya tiene lo que un agente autónomo necesita para no romper nada: tests unitarios, de
integración y e2e con axe, CI que construye la imagen de Docker y criterios de aceptación por
versión en el roadmap.

## Decisión

**sv-cortito usa las skills de Matt Pocock (AI Hero) como flujo y un equipo propio de seis
subagentes.**

- Skills copiadas de `mattpocock/skills` (MIT, commit `f72828b`, 2026-12-05) a
  `.claude/skills/`, sin cambios: `grill-with-docs`, `grilling`, `domain-modeling`, `to-spec`,
  `to-tickets`, `triage`, `implement`, `tdd`, `code-review`, `diagnosing-bugs`, `retro`,
  `writing-for-agents` y `setup-matt-pocock-skills`. Copiar en vez de instalar el plugin deja la
  versión fijada en el repo, se carga solo al abrir Claude Code aquí y no afecta a otros proyectos.
- Tickets como issues de GitHub con etiquetas de triage y de versión.
- Seis subagentes en `.claude/agents/` con las reglas del repo dentro: `producto`,
  `implementador`, `revisor` (solo lectura), `datos-rendimiento`, `qa` y `docente`.
- Bucle estilo «Ralph» (`.claude/bucle/bucle.ps1`): cada iteración es una sesión nueva de
  `claude -p` que trabaja un ticket en la rama `vN` y termina con `CONTINUE`, `BLOCKED` o
  `COMPLETE`. Tope de iteraciones; `-Una` para mirar una sola.
- **Límite de autonomía**: los agentes trabajan en la rama de la versión y abren el PR, pero
  nunca mergean a `main` (que despliega en Render). Yo leo `docs/versiones/vN.md`, compruebo que
  puedo explicarlo y mergeo.
- Permisos en `.claude/settings.json` con `--permission-mode dontAsk`: lo no permitido se
  deniega sin preguntar. Denegados: merge, push a `main` o forzado, `gh api`, Terraform, AWS y
  leer `.env`. Ese archivo lo escribo y reviso yo.

## Alternativas consideradas

- **ECC (affaan-m/ECC)**: más roles hechos, pero carga mucho contexto, trae hooks que bloquean y
  duplica mis skills. Mejor probarlo en un proyecto que empiece de cero (el #3).
- **Gentleman Programming (gentle-ai + engram)**: la memoria entre sesiones es interesante, pero
  en Windows hay que compilarlo con Go y estaba cambiando de v4 a v5. Candidato para el #4.
- **Plugin de Pocock en vez de copiar**: se actualiza solo, pero cambiaría el comportamiento sin
  un commit que lo explique.
- **Mergear automáticamente con CI en verde**: más autónomo, pero publicaría en Render código que
  no he leído, contra la regla «no se sube nada que no pueda explicar».

## Consecuencias

- Positivas: la v2 y la v3 pueden avanzar sin mí; cada versión llega con resumen, ADR y notas para
  poder contarla; el experimento es comparable con los de otros proyectos.
- Negativas / lo que acepto: coste de tokens por iteración; las skills copiadas no se actualizan
  solas (se vuelven a copiar a propósito); un agente puede encadenar decisiones razonables pero
  equivocadas dentro de una versión: lo frena la revisión del PR de la versión.
- Cuándo revisarla: después de cerrar la v2 con `/retro`, comparando tiempo, coste y calidad con
  el trabajo hecho a mano en la v1.

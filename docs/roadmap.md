# Roadmap · sv-cortito

> v1 · 2026-11-29. Acortador de enlaces con analíticas. Lo que lo hace serio: medir, optimizar y
> demostrarlo con números.

## Versiones

| Versión | Qué                                                                                                 | Cómo sabremos que funciona                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **v1**  | Crear (alias y caducidad opcionales), redirigir, contar clics, listar. API documentada y desplegada | Tests de casos límite en verde en CI; smoke test contra la URL pública; N redirecciones concurrentes = N clics |
| **v2**  | Bot de tráfico (país, dispositivo, hora) y panel de analíticas                                      | El panel refleja la distribución que generó el bot; `EXPLAIN` de las agregaciones documentado                  |
| **v3**  | Prueba de carga con k6 antes y después de Redis, y rate limiting                                    | Informe con p95 y peticiones por segundo (línea base contra caché, mismo entorno); el límite devuelve 429      |
| **v4**  | Clics registrados por eventos (cola) en vez de en cada redirección                                  | Baja la latencia de la redirección sin perder clics: el total del bot coincide con el contado                  |

## Plan de la v1

Cada fase es un PR de menos de 400 líneas. Modo _aprender_ (con `/explicame`) en el núcleo y
_construir_ en el resto.

| #   | Fase                                                                               | Modo      | Cómo sabremos que funciona                                                        | Estado   |
| --- | ---------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------- | -------- |
| 0   | Decisiones: ADR del stack, README, roadmap                                         | —         | ADR 0001 aceptado                                                                 | Hecho    |
| 1   | Scaffolding: monorepo, tsconfig estricto, lint, Vitest, Compose, CI, `GET /health` | Construir | `docker compose up` → `/health` 200; CI en verde                                  | En curso |
| 2   | Diseño de la redirección: generación de códigos, código HTTP, enlace caducado      | Aprender  | ADR + nota en `docs/aprendizajes/`; lo explico yo                                 |          |
| 3   | Dominio: `ShortCode`, `Link`, reglas con `Result`                                  | Aprender  | Tests unitarios de cada regla (URL inválida, caducidad pasada, alias mal formado) |          |
| 4   | Persistencia e índices                                                             | Aprender  | Dos altas concurrentes con el mismo alias → una `Conflict`                        |          |
| 5   | Redirección y conteo de clics                                                      | Aprender  | 100 redirecciones concurrentes → 100 clics; caducado devuelve el código acordado  |          |
| 6   | API y documentación OpenAPI                                                        | Construir | Tests de contrato; `/docs` muestra todos los endpoints                            |          |
| 7   | Frontend React                                                                     | Construir | Claro y oscuro revisados; axe sin errores                                         |          |
| 8   | Despliegue, README con diagrama, caso de estudio                                   | Construir | Smoke test contra la URL pública; README probado desde cero en <5 min             |          |

## Decisiones tomadas (2026-11-29)

- **Sin cuentas**: una clave de administración (variable de entorno) protege crear y listar; la
  redirección es pública. Evita que la demo se use para phishing.
- **Rate limiting en la v3**, junto a la caché: con la creación protegida por clave no corre prisa.
- **Despliegue**: se puede gastar algo. Si no se puede mantener, queda el repo y se levanta en
  local.
- **Nombres**: repo `sv-cortito`; el nombre público y el dominio se deciden en la fase 8.

## Preguntas abiertas

- ¿En qué plataforma cloud hay saldo? Decide dónde se despliega (fase 8, con ADR).
- Dominio: `cortito.dev` y `cortito.app` no tienen registro en RDAP (2026-11-29), lo que sugiere
  que están libres; falta confirmarlo y ver el precio en un registrador. `cortito.com`,
  `.link`, `.ar` y `.xyz` están registrados. `.io`, `.me`, `.to` y `.lat` no se pudieron
  comprobar por RDAP.

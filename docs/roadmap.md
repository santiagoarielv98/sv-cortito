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

Cada fase es un PR. Modo _aprender_ (con `/explicame`) en el núcleo y _construir_ en el resto.
Desde la fase 3 el código lo escribe Claude y Santiago pide explicaciones cuando las quiere
(decidido el 2026-11-29); cada concepto nuevo sigue dejando ADR y nota.

| #   | Fase                                                                               | Modo      | Cómo sabremos que funciona                                                        | Estado |
| --- | ---------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------- | ------ |
| 0   | Decisiones: ADR del stack, README, roadmap                                         | —         | ADR 0001 aceptado                                                                 | Hecho  |
| 1   | Scaffolding: monorepo, tsconfig estricto, lint, Vitest, Compose, CI, `GET /health` | Construir | `docker compose up` → `/health` 200; CI en verde                                  | Hecho  |
| 2   | Diseño de la redirección: generación de códigos, código HTTP, enlace caducado      | Aprender  | ADR 0002 + nota en `docs/aprendizajes/`                                           | Hecho  |
| 3   | Dominio: `ShortCode`, `Link`, reglas con `Result`                                  | Aprender  | Tests unitarios de cada regla (URL inválida, caducidad pasada, alias mal formado) | Hecho  |
| 4   | Persistencia e índices                                                             | Aprender  | Dos altas concurrentes con el mismo alias → una `Conflict`                        | Hecho  |
| 5   | Redirección y conteo de clics                                                      | Aprender  | 100 redirecciones concurrentes → 100 clics; caducado devuelve el código acordado  | Hecho  |
| 6   | API y documentación OpenAPI                                                        | Construir | Tests de contrato; `/docs` muestra todos los endpoints                            | Hecho  |
| 7   | Frontend React                                                                     | Construir | Claro y oscuro revisados; axe sin errores                                         | Hecho  |
| 8   | Despliegue, README con diagrama, caso de estudio                                   | Construir | Smoke test contra la URL pública; README probado desde cero en <5 min             | Hecho  |

## Decisiones tomadas (2026-11-29)

- **Sin cuentas**: una clave de administración (variable de entorno) protege crear y listar; la
  redirección es pública. Evita que la demo se use para phishing.
- **Rate limiting en la v3**, junto a la caché: con la creación protegida por clave no corre prisa.
- **Despliegue gratuito** (Render + Neon); AWS queda preparado pero sin aplicar.
- **Licencia MIT**: cualquiera puede clonarlo y adaptarlo; lo personal va en variables de entorno.
- **Nombres**: repo `sv-cortito`; el nombre público y el dominio se deciden en la fase 8.

## Fase 8: qué queda

- [x] README con diagrama de arquitectura y de la redirección.
- [x] AWS (ECS Fargate, RDS, CloudFront) escrito y validado en `infra/aws/`, aparcado por coste
      ([ADR 0004](adr/0004-desplegar-en-aws-con-ecs-fargate-rds-y-cloudfront.md)).
- [x] Despliegue gratuito en Render + Neon preparado: `render.yaml`, smoke test diario y
      [guía](despliegue.md) ([ADR 0005](adr/0005-desplegar-gratis-en-render-y-neon.md)).
- [x] Publicado en <https://sv-cortito.onrender.com> (2026-11-29).
- [x] Variable `PUBLIC_URL` en GitHub: el smoke test diario pasa contra la URL pública.
- [ ] Dominio propio (opcional).
- [x] Caso de estudio en el portfolio (`santiagoarielv/src/content/proyectos/sv-cortito.mdx`).

## Preguntas abiertas

- Dominio: `cortito.dev` y `cortito.app` no tienen registro en RDAP (2026-11-29), lo que sugiere
  que están libres; falta confirmarlo y ver el precio en un registrador. `cortito.com`,
  `.link`, `.ar` y `.xyz` están registrados. `.io`, `.me`, `.to` y `.lat` no se pudieron
  comprobar por RDAP.
- País de las visitas reales: en la v2 queda «Desconocido» (#21). Una cabecera de proxy
  (Cloudflare `CF-IPCountry`) solo sería fiable si `*.onrender.com` no fuera accesible
  directamente; la otra vía es una base GeoIP local. Revisarlo si el despliegue cambia.

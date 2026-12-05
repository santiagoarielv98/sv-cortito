# Roadmap · sv-cortito

> v1 · 2026-11-29 · v2 · 2026-12-05 · v3 · 2026-12-05 (pendiente de merge). Acortador de enlaces
> con analíticas. Lo que lo hace serio: medir, optimizar y demostrarlo con números.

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

## v2: estado

Completada y mergeada en `main` (PR #15). Spec en [`specs/v2.md`](specs/v2.md)
y resumen para revisarla en [`versiones/v2.md`](versiones/v2.md). Tickets #16–#21 cerrados; gate
completo en verde el 2026-12-05 (149 unitarios, 20 de integración, 12 e2e).

- [x] Cada clic guarda hora, dispositivo y país en la tabla `clicks`, en la misma transacción que
      el contador ([ADR 0008](adr/0008-tabla-de-clics-junto-al-contador.md)).
- [x] `GET /api/links/{code}/stats` y panel de analíticas en la web, con axe en claro y oscuro.
- [x] Bot de tráfico reproducible
      ([ADR 0009](adr/0009-bot-de-trafico-en-proceso-con-reloj-simulado.md)).
- [x] `EXPLAIN` de las agregaciones documentado
      ([nota](aprendizajes/explain-de-las-agregaciones.md)); se mantiene el índice `(link_code)`.
- [ ] «El panel refleja la distribución del bot», solo a medias: hay un test de integración
      (estadísticas = resumen del bot) y un e2e del panel con tráfico conocido, pero no un e2e del
      panel con tráfico del bot. Lo decide Santiago en el PR.

Quedó fuera (spec, «Fuera de alcance»): país de las visitas reales, filtros por fechas, panel
global, caché y k6 (v3), clics por eventos (v4) y ejecutar el bot contra producción.

## v3: estado

Completada en la rama `v3`, **pendiente de merge** (PR #26). Spec en [`specs/v3.md`](specs/v3.md)
y resumen para revisarla en [`versiones/v3.md`](versiones/v3.md). Tickets #22–#25 cerrados; gate
completo en verde el 2026-12-05 (165 unitarios, 36 de integración, 12 e2e).

- [x] Prueba de carga con k6 en compose (`carga/`) y línea base de la v2 medida antes de Redis
      ([nota](aprendizajes/prueba-de-carga-y-percentiles.md)).
- [x] Caché de enlaces en Redis, opcional y con fallo abierto
      ([ADR 0010](adr/0010-cache-de-enlaces-en-redis-con-cache-aside.md)).
- [x] Informe sin caché contra con caché en el mismo entorno, con p95 y peticiones por segundo. La
      caché acierta el 98,0–98,8 % donde se midió, pero **la mejora no se distingue del ruido**
      ([informe](aprendizajes/prueba-de-carga-y-percentiles.md#informe-sin-caché-contra-con-caché-24)).
- [x] El límite devuelve 429 con `Retry-After`: test con Redis real y reloj fijo y una ejecución de
      k6 contra compose ([ADR 0011](adr/0011-rate-limiting-de-la-redireccion-con-ventana-fija-en-redis.md)).
      Desactivado por defecto: la demo pública no lo tiene.

Quedó fuera (spec, «Fuera de alcance»): Redis en Render o en un servicio alojado, cualquier cosa en
AWS, medir contra la URL pública o en el CI, caché negativa, del listado o de las estadísticas,
límite en `/api/*` y el resto de rutas, leer `X-Forwarded-For`, ventana deslizante o token bucket,
cabeceras `RateLimit-*`, afinar el pool de Postgres, e2e de la página 429 y clics por eventos (v4).
Tampoco se midió dónde se va el tiempo de la redirección (esperas de bloqueo, pool, CPU): queda
como siguiente paso del informe.

## Preguntas abiertas

- Dominio: `cortito.dev` y `cortito.app` no tienen registro en RDAP (2026-11-29), lo que sugiere
  que están libres; falta confirmarlo y ver el precio en un registrador. `cortito.com`,
  `.link`, `.ar` y `.xyz` están registrados. `.io`, `.me`, `.to` y `.lat` no se pudieron
  comprobar por RDAP.
- País de las visitas reales: en la v2 queda «Desconocido» (#21). Una cabecera de proxy
  (Cloudflare `CF-IPCountry`) solo sería fiable si `*.onrender.com` no fuera accesible
  directamente; la otra vía es una base GeoIP local. Revisarlo si el despliegue cambia.
- ¿Se ejecuta el bot contra la base de datos de producción (Neon) para que la demo pública tenga
  datos? Escribiría enlaces `bot-…` y clics simulados en el plan gratuito (1 GB). No se ha hecho;
  lo decide Santiago.
- ¿Caché y límite de visitas en la demo pública? Requiere un Redis alojado sin coste y resolver la
  identidad del cliente detrás del proxy de Render (spec v3, decisión 12). No se ha hecho.

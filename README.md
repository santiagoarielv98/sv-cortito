# sv-cortito

Acortador de enlaces con analíticas, al estilo de bit.ly. Un acortador a secas es de tutorial; el
objetivo de este es **medir, optimizar y demostrarlo con números**.

> Estado: **v1 publicada** en <https://sv-cortito.onrender.com> (plan gratuito: la primera visita
> tras un rato sin uso tarda ~1 minuto). Prueba una redirección: [/portfolio](https://sv-cortito.onrender.com/portfolio). Siguiente versión: bot de tráfico y panel de analíticas ([roadmap](docs/roadmap.md)).

## Qué hace (v1)

- Crea un enlace corto, con alias y caducidad opcionales.
- Redirige con `302` y cuenta cada clic; `404` si no existe y `410` si caducó.
- Lista los enlaces con sus clics.
- API documentada con OpenAPI (`/docs`) e interfaz web en React.
- Crear y listar requieren una clave de administración; seguir un enlace es público.

## Arquitectura

Un solo contenedor: la API (Hono sobre Node 24) sirve también el build de la interfaz (React +
Vite). Por dentro, hexagonal ligera: el dominio no sabe nada de HTTP ni de Postgres.

```
             ┌──────────────────────────── contenedor api ─────────────────────────────┐
navegador ──►│ infrastructure/http                                                      │
             │   /            interfaz React (build estático)                           │
             │   /api/links   crear · listar (Bearer)   ──┐                             │
             │   /:code       302 · 404 · 410           ──┤                             │
             │   /docs        OpenAPI + Scalar            │                             │
             │                                            ▼                             │
             │ application   createLink · resolveLink · listLinks  ── puerto LinkRepository
             │                                                                   │      │
             │ domain        ShortCode · Link · Result (puro, sin dependencias)  │      │
             │                                                                   ▼      │
             │ infrastructure/database   Drizzle: INSERT … ON CONFLICT, clicks + 1      │
             └──────────────────────────────────────────────────────────────┬───────────┘
                                                                            ▼
                                                                   PostgreSQL 18 (links)
```

Las dependencias se conectan a mano en [`main.ts`](apps/api/src/main.ts) (composition root): los
tests unitarios usan un repositorio en memoria con el mismo contrato que el de Postgres.

## Cómo funciona la redirección

```
navegador                 cortito                         destino.com
   │  GET /x7k                 │                               │
   │─────────────────────────►│ busca x7k · cuenta el clic    │
   │  302  Location: destino  │                               │
   │◄─────────────────────────│                               │
   │  GET /                                                    │
   │──────────────────────────────────────────────────────────►│
```

- Códigos aleatorios de 7 caracteres base62 (`crypto`): imposibles de recorrer. La unicidad la
  garantiza la clave primaria y se reintenta si choca.
- `302` y `Cache-Control: no-store`: cada visita pasa por el servidor, así se cuenta y se puede
  caducar.
- El clic se suma con `UPDATE … SET clicks = clicks + 1`: con visitas simultáneas no se pierde
  ninguno.

## Cómo levantarlo

Necesitas Docker. Un solo comando levanta Postgres, aplica las migraciones y arranca la app:

```sh
docker compose up --build
```

- Interfaz: <http://localhost:3000> (clave de desarrollo: `clave-local-de-desarrollo-no-usar-en-produccion`)
- API: <http://localhost:3000/docs>

Desde la terminal:

```sh
curl -X POST http://localhost:3000/api/links \
  -H 'Authorization: Bearer clave-local-de-desarrollo-no-usar-en-produccion' \
  -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://example.com","alias":"hola"}'

curl -i http://localhost:3000/hola   # 302 Location: https://example.com/
```

Para desarrollar (Node 24 y pnpm):

```sh
docker compose up -d db   # solo Postgres
cp .env.example .env
pnpm install
pnpm --filter @sv-cortito/api db:migrate
pnpm dev                  # API en :3000 y Vite en :5173, con recarga
```

## Cómo sabremos que funciona

| Comprobación           | Comando                                   | Qué demuestra                                                                                                                                           |
| ---------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 73 tests unitarios     | `pnpm check` (+ tipos, lint, formato)     | Reglas del dominio, casos de uso y contrato HTTP con los casos límite: alias repetido (409), enlace caducado (410), URL inválida (400), sin clave (401) |
| 9 tests de integración | `pnpm test:integration`                   | Contra Postgres real: 10 altas simultáneas del mismo alias → gana una; 100 clics simultáneos → exactamente 100                                          |
| 8 tests E2E            | `pnpm test:e2e` (con `docker compose up`) | Flujo completo en el navegador y accesibilidad WCAG AA (axe) en claro y oscuro                                                                          |
| CI                     | GitHub Actions                            | Todo lo anterior en cada PR, contra la imagen de Docker que se publica                                                                                  |

## Despliegue

- **Activo, gratis: Render + Neon.** Render construye este `Dockerfile` (configurado en
  [`render.yaml`](render.yaml)) y despliega cada commit de `main` con el CI en verde; Neon pone
  PostgreSQL. Guía en [`docs/despliegue.md`](docs/despliegue.md).
- **Preparado, no desplegado: AWS** con Terraform (CloudFront → ALB → ECS Fargate → RDS, OIDC y
  vuelta atrás automática), en [`infra/aws/`](infra/aws/README.md). Validado en cada PR.

## Úsalo tú

El repo está pensado para clonarlo y adaptarlo (licencia [MIT](LICENSE)). No hay nada personal en
el código: la URL pública, la clave y la base de datos se configuran con variables de entorno.

1. Haz un fork y `docker compose up --build` para probarlo en local.
2. Para publicarlo gratis, sigue [`docs/despliegue.md`](docs/despliegue.md) con tus cuentas de
   Render y Neon.
3. Para AWS, copia `infra/aws/app/terraform.tfvars.example` y pon tu repositorio y tu email.

## Decisiones

En [`docs/adr/`](docs/adr/): [stack](docs/adr/0001-hono-react-postgres-en-monorepo-pnpm.md),
[códigos y redirección](docs/adr/0002-codigos-aleatorios-base62-y-redireccion-302.md),
[conteo de clics e índices](docs/adr/0003-contador-atomico-de-clics-e-indices.md),
[despliegue en AWS](docs/adr/0004-desplegar-en-aws-con-ecs-fargate-rds-y-cloudfront.md) (aparcado),
[despliegue gratuito](docs/adr/0005-desplegar-gratis-en-render-y-neon.md). Explicaciones
de cada concepto en [`docs/aprendizajes/`](docs/aprendizajes/).

## Cómo lo construí

Con [Claude Code](https://claude.com/claude-code) como compañero de programación, dentro de un
flujo propio: un documento de principios que manda sobre cualquier sugerencia, un briefing antes
de cada tarea, un plan por fases con «cómo sabremos que funciona» en cada una, un control antes
de cada commit (tipos, lint, tests) y decisiones documentadas como ADRs. Los conceptos nuevos
(redirección, índices, concurrencia) quedan explicados en `docs/aprendizajes/`. La IA escribe
rápido; el criterio, la revisión de cada cambio y la responsabilidad sobre el código son míos.

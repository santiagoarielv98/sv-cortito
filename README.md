# sv-cortito

Acortador de enlaces con analíticas, al estilo de bit.ly. Un acortador a secas es de tutorial; el
objetivo de este es **medir, optimizar y demostrarlo con números**.

> Estado: **proyecto terminado** (`v0.4.0`, 2026-12-08; [releases](https://github.com/santiagoarielv98/sv-cortito/releases)). Demo pública (sin Redis) en <https://sv-cortito.onrender.com> (plan gratuito: la primera visita
> tras un rato sin uso tarda ~1 minuto). Prueba una redirección: [/portfolio](https://sv-cortito.onrender.com/portfolio). En `main`: **v2**, bot de tráfico y panel de analíticas ([resumen](docs/versiones/v2.md)), **v3**, prueba de carga con k6, caché opcional en Redis y límite de visitas ([resumen](docs/versiones/v3.md)), y **v4**, clics por eventos con una cola opcional en Redis Streams ([resumen](docs/versiones/v4.md), [roadmap](docs/roadmap.md)).

## Qué hace

- Crea un enlace corto, con alias y caducidad opcionales.
- Redirige con `302` y cuenta cada clic; `404` si no existe y `410` si caducó.
- Lista los enlaces con sus clics.
- API documentada con OpenAPI (`/docs`) e interfaz web en React.
- Crear, listar y ver analíticas requieren una clave de administración; seguir un enlace es
  público.
- **v2**: guarda cada clic con su hora, dispositivo y país (sin IP ni `User-Agent` completo) y
  muestra por enlace un panel de analíticas por país, dispositivo y hora UTC.
- **v2**: un bot reproducible genera tráfico de prueba con una distribución conocida.
- **v3**: prueba de carga reproducible de la redirección con k6, sin instalar
  nada ([`carga/`](carga/README.md)).
- **v3**: caché opcional de enlaces en Redis para la redirección; si Redis falla, se lee de
  Postgres.
- **v3**: límite opcional de visitas por minuto y cliente a la redirección; quien lo supera recibe
  `429` con `Retry-After` y una página en español.
- **v4** (en la rama `v4`): cola opcional de clics en Redis Streams; la redirección publica el clic
  y responde, y un consumidor lo escribe en Postgres por lotes sin perderlo ni contarlo dos veces.
  Si Redis falla, el clic se escribe directo.

## Arquitectura

Un solo contenedor: la API (Hono sobre Node 24) sirve también el build de la interfaz (React +
Vite). Por dentro, hexagonal ligera: el dominio no sabe nada de HTTP ni de Postgres.

<p align="center">
  <img src="docs/diagramas/arquitectura.svg" width="480" alt="Arquitectura: el navegador llega por HTTPS al contenedor con Hono; la capa HTTP usa los casos de uso (application), que usan el dominio; la capa de base de datos implementa el puerto LinkRepository y guarda en PostgreSQL; opcionalmente, la capa de caché implementa el mismo puerto, busca primero en Redis y, si no está, pide el enlace a la capa siguiente; también opcional, la cola de clics implementa el mismo puerto, publica cada clic en un stream de Redis y su consumidor lo escribe con la capa de base de datos; también opcional, la capa HTTP usa el límite de visitas de la redirección, que cuenta las visitas de cada cliente en Redis.">
</p>

Las flechas continuas indican qué capa usa a cuál (también las de la caché, la cola y el límite a
Redis); las discontinuas, que la caché, la cola y la base de datos implementan el puerto que define
`application`. Lo que tiene borde discontinuo es opcional. Sin la cola, la caché envuelve directamente a
la base de datos.

La caché de enlaces en Redis (v3, cache-aside,
[ADR 0010](docs/adr/0010-cache-de-enlaces-en-redis-con-cache-aside.md),
[nota](docs/aprendizajes/cache-aside-con-redis.md)) es opcional y solo envuelve la lectura del enlace en la
redirección; el clic se sigue escribiendo en Postgres. Sin `REDIS_URL` o con
`LINK_CACHE_TTL_SECONDS=0`, `main.ts` no la crea y todo va directo a Postgres, como en la demo de
Render. Medida con k6, no se puede afirmar que mejore la redirección
([informe](docs/aprendizajes/prueba-de-carga-y-percentiles.md#informe-sin-caché-contra-con-caché-24)).

La cola de clics (v4, Redis Streams,
[ADR 0012](docs/adr/0012-clics-por-eventos-con-redis-streams.md),
[nota](docs/aprendizajes/cola-de-clics-al-menos-una-vez.md)) es opcional
(`CLICK_QUEUE_ENABLED`, activa en `docker compose`, nunca en Render): la redirección publica el clic
y responde, y un consumidor del mismo proceso lo escribe en Postgres por lotes, al menos una vez y
sin contarlo dos veces gracias a un id de evento. Si Redis falla, el clic se escribe directo. Medida
con k6, **baja el p95 de la redirección de ~41 a ~6 ms con 1 000 enlaces y de ~118 a ~7 ms con uno
solo, pero aplaza las escrituras**: con carga máxima, el contador llegó a ir ~2,5 minutos por detrás
([informe](docs/aprendizajes/prueba-de-carga-cola-de-clics.md)).

El límite de visitas de la redirección (v3, ventana fija de 60 s,
[ADR 0011](docs/adr/0011-rate-limiting-de-la-redireccion-con-ventana-fija-en-redis.md),
[nota](docs/aprendizajes/rate-limiting-con-ventana-fija.md)) cuenta las visitas de cada IP en Redis
dentro del handler de `/:code`, antes de validar el código; al pasarse responde `429` con
`Retry-After` y no cuenta el clic. El resto de rutas no lo usa. Viene desactivado
(`RATE_LIMIT_PER_MINUTE=0`): detrás del proxy de Render todas las visitas llegarían con la IP del
proxy ([aviso](docs/despliegue.md#límite-de-visitas-no-activarlo-detrás-de-un-proxy)). Si Redis
falla, la caché y el límite se saltan y la redirección sigue.

Las dependencias se conectan a mano en [`main.ts`](apps/api/src/main.ts) (composition root): los
tests unitarios usan un repositorio en memoria con el mismo contrato que el de Postgres.

## Cómo funciona la redirección

```mermaid
sequenceDiagram
    participant N as Navegador
    participant C as sv-cortito
    participant D as destino.com
    N->>C: GET /x7k
    Note over C: ¿límite por IP? (opcional, 429) · busca x7k · ¿caducó? · registra el clic
    C-->>N: 302 Location: destino · Cache-Control: no-store
    N->>D: GET /
```

- Códigos aleatorios de 7 caracteres base62 (`crypto`): imposibles de recorrer. La unicidad la
  garantiza la clave primaria y se reintenta si choca.
- `302` y `Cache-Control: no-store`: cada visita pasa por el servidor, así se cuenta y se puede
  caducar.
- El clic se suma con `UPDATE … SET clicks = clicks + 1`: con visitas simultáneas no se pierde
  ninguno.

## Flujo de un clic (v2, con la cola opcional de la v4)

```mermaid
flowchart LR
    R["GET /x7k<br/>(User-Agent)"] --> U["resolveLink<br/>id de evento + dispositivo + hora del reloj"]
    U -- "sin cola, o Redis caído" --> T
    U -- "con cola (opcional)" --> Q["XADD al stream<br/>click-events (Redis)"]
    Q --> K["Consumidor en la API<br/>lotes de hasta 100"]
    K --> T
    subgraph T["Una transacción en PostgreSQL"]
        direction TB
        F["filas en clicks<br/>ON CONFLICT (event_id) DO NOTHING"]
        C["links.clicks + insertadas"]
    end
    T --> S["Estadísticas<br/>por país, dispositivo y hora"]
    S --> P["Panel de analíticas"]
```

- El contador y las filas de clic se escriben en la misma transacción: o todo o nada, así el total y
  el desglose cuadran aunque lleguen 100 visitas a la vez
  ([ADR 0008](docs/adr/0008-tabla-de-clics-junto-al-contador.md),
  [nota](docs/aprendizajes/transaccion-contador-y-fila-de-clic.md)).
- Cada clic lleva un id de evento que nace en la visita: si la cola entrega un evento dos veces, el
  índice único de `event_id` lo cuenta una. Con la cola, la redirección responde sin esperar a
  Postgres y las cifras del panel pueden ir por detrás de las visitas
  ([ADR 0012](docs/adr/0012-clics-por-eventos-con-redis-streams.md)).
- El dispositivo (`desktop`, `mobile`, `tablet`, `other`) se deduce del `User-Agent`; no se guarda
  ni la IP ni el `User-Agent` completo. El país de las visitas reales queda como desconocido.
- `GET /api/links/{code}/stats` lee el contador y las tres agregaciones en una sola transacción
  `REPEATABLE READ`, y agrupa la hora en UTC
  ([nota](docs/aprendizajes/niveles-de-aislamiento-y-hora-utc.md)). Medido con
  `EXPLAIN (ANALYZE, BUFFERS)` sobre 100 000 clics: el índice por `link_code` deja un enlace típico
  en 34 páginas leídas frente a 938 sin él
  ([nota](docs/aprendizajes/explain-de-las-agregaciones.md)).
- En la web, «Ver analíticas» abre un panel bajo la lista con el total y tres tablas con barras
  HTML/CSS (país, dispositivo, hora UTC), sin librería de gráficas y revisado con axe
  ([nota](docs/aprendizajes/graficas-de-barras-accesibles-sin-libreria.md)).

## Cómo levantarlo

Necesitas Docker. Un solo comando levanta Postgres y Redis, aplica las migraciones y arranca la
app (en local, con la caché y el límite de visitas a 600 por minuto activos):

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

Para desarrollar (Node 24 y pnpm; la versión de Node está en `.nvmrc` y la de pnpm en
`packageManager`):

```sh
nvm install 24 && nvm use 24   # la versión de .nvmrc
corepack enable                # instala el pnpm de packageManager
docker compose up -d db        # solo Postgres
cp .env.example .env
pnpm install
pnpm --filter @sv-cortito/api db:migrate
pnpm dev                       # API en :3000 y Vite en :5173, con recarga
```

### Tráfico de prueba con el bot

La demo no tiene visitas reales, así que un bot las simula con una semilla fija: misma semilla,
mismo tráfico. Crea los enlaces `bot-<semilla>-1`, `bot-<semilla>-2`… y les reparte visitas de los
últimos días con pesos por país, dispositivo y hora. Va en proceso y no por HTTP: usa los mismos
casos de uso que la redirección con un reloj simulado, que es lo que permite fechar visitas en el
pasado ([ADR 0009](docs/adr/0009-bot-de-trafico-en-proceso-con-reloj-simulado.md),
[nota](docs/aprendizajes/aleatoriedad-con-semilla-y-reloj-inyectado.md)). Lee la configuración del `.env`, como `db:migrate`: usa `DATABASE_URL`, pero también exige
`ADMIN_API_KEY` porque valida la configuración entera de la API.

```sh
docker compose up --build -d                  # Postgres y la app en :3000, con las migraciones
pnpm --filter @sv-cortito/api bot --seed 42   # 5 enlaces y 500 clics de los últimos 7 días
```

Al terminar imprime, por enlace, los clics por país, dispositivo y hora UTC. Para comprobarlo en
el panel, abre <http://localhost:3000>, introduce la clave y pulsa «Ver analíticas» en un enlace
`bot-42-…`: los números son los mismos que imprimió el bot.

Opciones (todas opcionales):

- `--seed 42`: semilla del generador; también forma parte del alias.
- `--links 5`: enlaces que crea. Los clics se reparten con pesos 1, 1/2, 1/3…: el primero recibe
  muchos y el último pocos, como pasa con los enlaces de verdad.
- `--clicks 500`: clics en total.
- `--days 7`: días completos hacia atrás (UTC) por los que se reparten los clics.
- `--countries ES=35,AR=25,MX=20,US=12,DE=8`: pesos por país, con códigos ISO de dos letras.
- `--devices desktop=35,mobile=55,tablet=8,other=2`: pesos por dispositivo; el que no aparece
  queda con 0.
- `--hours 1,1,1,…`: 24 pesos separados por comas, de las 00 a las 23 UTC (por defecto, un valle
  de madrugada y un pico por la tarde-noche).

Si los enlaces de esa semilla ya existen, el bot no escribe nada y termina con error: usa otra
semilla o vacía la base de datos con `docker compose down -v`.

## Cómo sabremos que funciona

| Comprobación            | Comando                                     | Qué demuestra                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 197 tests unitarios     | `pnpm check` (+ tipos, lint, formato)       | Reglas del dominio, casos de uso y contrato HTTP con los casos límite: alias repetido (409), enlace caducado (410), URL inválida (400), sin clave (401); clasificador de dispositivo con 18 `User-Agent` reales; piezas del bot con semilla fija; 429 con `Retry-After` sin contar el clic y `/health`, `/docs` y `/api` sin 429; límite sin Redis = la API no arranca                                                                                                                                                                            |
| 65 tests de integración | `pnpm test:integration`                     | Contra Postgres y Redis reales: 10 altas simultáneas del mismo alias → gana una; 100 redirecciones simultáneas → contador 100 y 100 filas de clic, también con caché y con la cola; un evento entregado dos veces o reclamado tras una caída cuenta una vez; con Postgres caído los clics esperan en la cola; `byHour` igual con otra zona horaria; estadísticas = resumen del bot; enlace caducado en caché → 410 a su hora; Redis caído o colgado → 302 sin esperar; límite con reloj fijo: la visita N+1 se rechaza con los segundos correctos |
| Prueba de carga         | k6 en compose ([`carga/`](carga/README.md)) | p95 y peticiones por segundo de la redirección sin caché y con caché ([informe](docs/aprendizajes/prueba-de-carga-y-percentiles.md)) y sin cola y con cola ([informe v4](docs/aprendizajes/prueba-de-carga-cola-de-clics.md)); con el límite a 100, 150 visitas desde una IP → 100 × 302 y 50 × 429; bot HTTP: 100 000 visitas con Redis parado a mitad → 100 000 contadas. No corre en el CI                                                                                                                                                     |
| 12 tests E2E            | `pnpm test:e2e` (con `docker compose up`)   | Flujo completo en el navegador, panel de analíticas con números conocidos y accesibilidad WCAG AA (axe) en claro y oscuro                                                                                                                                                                                                                                                                                                                                                                                                                         |
| CI                      | GitHub Actions                              | Todo lo anterior en cada PR, contra la imagen de Docker que se publica                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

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
[despliegue gratuito](docs/adr/0005-desplegar-gratis-en-render-y-neon.md),
[tabla de clics](docs/adr/0008-tabla-de-clics-junto-al-contador.md),
[bot de tráfico](docs/adr/0009-bot-de-trafico-en-proceso-con-reloj-simulado.md),
[caché en Redis](docs/adr/0010-cache-de-enlaces-en-redis-con-cache-aside.md),
[límite de visitas](docs/adr/0011-rate-limiting-de-la-redireccion-con-ventana-fija-en-redis.md),
[cola de clics](docs/adr/0012-clics-por-eventos-con-redis-streams.md). Explicaciones
de cada concepto en [`docs/aprendizajes/`](docs/aprendizajes/); resumen de cada versión en
[`docs/versiones/`](docs/versiones/).

## Cómo lo construí

Con [Claude Code](https://claude.com/claude-code) como compañero de programación, dentro de un
flujo propio: un documento de principios que manda sobre cualquier sugerencia, un briefing antes
de cada tarea, un plan por fases con «cómo sabremos que funciona» en cada una, un control antes
de cada commit (tipos, lint, tests) y decisiones documentadas como ADRs. Los conceptos nuevos
(redirección, índices, concurrencia) quedan explicados en `docs/aprendizajes/`. La IA escribe
rápido; el criterio, la revisión de cada cambio y la responsabilidad sobre el código son míos.

Desde la v2 el proyecto también es un experimento de trabajo con agentes: un equipo de seis
subagentes (producto, implementación, revisión, datos y rendimiento, QA y documentación) sobre
las skills de [Matt Pocock](https://github.com/mattpocock/skills) avanza cada versión por tickets
en su propia rama. Los agentes no mergean a `main`: cada versión llega con un resumen en
`docs/versiones/` que leo y sé explicar antes de publicarla ([ADR 0007](docs/adr/0007-equipo-de-agentes-con-skills-de-pocock.md)).

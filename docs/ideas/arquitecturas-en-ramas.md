# Idea: la misma app en otras arquitecturas, una rama por rediseño

> Estado: **idea para después** (2026-12-06). No hay nada hecho ni nada creado en AWS. Los costes
> son estimaciones aproximadas (us-east-1, bajo demanda) sin verificar con la calculadora de AWS.

## Qué

Tomar sv-cortito tal como queda en `main` tras la v4 y rehacerlo en otras arquitecturas, una por
rama, para ver **qué cambia y por qué** al cambiar de plataforma. Cada rama es un experimento de
aprendizaje: **nunca se fusiona con `main`**. `main` sigue siendo la versión de referencia
(Postgres + Redis + Hono en un contenedor).

La primera rama sería **AWS Amplify**.

## Cómo se organiza

- Antes de empezar, una etiqueta en `main` (`v0.4.0`) como punto de partida común: todas las ramas
  salen de ahí y se comparan contra ella. Numeración con [SemVer](https://semver.org/lang/es/):
  `0.x` mientras la API pueda romper (la v5 con cuentas la cambia), y la versión N del roadmap es
  la `0.N.0`. Las anteriores se etiquetan sobre el merge de cada versión: `v0.1.0` (cierre de la
  v1, `b3790cb`), `v0.2.0` (`5bfbf27`), `v0.3.0` (`cb49026`) y `v0.4.0` (`main` tras la v4).
  `1.0.0` queda para cuando la API se dé por estable. Si la v5 llega a `main` antes de crear una
  rama, esa rama puede salir de `v0.5.0`; lo dice su `ARQUITECTURA.md`.
- Una rama por arquitectura: `arq/amplify`, `arq/ec2-terraform`, `arq/serverless`… Prefijo `arq/`
  para distinguirlas de las ramas cortas que sí se fusionan (`feat/`, `fix/`…).
- Cada rama lleva en su raíz un `ARQUITECTURA.md` con:
  - el diagrama de esa versión;
  - qué cambia respecto a `main` y qué se queda igual (dominio y casos de uso deberían quedar
    intactos: es la prueba de la arquitectura hexagonal);
  - coste estimado y cómo destruirlo todo;
  - qué se aprendió y qué se echa de menos de `main`;
  - las cifras de k6 contra la misma prueba de `carga/`, si se puede medir.
- Un ADR por rama con la decisión de diseño, numerado dentro de la rama.
- En `main`, una sola tabla (en este archivo o en el README) que enlace las ramas y compare
  coste, latencia medida y complejidad.

**Riesgo:** las ramas que no se fusionan se desfasan respecto a `main`. Se acepta: cada rama es una
foto de «cómo sería v4 en X», no una versión que se mantiene. Si un arreglo de `main` hace falta
en una rama, se aplica a mano con `git cherry-pick`.

**Alternativa descartada:** carpetas `arquitecturas/<nombre>/` en `main`. Mezclaría dependencias
y CI de plataformas distintas en el mismo árbol, y el diff contra `main` dejaría de ser legible.

## Ramas candidatas

| Rama                | Arquitectura                                       | Coste aprox./mes | Qué se aprende                                     |
| ------------------- | -------------------------------------------------- | ---------------- | -------------------------------------------------- |
| `arq/amplify`       | Amplify Hosting (web) + backend de Amplify Gen 2   | bajo (por uso)   | Plataforma gestionada de AWS, CI/CD integrado      |
| `arq/ec2-terraform` | Una EC2 con el mismo compose, todo en Terraform    | ~15–20           | VPC, IAM, Session Manager, snapshots, presupuestos |
| `arq/serverless`    | API Gateway + Lambda + SQS + DynamoDB              | ~1–15            | Eventos, pago por uso, modelado en NoSQL           |
| `arq/fargate`       | ECS Fargate + RDS + ElastiCache (ADR 0004 + Redis) | ~65–80           | Contenedores gestionados, ALB, CDN                 |
| `arq/eks`           | Kubernetes, API y consumidor en pods separados     | ~150–250         | Kubernetes, Prometheus, escalado por separado      |

Solo para diseñar en papel (ADR con diagrama y costes, sin desplegar): alta disponibilidad en dos
zonas (~250–400) y multirregión con DynamoDB Global Tables (~500 o más).

## Notas para `arq/amplify` (a confirmar con la documentación de Amplify antes de empezar)

> **Actualización 2026-12-07:** el 2026-11-30 AWS lanzó un Amplify nuevo (Gen 3, Postgres + Better
> Auth + RLS, sin CDK) y Gen 2 deja de ser su recomendación para apps nuevas. Estas notas asumían
> Gen 2. La [investigación](investigacion-amplify-cdk-agentes.md) propone separar `arq/amplify`
> (Gen 3) de una rama `arq/cdk` (CDK puro serverless); se decide antes de crear la rama.

Decidido (2026-12-06): **rediseño completo al estilo Amplify**, no solo alojar la web. Es para
aprender, así que vale cambiar lo que haga falta aunque no sea lo más adecuado para la app.

- **La web** (Vite) en Amplify Hosting: build y despliegue desde la rama.
- **El backend con Amplify Gen 2:** la redirección y el alta como funciones (Lambda), los enlaces y
  los clics en DynamoDB (vía AppSync o desde las funciones). Postgres y Redis desaparecen.
- **Cuentas con Cognito:** email y Google, con el mismo modelo que la idea v5 de `main`
  ([cuentas y demo](v5-cuentas-y-demo.md)). Así se compara una librería de auth propia contra el
  servicio gestionado.
- **Tráfico de la demo:** el bot como Lambda programada con EventBridge contra la cuenta demo.
- **La redirección `/:code`** tiene que llegar a una función: hay que ver cómo lo resuelven las
  reglas de reescritura de Amplify Hosting.
- **La cola de clics** de la v4 no tiene equivalente directo: escribir el clic en la función,
  mandarlo a SQS o usar DynamoDB Streams. Se decide en el ADR de la rama.

Primer paso cuando se retome: el ADR de la rama con el diseño de datos en DynamoDB (claves de
partición para enlaces, clics y estadísticas), que es lo que más cambia respecto a Postgres.

## Fuera de alcance de esta idea

Crear recursos en AWS sin que Santiago lo pida (regla del repo). Cada rama deja su `terraform
destroy` o el equivalente para borrarlo todo.

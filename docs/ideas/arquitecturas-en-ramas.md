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

- Antes de empezar, una etiqueta en `main` (`v4.0.0`) como punto de partida común: todas las ramas
  salen de ahí y se comparan contra ella.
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

- **La web** (Vite) encaja directamente en Amplify Hosting: build y despliegue desde la rama.
- **La API** no encaja tal cual: Amplify Gen 2 orienta el backend a funciones (Lambda) y datos
  gestionados (DynamoDB vía AppSync), no a un servidor Node que corre siempre. Hay dos caminos:
  1. Amplify solo para la web, apuntando a la API que ya existe: aprende poco, cambia poco.
  2. Backend de Amplify: la redirección y el alta como funciones, los enlaces y los clics en
     DynamoDB. Es en la práctica la rama `arq/serverless` con las herramientas de Amplify.
- **La redirección `/:code`** tiene que llegar a una función; hay que ver cómo lo resuelven las
  reglas de reescritura de Amplify Hosting.
- **La cola de clics** de la v4 no tiene equivalente directo: habría que decidir entre escribir el
  clic en la función, mandarlo a SQS o perderlo de vista con un contador en DynamoDB.
- **La clave de administración** podría pasar a Cognito, que Amplify trae integrado.

Primer paso cuando se retome: un ADR en la rama que elija entre los caminos 1 y 2.

## Fuera de alcance de esta idea

Crear recursos en AWS sin que Santiago lo pida (regla del repo). Cada rama deja su `terraform
destroy` o el equivalente para borrarlo todo.

# Investigación: Amplify, CDK y Agent Toolkit for AWS antes de `arq/amplify`

> Fecha: 2026-12-07. Investigación de documentación hecha por tres agentes en paralelo sobre fuentes
> oficiales de AWS, sin instalar ni desplegar nada. **[V]** = comprobado en fuente oficial
> enlazada · **[I]** = inferido o de terceros, hay que comprobarlo. Los precios son los publicados;
> los costes de un proyecto pequeño son estimaciones sin verificar.

## En pocas palabras

- **Amplify cambió de rumbo hace una semana.** El 2026-11-30 AWS presentó un Amplify nuevo, al que
  su guía llama **Gen 3**: PostgreSQL gestionado, autenticación con Better Auth gestionado, una Data
  API compatible con PostgREST y permisos con RLS en SQL. **No usa CDK**: la infraestructura queda
  oculta. Gen 2 (TypeScript sobre CDK, DynamoDB, Cognito) sigue funcionando, pero AWS ya no lo
  recomienda para apps web nuevas. **[V]**
- **CDK encaja con Gen 2, no con Gen 3.** En Gen 2, `backend.createStack()` permite añadir
  cualquier constructo de CDK (SQS, EventBridge Scheduler, Function URL, CloudFront). En Gen 3 no
  hay CDK que escribir. **[V]**
- **Agent Toolkit for AWS existe con ese nombre** (2026-05-06). Es una herramienta para el agente
  de desarrollo (Claude Code): documentación actual de AWS, skills de CDK y Amplify, y llamadas a
  la API con tus credenciales. No es algo que se ejecute dentro de la app. **[V]**
- **Decisión pendiente antes de crear la rama:** qué Amplify. Propuesta al final.

## 1. Amplify Gen 3 (lo nuevo)

- Anuncio «Reintroducing AWS Amplify» (2026-11-30): hosting, PostgreSQL gestionado, auth y Data
  API en un solo servicio, en 9 regiones (Irlanda, Londres y Estocolmo incluidas). Las apps y
  backends existentes siguen funcionando. **[V]**
  [What's New](https://aws.amazon.com/about-aws/whats-new/2026/11/reintroducing-aws-amplify-for-web-apps/)
- CLI `aws amplifygen3`, configuración en `amplify.jsonc`, PostgreSQL 17, Better Auth gestionado
  (email y contraseña, Google, GitHub o un user pool de Cognito), Data API compatible con PostgREST,
  permisos con **políticas RLS en migraciones SQL**, un backend por rama y desarrollo local con
  Docker. **[V]** [Guía](https://docs.aws.amazon.com/amplify/latest/userguide/welcome.html) ·
  [Backend](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.html)
- **No hay migración de Gen 2 a Gen 3.** El hosting de Gen 3 no despliega un backend Gen 2. **[V]**
  [Comparativa](https://docs.aws.amazon.com/amplify/latest/userguide/amplify-gen3-vs-amplify-hosting.html) ·
  [Migración](https://docs.aws.amazon.com/amplify/latest/userguide/migrate-app.html)
- **Redirecciones:** las `routes` de `amplify.jsonc` no sustituyen lo capturado por `:name`; para
  destinos dinámicos remite a middleware o al framework. **[V]**
  [Redirects](https://docs.aws.amazon.com/amplify/latest/userguide/redirects.html). Con React + Vite
  como SPA pura no hay servidor: el 302 de `/:code` necesitaría un framework con SSR o middleware.
  **[I]**
- **Precios:** plan Basic de 0 $ (25 apps, 2 backends, 1 GB de BD por backend, 100 GB de
  transferencia; se pausa al llegar al límite y tras 7 días sin uso), Pro 20 $/mes y Pro Plus
  45 $/mes. Los excesos están desactivados por defecto. **[V]**
  [Precios](https://aws.amazon.com/amplify/pricing/)
- **Críticas de la comunidad [I]:** que abandona Cognito y DynamoDB, que depende de Better Auth
  (según un blog, adquirido por Vercel en 2026; sin verificar) y que activar Gen 3 en una cuenta
  cambia la consola. [InfoQ](https://www.infoq.com/news/2026/12/aws-amplify-relaunch-postgres/) ·
  [Reinforce-lab](https://blog.reinforce-lab.com/en/posts/amplify-gen3/)

**Lectura para sv-cortito [I]:** Gen 3 se parece mucho a lo que ya tiene `main` (Postgres) y a lo
que pide la [idea v5](v5-cuentas-y-demo.md) (cuentas con email y Google, cada cuenta ve solo sus
enlaces → RLS). Enseña plataforma gestionada y RLS, pero casi nada de infraestructura.

## 2. Amplify Gen 2 (el anterior, sobre CDK)

- Code-first en TypeScript: `defineBackend`, `defineAuth`, `defineData` (AppSync + DynamoDB),
  `defineFunction`, `defineStorage`; `npx ampx sandbox` por desarrollador; un stack por rama de Git.
  **[V]** Versiones: `@aws-amplify/backend` 1.25.1 (2026-09-18), `ampx` 1.10.1 (2026-11-25).
  [Releases](https://github.com/aws-amplify/amplify-backend/releases)
- La documentación se contradice: la FAQ dice que siguen comprometidos con Gen 1 y Gen 2 y la guía
  recomienda el Amplify nuevo para apps web nuevas. Gen 1 termina el 2027-05-01. **[V]**
  [FAQ](https://docs.amplify.aws/react/how-amplify-works/faq/)
- **Encaje con el acortador [V]:**
  - Enlaces en DynamoDB con clave `code` (`.identifier(['code'])`) e índice por propietario
    (`.secondaryIndexes`). [Identificadores](https://docs.amplify.aws/react/build-a-backend/data/data-modeling/identifiers/)
  - «Cada cuenta ve solo sus enlaces» con `allow.owner()`. Ojo: por defecto el propietario puede
    reasignar el campo `owner`; hay que protegerlo.
    [Autorización](https://docs.amplify.aws/react/build-a-backend/data/customize-authz/per-user-per-owner-data-access/)
  - Google con `externalProviders` y secretos; acceso de invitado activado por defecto (no sirve
    para `allow.owner()`: para la demo, mejor un usuario demo real).
    [Google](https://docs.amplify.aws/react/build-a-backend/auth/concepts/external-identity-providers/) ·
    [Invitados](https://docs.amplify.aws/react/build-a-backend/auth/concepts/guest-access/)
  - Bot programado: `defineFunction({ schedule: 'every 1h' })` (reglas de EventBridge).
    [Funciones programadas](https://docs.amplify.aws/react/build-a-backend/functions/scheduling-functions/)
  - Funciones en Node 22 por defecto y Node 24 opcional (changelog 1.17.0; la página de
    configuración aún dice Node 18). [Changelog](https://github.com/aws-amplify/amplify-backend/blob/main/packages/backend-function/CHANGELOG.md)
- **El 302 de `/:code` no tiene solución de primera clase.** Opciones: regla 200 de _reverse proxy_
  de Amplify Hosting hacia una Function URL o API Gateway (sin documentar si el 302 llega al
  navegador; **hay que probarlo**), `@aws-amplify/hosting` con rutas a Lambda (incompatible con el
  sandbox), o CloudFront propio. **[V/I]**
  [Rewrites](https://docs.aws.amazon.com/amplify/hosting/userguide/redirect-rewrite-examples.html)
- **Analíticas:** agregar clics por país, dispositivo y hora en DynamoDB obliga a diseñar
  contadores o agregados previos; no hay `GROUP BY`. Es lo que más cambia respecto a la v2. **[I]**

## 3. CDK

- Gen 2 está construido sobre CDK: `backend.createStack('Nombre')` crea un stack propio y
  `backend.<recurso>.resources` expone los constructos L2 y L1 que genera Amplify. **[V]**
  [Recursos propios](https://docs.amplify.aws/react/build-a-backend/add-aws-services/custom-resources/) ·
  [Overrides](https://docs.amplify.aws/react/build-a-backend/add-aws-services/overriding-resources/)
- `aws-cdk-lib` lo instala el proyecto dentro del rango que pide `@aws-amplify/backend`
  (`^2.257.0`). **[V]**
- Piezas para el acortador:
  - Cola de clics: SQS (`SqsEventSource`, sin ejemplo en la doc de Amplify **[I]**) o DynamoDB
    Streams (ejemplo oficial con `EventSourceMapping`). **[V]**
    [Streams](https://docs.amplify.aws/react/build-a-backend/functions/examples/dynamo-db-stream/)
  - Bot: EventBridge Scheduler con L2 en `aws-cdk-lib/aws-scheduler`, que permite apagarlo con
    `enabled: false`. **[V]** [Scheduler](https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_scheduler-readme.html)
  - Redirección: Lambda Function URL (`addFunctionUrl`) o, la más rápida sin medir, **CloudFront
    Function + KeyValueStore** respondiendo el 302 en el edge (sin escritura: los clics saldrían de
    los logs). **[V/I]**
    [KeyValueStore](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/kvs-with-functions.html)
- **Pruebas:** `aws-cdk-lib/assertions` (`Template`, `hasResourceProperties`, snapshots) y
  `cdk diff --fail`. `ampx` no tiene diff ni preview. **[V]**
  [Testing](https://docs.aws.amazon.com/cdk/v2/guide/testing.html) ·
  [cdk diff](https://docs.aws.amazon.com/cdk/v2/guide/ref-cli-cmd-diff.html)
- **cdk-nag v3** (2026-06): API nueva con `Validations.of(app).addPlugins(...)`;
  **`NagSuppressions` desaparece y los tutoriales anteriores están desfasados.** **[V]**
  [cdk-nag](https://github.com/cdklabs/cdk-nag)
- **Coste y borrado:** Budgets solo tiene L1 (`CfnBudget`); conviene en un stack aparte que no
  borre el sandbox. `ampx sandbox delete` ignora las _removal policies_ y borra todo. **[V]**
  [Borrado](https://docs.amplify.aws/react/build-a-backend/add-aws-services/deletion-backup-resources/)
- Frente al Terraform de `infra/aws/`: CDK es TypeScript (el mismo lenguaje del repo, tests en el
  mismo `pnpm check`), sintetiza CloudFormation y AWS guarda el estado; Terraform es HCL
  multiproveedor con estado propio. **[I]**

## 4. Agent Toolkit for AWS

- Anunciado el 2026-05-06 como sucesor de los servidores MCP, plugins y skills de AWS Labs. Cuatro
  piezas: **AWS MCP Server** remoto (búsqueda en la documentación de AWS, regiones, llamadas a la
  API, scripts en un entorno aislado), **skills** (más de 40), **plugins** y ficheros de reglas.
  Sin coste propio; pagas lo que el agente cree. Solo el AWS MCP Server consta como GA. **[V]**
  [Anuncio](https://aws.amazon.com/about-aws/whats-new/2026/05/agent-toolkit/) ·
  [Guía](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/what-is-agent-toolkit.html) ·
  [Repo](https://github.com/aws/agent-toolkit-for-aws)
- **Funciona con Claude Code [V]:** plugin `aws-core` (CDK, CloudFormation, serverless, despliegue,
  facturación), solo el servidor MCP (OAuth o SigV4 con `mcp-proxy-for-aws`) o solo las skills.
  Hay también un plugin específico `aws-amplify` (de `awslabs/agent-plugins`) con un flujo de
  cuatro fases cuya fase de sandbox **despliega recursos reales**.
  [Plugins](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/plugins.html) ·
  [Plugin de Amplify](https://docs.amplify.aws/vue/develop-with-ai/agent-plugins/)
- **Riesgo:** con credenciales de escritura el agente puede crear recursos y gastar. El límite
  real es IAM: las claves de condición `aws:ViaAWSMCPService` / `aws:CalledViaAWSMCP` permiten
  denegar acciones cuando las inicia el agente; el proxy SigV4 tiene `--read-only`. **[V]**
  [Ejemplos IAM](https://docs.aws.amazon.com/agent-toolkit/latest/userguide/security_iam_id-based-policy-examples.html)
- **Encaje propuesto [I]:**
  1. Fase 1, sin credenciales: solo skills o el servidor MCP sin autenticar, para que el agente
     consulte documentación actual. Riesgo prácticamente nulo.
  2. Fase 2, con credenciales: cuenta o perfil de aprendizaje separado, AWS Budgets y una política
     que deniegue la escritura cuando venga del MCP.
  3. Los despliegues (`ampx sandbox`, `cdk deploy`) los lanza Santiago, no el agente (regla del
     repo). El bucle autónomo no recibe credenciales de AWS; los permisos de `.claude/settings.json`
     los decide Santiago.
  4. Un solo plugin al principio (`aws-core` o `aws-amplify`): los servidores solapados confunden
     al agente, según la propia documentación de AWS.
- **Dentro de la app no:** para un agente que analice las estadísticas de los enlaces, la vía de
  Gen 2 es el Amplify AI Kit (`a.conversation()` sobre Bedrock), con coste de Bedrock. Queda como
  idea aparte. **[V]** [AI Kit](https://docs.amplify.aws/react/ai/conversation/tools/)

## 5. Propuesta: dos ramas en vez de una

Gen 2 queda en medio: AWS ya no lo recomienda para apps nuevas y su CDK va envuelto. Para aprender
las dos cosas que interesan, plataforma gestionada nueva y CDK de verdad, propongo separarlas:

| Rama                 | Qué es                                                                                                       | Qué se aprende                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `arq/amplify`        | **Amplify Gen 3**: Postgres gestionado, Better Auth, RLS, Data API; plan gratuito                            | Lo nuevo de AWS, RLS, auth gestionada; adelanta el diseño de cuentas de la v5       |
| `arq/cdk`            | **CDK puro serverless**: Lambda, DynamoDB, SQS, EventBridge Scheduler, CloudFront (+ KeyValueStore), Cognito | CDK de verdad (synth, diff, tests con `Template`, cdk-nag v3), modelado en DynamoDB |
| _(descartada)_ Gen 2 | Amplify Gen 2 con `createStack`                                                                              | Se documenta por qué no: plataforma en retirada de facto y CDK a medias             |

Alternativa si se prefiere una sola rama: Gen 2 con CDK (`createStack`), aceptando que se aprende
una plataforma que AWS ya no recomienda. Lo decide Santiago; la decisión va al primer ADR de la
rama.

## Lo que no se pudo comprobar

- Si el _reverse proxy_ de Amplify Hosting reenvía el 302 del origen al navegador.
- Cómo hacer el 302 dinámico de `/:code` en Gen 3 sin un framework con SSR.
- El estado de soporte de Gen 2 a medio plazo (no hay calendario de retirada publicado).
- Si cdk-nag y `Template` funcionan directamente sobre `defineBackend`.
- Precios de DynamoDB, Lambda, Cognito y AppSync para este caso.
- El nombre exacto de la skill de Amplify dentro del Agent Toolkit y si `aws-core` sustituye al
  plugin `aws-amplify`.

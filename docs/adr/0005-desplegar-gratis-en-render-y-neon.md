# ADR 0005: Desplegar gratis en Render y Neon

- Fecha: 2026-11-29
- Estado: Aceptada

## Contexto

La v1 necesita una URL pública para darse por publicada, pero no quiero pagar un coste fijo por
una demo de portfolio. El despliegue en AWS del [ADR 0004](0004-desplegar-en-aws-con-ecs-fargate-rds-y-cloudfront.md)
cuesta ~45-55 USD/mes y queda aparcado. La app ya es una imagen de Docker que pasa el CI, así que
lo ideal es desplegar esa misma imagen sin cambiar código.

## Decisión

**Render (plan gratuito) para la app y Neon (plan gratuito) para PostgreSQL.**

- Render construye el `Dockerfile` del repo y lo publica con HTTPS en `*.onrender.com`. La
  configuración vive en `render.yaml` (Blueprint), versionada con el código.
- Solo despliega commits de `main` con el CI en verde (`autoDeployTrigger: checksPass`).
- Las migraciones corren al arrancar el contenedor, como en local.
- Neon da la base de datos. Región: AWS `us-east-2` (Ohio), la misma zona que el servicio de
  Render, para no añadir latencia en cada consulta.
- Conexión con `sslmode=verify-full`: TLS verificando el certificado de Neon.
- `ADMIN_API_KEY` la genera Render; la URL de la base de datos y la URL pública se introducen en
  su panel (nunca en el repo).
- Un workflow (`smoke.yml`) comprueba la URL pública a mano y una vez al día.

Límites del plan gratuito (documentación oficial consultada el 2026-11-29):

- **Render**: 0,1 CPU y 512 MB; se duerme tras 15 min sin tráfico y despertar tarda ~1 min;
  750 horas al mes por workspace.
- **Neon**: se suspende tras 5 min sin uso; 100 horas de cómputo y 1 GB por proyecto al mes; al
  agotar el cómputo se suspende hasta el mes siguiente, sin borrar datos.

## Alternativas consideradas

- **AWS ECS + RDS (ADR 0004)**: la versión «de empresa», pero con coste fijo. Se queda en
  `infra/aws/`, validada en CI, por si se despliega más adelante.
- **Base de datos gratuita de Render**: caduca a los 30 días; Neon no.
- **Cloudflare Workers + Neon**: también gratis y sin dormirse, pero obliga a cambiar el
  arranque y el driver de Postgres; Render usa la imagen tal cual.
- **Un VPS barato (~5 USD/mes)**: no se duerme, pero ya no es gratis y hay que mantenerlo.

## Consecuencias

- Positivas: coste 0; misma imagen que en CI; HTTPS y despliegue continuo sin infraestructura
  propia; se puede clonar el repo y desplegarlo igual con «New Blueprint» en Render.
- Negativas / lo que acepto: la primera visita tras 15 min tarda ~1 min; 0,1 CPU no sirve para
  las pruebas de carga de la v3 (habrá que medir en local o en un entorno temporal); dependo de
  las condiciones de dos planes gratuitos que pueden cambiar.
- Cuándo revisarla: en la v3, si hace falta un entorno estable para medir; o si cambian los
  planes gratuitos.

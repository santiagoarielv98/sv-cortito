# ADR 0004: Desplegar en AWS con ECS Fargate, RDS y CloudFront

- Fecha: 2026-11-29
- Estado: Aparcada (2026-11-29): preparada en `infra/aws/` pero no aplicada por coste; el
  despliegue activo es el del [ADR 0005](0005-desplegar-gratis-en-render-y-neon.md)

## Contexto

La v1 necesita una URL pública. Tengo saldo en AWS y está bien gastar algo; si un día no puedo
mantenerlo, se destruye y queda el repo. La v3 hará pruebas de carga, así que el entorno tiene que
ser estable y medible. Los principios piden infraestructura como código, credenciales de CI por
OIDC, vuelta atrás probada, logs, una alarma y un presupuesto con aviso
(`docs/principios.md` §6).

## Decisión

**CloudFront → ALB → ECS Fargate (1 tarea ARM) → RDS PostgreSQL**, todo con Terraform en
`infra/aws/`, y despliegue de la app desde GitHub Actions con OIDC.

- **CloudFront** da HTTPS desde el primer día sin dominio (`https://dxxxx.cloudfront.net`), sin
  caché (`CachingDisabled`) y reenviando todas las cabeceras (incluida `Authorization`). El dominio
  propio se añade después con un certificado ACM.
- **ALB** solo acepta tráfico de CloudFront (lista de prefijos gestionada por AWS).
- **Fargate** en subredes públicas con IP pública: evita un NAT Gateway (~32 USD/mes). El grupo
  de seguridad solo admite tráfico del ALB.
- **RDS** `db.t4g.micro` en subredes privadas, cifrada, 7 días de backups, protección contra
  borrado. Conexión TLS sin verificar el certificado (`sslmode=no-verify`): el tráfico va cifrado
  dentro de la VPC; verificar con el CA de RDS queda para más adelante.
- **Secretos** (`DATABASE_URL`, `ADMIN_API_KEY`) generados por Terraform en SSM Parameter Store
  y entregados a la tarea por ECS. Quedan en el estado de Terraform: bucket S3 privado y cifrado.
- **Despliegue**: CI construye la imagen ARM, la sube a ECR y registra una revisión nueva de la
  tarea. ECS hace un despliegue progresivo con _circuit breaker_: si la tarea nueva no pasa
  `/health`, vuelve sola a la anterior. Las migraciones corren al arrancar el contenedor.
- **Operación**: logs en CloudWatch (14 días), alarma por email si no hay tareas sanas, y
  presupuesto mensual con aviso por email.
- Región `us-east-1`: la más barata y la que exige CloudFront para los certificados.

Coste estimado (no verificado con la calculadora de AWS): ~45-55 USD/mes, la mayor parte en el
ALB, RDS y las IPv4 públicas.

## Alternativas consideradas

- **Una EC2 con Docker Compose** (~12-15 USD/mes): mucho más barata, pero backups, parches y TLS
  a mano, y no se parece a lo que uso en una empresa.
- **App Runner**: más simple, pero menos control de red y de despliegue, y lo que aprendo no se
  traslada a ECS.
- **Lambda + API Gateway**: el modelo de conexiones a Postgres y los arranques en frío
  ensuciarían las mediciones de la v3.
- **Subredes privadas con NAT Gateway**: más «de libro», pero duplica el coste fijo para una sola
  tarea.

## Consecuencias

- Positivas: HTTPS inmediato, despliegue sin claves guardadas, vuelta atrás automática, todo
  reproducible y destruible con `terraform destroy`.
- Negativas / lo que acepto: coste fijo aunque nadie lo use; dos saltos de red (CloudFront y ALB)
  que sumarán latencia en las mediciones; TLS hacia RDS sin verificación de certificado.
- Cuándo revisarla: si el coste no se justifica tras la v3 (pasar a EC2 o apagar), o si las
  mediciones muestran que CloudFront domina la latencia (medir contra el ALB directamente).

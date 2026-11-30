# Despliegue en AWS (preparado, no desplegado)

> **Estado:** esta infraestructura está escrita y validada en CI (`terraform validate`), pero no
> está aplicada: el despliegue activo es el gratuito de Render + Neon ([ADR 0005](../../docs/adr/0005-desplegar-gratis-en-render-y-neon.md),
> [guía](../../docs/despliegue.md)). Es la versión «de empresa» del despliegue.

> Arquitectura y porqués en el [ADR 0004](../../docs/adr/0004-desplegar-en-aws-con-ecs-fargate-rds-y-cloudfront.md).
> Coste estimado: ~45-55 USD/mes mientras esté encendido (sin verificar con la calculadora de AWS).

```
https://dxxxx.cloudfront.net ──► CloudFront (HTTPS, sin caché)
                                    │ solo CloudFront puede entrar
                                    ▼
                                  ALB ──► ECS Fargate: 1 tarea ARM (la imagen del Dockerfile)
                                                │  logs → CloudWatch · secretos ← SSM
                                                ▼
                                  RDS PostgreSQL (subred privada, backups 7 días)

GitHub Actions ──OIDC──► rol sv-cortito-deploy ──► ECR (imagen) + ECS (revisión nueva)
```

## Qué hace falta

- Una cuenta de AWS **personal** (no la del trabajo) y un perfil de la CLI con permisos de
  administrador en ella. Lo más cómodo es IAM Identity Center: `aws configure sso --profile cortito`.
- Terraform ≥ 1.10 (`winget install Hashicorp.Terraform`).
- `gh` con sesión iniciada, para guardar las variables del repositorio.

En PowerShell, para que todos los comandos usen ese perfil:

```powershell
$env:AWS_PROFILE = 'cortito'
aws sts get-caller-identity
```

## Primera vez

### 1. Bucket para el estado de Terraform

```powershell
terraform -chdir=infra/aws/bootstrap init
terraform -chdir=infra/aws/bootstrap apply
```

Anota `state_bucket`. Este paso se hace una sola vez; su estado queda en local.

### 2. Infraestructura

```powershell
Copy-Item infra/aws/app/backend.hcl.example infra/aws/app/backend.hcl          # pon el bucket del paso 1
Copy-Item infra/aws/app/terraform.tfvars.example infra/aws/app/terraform.tfvars  # pon tu email
terraform -chdir=infra/aws/app init -backend-config=backend.hcl
terraform -chdir=infra/aws/app plan
terraform -chdir=infra/aws/app apply
```

Tarda unos 15 minutos (RDS y CloudFront son lentos). Después:

- **Confirma el email de AWS Notifications**: sin eso no llegan las alarmas.
- La alarma «sin tareas sanas» saltará al principio: todavía no hay imagen. Es normal.

### 3. Variables del repositorio

```powershell
gh variable set AWS_DEPLOY_ROLE_ARN --body (terraform -chdir=infra/aws/app output -raw deploy_role_arn)
gh variable set PUBLIC_URL --body (terraform -chdir=infra/aws/app output -raw public_url)
gh variable set AWS_REGION --body us-east-1
```

Son variables, no secretos: el ARN de un rol no da acceso por sí solo; solo los workflows de
`main` de este repositorio pueden asumirlo (OIDC).

### 4. Primer despliegue

```powershell
gh workflow run deploy-aws.yml
gh run watch
```

El workflow solo se ejecuta a mano: así no compite con el despliegue de Render.

### 5. Entrar en la interfaz

La clave de administración la generó Terraform:

```powershell
aws ssm get-parameter --with-decryption --name /sv-cortito/admin-api-key --query Parameter.Value --output text
```

## Operación

| Necesito…                          | Cómo                                                                                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ver logs                           | `aws logs tail /ecs/sv-cortito --follow`                                                                                                                              |
| Volver a la versión anterior       | Automático si la nueva no pasa `/health`. A mano: `aws ecs update-service --cluster sv-cortito --service sv-cortito --task-definition sv-cortito:<revisión anterior>` |
| Cambiar la infraestructura         | Editar `infra/aws/app`, `terraform plan`, revisar y `terraform apply`                                                                                                 |
| Cambiar la clave de administración | `terraform -chdir=infra/aws/app apply -replace=random_password.admin_api_key` y volver a desplegar                                                                    |

## Apagarlo todo

RDS tiene protección contra borrado para que no se pierdan datos por error:

1. En `infra/aws/app/database.tf`, `deletion_protection = false` y `terraform apply`.
2. `terraform -chdir=infra/aws/app destroy` (deja una instantánea final de la base de datos, que
   también cuesta: bórrala en la consola si no la quieres).
3. El bucket del estado (`infra/aws/bootstrap`) tiene `prevent_destroy`: se borra a mano si hace falta.

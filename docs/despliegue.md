# Despliegue gratuito: Render + Neon

> Por qué así: [ADR 0005](adr/0005-desplegar-gratis-en-render-y-neon.md). Coste: 0 USD dentro de
> los planes gratuitos. La alternativa en AWS (preparada, no desplegada) está en
> [`infra/aws/`](../infra/aws/README.md).

```
navegador ──HTTPS──► Render: servicio web (la imagen del Dockerfile)
                        │  arranca: migraciones → API + interfaz
                        ▼
                     Neon: PostgreSQL (AWS us-east-2, se suspende sin uso)

push a main ──► CI en verde ──► Render construye y despliega solo
```

Funciona igual si clonas el repo: todo lo personal (URL, clave, base de datos) se introduce en los
paneles, no en el código.

## 1. Base de datos en Neon

1. Crea una cuenta en <https://neon.com> y un proyecto. Región: **AWS US East 2 (Ohio)**.
2. Copia la cadena de conexión (**Connection string**, sin el pooler).
3. Cambia `sslmode=require` por **`sslmode=verify-full`**. Con el driver `pg` ya significan lo
   mismo, pero así es explícito y desaparece el aviso de seguridad al arrancar.

Queda algo así (es un ejemplo, no una credencial):

```
postgresql://usuario:contraseña@ep-ejemplo-123456.us-east-2.aws.neon.tech/neondb?sslmode=verify-full
```

## 2. Servicio en Render

1. Crea una cuenta en <https://render.com> y conecta tu GitHub.
2. **New → Blueprint** y elige el repositorio. Render lee `render.yaml`.
3. Te pedirá dos valores:
   - `DATABASE_URL`: la cadena del paso 1.
   - `PUBLIC_BASE_URL`: `https://<nombre-del-servicio>.onrender.com`. Si el nombre ya estaba
     cogido, Render le añade un sufijo: corrígelo después en **Environment** con la URL real.
4. Aplica. El primer build tarda unos minutos; al arrancar, el contenedor aplica las migraciones.

## 3. Comprobarlo

```powershell
curl.exe https://<tu-servicio>.onrender.com/health
```

La clave de administración la generó Render: **Environment → ADMIN_API_KEY → mostrar**. Con ella
entras en la interfaz.

Para el smoke test diario de GitHub Actions:

```powershell
gh variable set PUBLIC_URL --body https://<tu-servicio>.onrender.com
gh workflow run smoke.yml
```

## Día a día

| Necesito…                    | Cómo                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| Desplegar                    | Merge a `main`: Render despliega cuando el CI pasa                                                       |
| Ver logs                     | Panel de Render → **Logs**                                                                               |
| Volver a la versión anterior | Panel de Render → **Events** → _Rollback_ (en el plan gratuito, a uno de los dos despliegues anteriores) |
| Cambiar la clave             | **Environment** → editar `ADMIN_API_KEY` (mínimo 32 caracteres) y guardar: redespliega solo              |

## Lo que hay que saber del plan gratuito

- **Se duerme** tras 15 minutos sin visitas: la siguiente tarda ~1 minuto en responder. Neon
  también se suspende (5 min) y tarda un momento en despertar (la API espera hasta 5 s).
- **No sirve para medir rendimiento** (0,1 CPU): las pruebas de carga de la v3 irán en otro sitio.
- Límites y condiciones en el ADR 0005; pueden cambiar, revísalos en la web de cada proveedor.

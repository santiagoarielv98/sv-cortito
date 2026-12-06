# Despliegue gratuito: Render + Neon

> Por qué así: [ADR 0005](adr/0005-desplegar-gratis-en-render-y-neon.md). Coste: 0 USD dentro de
> los planes gratuitos. La alternativa en AWS (preparada, no desplegada) está en
> [`infra/aws/`](../infra/aws/README.md).

```mermaid
flowchart LR
    browser([Navegador]) -->|HTTPS| render["Render · servicio web<br/>imagen del Dockerfile<br/>migraciones → API + interfaz"]
    render --> neon[("Neon · PostgreSQL<br/>AWS us-east-2")]
    push([push a main]) --> ci{"¿CI en verde?"}
    ci -->|sí| render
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

## Redis: opcional y fuera de Render

La caché de enlaces de la v3 ([ADR 0010](adr/0010-cache-de-enlaces-en-redis-con-cache-aside.md))
usa Redis **solo si existe `REDIS_URL`**. En Render no se define: no hay Redis alojado, no hay
coste y la app se comporta exactamente como en la v2 (`render.yaml` no cambia). Redis corre en
local con `docker compose` y en el CI.

Si algún día se quiere caché en la demo pública, basta con un Redis alojado y añadir `REDIS_URL`
en **Environment**. Si Redis cae, la redirección sigue leyendo de Postgres (fallo abierto).

## Variables de entorno

La fuente de verdad es el esquema de
[`apps/api/src/config.ts`](../apps/api/src/config.ts): si una variable no es válida, la API no
arranca y dice cuál.

| Variable                 | Obligatoria | Por defecto             | Efecto                                                                                                                                                                                                                                 |
| ------------------------ | ----------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`           | Sí          | —                       | Conexión a Postgres (`postgres://` o `postgresql://`)                                                                                                                                                                                  |
| `ADMIN_API_KEY`          | Sí          | —                       | Clave de la API de administración (`/api/*`); 32 caracteres como mínimo                                                                                                                                                                |
| `PUBLIC_BASE_URL`        | No          | `http://localhost:3000` | URL pública con la que se construyen los enlaces cortos (`http` o `https`)                                                                                                                                                             |
| `PORT`                   | No          | `3000`                  | Puerto en el que escucha la API                                                                                                                                                                                                        |
| `LOG_LEVEL`              | No          | `info`                  | Nivel de log de pino (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`)                                                                                                                                                    |
| `WEB_DIST_DIR`           | No          | Sin definir             | Carpeta con la web compilada que sirve la API; la imagen Docker ya la define                                                                                                                                                           |
| `REDIS_URL`              | No          | Sin definir             | Redis para la caché de enlaces (`redis://` o `rediss://`). Sin ella no hay caché, como en la v2                                                                                                                                        |
| `LINK_CACHE_TTL_SECONDS` | No          | `300`                   | Segundos que un enlace se queda en la caché. `0` la desactiva aunque haya `REDIS_URL` (entero, mínimo 0)                                                                                                                               |
| `RATE_LIMIT_PER_MINUTE`  | No          | `0`                     | Visitas por minuto y cliente (IP del socket) a la redirección; al superarlo, 429. `0` lo desactiva. Mayor que 0 exige `REDIS_URL` o la API no arranca                                                                                  |
| `CLICK_QUEUE_ENABLED`    | No          | `false`                 | `true`: la redirección publica el clic en un stream de Redis y un consumidor de la propia API lo escribe en Postgres después (si Redis falla, se escribe directo). Solo `true` o `false`; `true` exige `REDIS_URL` o la API no arranca |

## Límite de visitas: no activarlo detrás de un proxy

`RATE_LIMIT_PER_MINUTE` identifica a cada cliente por la **IP del socket**, la de quien abre la
conexión con la API. Detrás de un proxy, como el de Render, esa IP es la del proxy: todas las
visitas compartirían un solo contador y, al llegar al límite, la redirección respondería 429 a
todo el mundo. Por eso vale `0` por defecto y **no debe activarse en Render** (ni detrás de otro
proxy o balanceador) hasta resolver cómo identificar al cliente. No se lee `X-Forwarded-For`:
cualquiera puede inventarla si llega a la app sin pasar por el proxy.

En local (`docker compose`) no hay proxy delante y compose lo activa con 600 visitas por minuto.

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

# Idea: v5 · cuentas, una cuenta demo con tráfico y mis enlaces privados

> Estado: **aparcada** (2026-12-08): el proyecto se cerró en `v0.4.0` sin hacerla; queda como
> referencia. Escrita el 2026-12-06, candidata a v5 en `main`. Sin spec ni tickets: cuando
> se retome, el agente `producto` la convierte en `docs/specs/v5.md`.

## Problema

Hoy la demo pública tiene una sola clave de administración: quien la visita no puede crear
enlaces y ve el panel vacío. Para el portfolio falta algo que se pueda **probar en un minuto** y
datos que **muestren las analíticas funcionando**. Además, Santiago quiere usar el acortador para
sus propios enlaces sin que otros vean o gestionen los suyos.

## Qué

1. **Cuentas**: registro e inicio de sesión con email y con Google.
2. **Cada cuenta ve y gestiona solo sus enlaces** (listado, estadísticas, alta). La redirección
   `/:code` sigue siendo pública: es un acortador.
3. **Cuenta demo** con un botón «Probar la demo» que entra sin registrarse. Tiene enlaces de
   ejemplo con tráfico simulado y en ella se puede crear y probar.
4. **Tráfico simulado programado**: el bot de la v2 se ejecuta cada cierto tiempo contra los
   enlaces de la cuenta demo, para que el panel siempre tenga datos recientes.
5. **Mi cuenta personal**: la de Santiago, con sus enlaces, invisibles para el resto.

## Cambio de rumbo que exige un ADR

El roadmap decidió el 2026-11-29 **«Sin cuentas»**: una clave de administración protege crear y
listar para que **la demo no se use para phishing**. Abrir el registro reabre ese riesgo, así que
la v5 necesita un ADR que lo sustituya con límites, por ejemplo:

- Enlaces de la cuenta demo y de cuentas nuevas: caducidad corta (24 h) y cuota baja.
- La cuenta demo solo puede apuntar a dominios de una lista permitida, o sus enlaces muestran una
  página intermedia («vas a salir a …») en vez de redirigir directamente.
- La cuenta demo se reinicia periódicamente.
- El límite de visitas de la v3 activado en la demo pública.

## Decisiones abiertas (para la spec)

- **Librería de autenticación** en `main` (Hono + Drizzle + Postgres): evaluar opciones con
  sesiones en la propia base de datos y proveedores OAuth. En `arq/amplify` la misma función la
  hace Cognito: buena comparación.
- **Email**: inicio de sesión con contraseña o con enlace mágico. El enlace mágico necesita un
  proveedor de envío de correo (coste y alta a evaluar).
- **Google**: necesita crear un cliente OAuth en Google Cloud y guardar sus credenciales como
  secretos en Render. **Paso manual de Santiago** (credenciales).
- **Dónde corre el bot programado**: en `main`, un cron gratuito (GitHub Actions programado o un
  cron de Render) llamando a la API de la demo; en `arq/amplify`, una Lambda con EventBridge.
- **Migración**: los enlaces actuales pasan a la cuenta de Santiago; la clave de administración
  desaparece o queda solo para tareas internas.
- **Qué ve un visitante sin cuenta**: la portada con el botón de la demo y un resumen de lo medido.

## Hecho cuando (borrador)

- Un visitante entra en la demo con un clic, ve un panel con datos de las últimas horas, crea un
  enlace, lo visita y ve el clic contado.
- Una cuenta no puede leer ni modificar los enlaces de otra (tests de integración y e2e).
- Los límites contra phishing del ADR tienen test.
- e2e con axe de las páginas nuevas (registro, inicio de sesión, demo) en claro y oscuro.

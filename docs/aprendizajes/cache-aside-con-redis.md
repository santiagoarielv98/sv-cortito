# Cache-aside con Redis: la lectura del enlace

> 2026-12-05 · v3 · #23 (implementación) y #24 (medición) · decisión en
> [ADR 0010](../adr/0010-cache-de-enlaces-en-redis-con-cache-aside.md)

## En pocas palabras

Desde la v3, si hay Redis configurado, la redirección busca el enlace primero en Redis y solo va a
Postgres si no está; lo que lee de Postgres lo guarda en Redis con caducidad (TTL) para la próxima
visita. Es el patrón **cache-aside**: la aplicación consulta la caché a un lado de la base de
datos, y la rellena ella misma cuando falla. Solo afecta a la **lectura** del enlace; el clic se
sigue escribiendo en Postgres en cada visita. Si Redis falla, se lee de Postgres y la redirección
sigue funcionando.

Medido con k6 (#24): la caché acertó el 98,0–98,8 % de las lecturas en las que se midió, pero **no se puede afirmar que
mejore la redirección** con los datos que hay
([informe](prueba-de-carga-y-percentiles.md#informe-sin-caché-contra-con-caché-24)).

## La analogía

Un recepcionista al que le preguntan extensiones de teléfono. La guía completa está en un archivo
al fondo de la oficina (Postgres): siempre tiene la respuesta, pero hay que ir a buscarla. Así que
apunta en una libreta junto al teléfono (Redis) cada extensión que le piden:

- Si la extensión está en la libreta, contesta al momento (**acierto**).
- Si no, va al archivo, contesta y la apunta (**fallo** y relleno).
- Cada apunte se tacha a los 5 minutos (**TTL**), para que la libreta no crezca sin fin.
- Si un día no encuentra la libreta, va al archivo para todo: más lento, pero nadie se queda sin
  respuesta (**fallo abierto**).
- Si le piden una extensión que no existe, no apunta «no existe» (**sin caché negativa**): si
  mañana la crean, la encontrará en el archivo.

## El flujo

```mermaid
flowchart TD
    V["GET /x7k → resolveLink → findByCode(x7k)"] --> L{"¿cliente de Redis listo?"}
    L -- no --> P
    L -- sí --> G["Redis: GET link:x7k<br/>(máx. 200 ms)"]
    G -- "está y valida" --> E["enlace"]
    G -- "no está, error, vence<br/>o JSON no válido" --> P["Postgres: SELECT<br/>por clave primaria"]
    P -- "existe" --> E
    P -.->|"en segundo plano,<br/>sin esperar"| S["Redis: SET link:x7k … EX TTL"]
    P -- "no existe" --> N["null → 404<br/>(no se guarda nada)"]
    E --> R["resolveLink: ¿caducó? → 410<br/>si no: clic en Postgres → 302"]
```

## Cómo está hecho aquí

- **Un decorador del puerto `LinkRepository`**
  ([`cached-link-repository.ts`](../../apps/api/src/infrastructure/cache/cached-link-repository.ts)):
  recibe el repositorio de Postgres y devuelve otro con la misma forma. Copia todos sus métodos
  (`...links`) y sustituye solo `findByCode`. El caso de uso `resolveLink`, el dominio y los tests
  unitarios no saben que hay caché.
- **Se conecta en el composition root** ([`main.ts`](../../apps/api/src/main.ts)): solo si hay
  `REDIS_URL` y `LINK_CACHE_TTL_SECONDS` es mayor que 0. Si no, `main.ts` no crea el cliente de
  Redis y usa el repositorio de Postgres tal cual, como en la v2. Por eso la demo de Render, sin
  Redis, no cambia.
- **Clave y valor**: la clave es `link:<código>` y el valor, el enlace en JSON. Al leerlo se
  valida con un esquema de Zod que convierte `createdAt` y `expiresAt` en `Date`: JSON no tiene
  fechas y, sin convertirlas, `isExpired` compararía un texto con una fecha, daría `false` sin
  error y un enlace caducado seguiría redirigiendo. Un valor que no valida se trata como un fallo:
  se lee de Postgres y se sobrescribe.
- **Guardar sin esperar**: tras leer de Postgres, el `SET` se lanza con `void` y la visita no lo
  espera. Un `SET` lento no frena la redirección; a cambio, varias visitas simultáneas al mismo
  código pueden llegar antes de que se guarde y leer también de Postgres. Es la explicación
  probable, no comprobada, de los fallos de más en la medición: 1 032 por bloque frente a 1 001
  enlaces en las rondas 2 y 3, y 1 039 frente a 1 000 en la ronda 1, que solo cubre `reparto`.
- **El clic no cambia**: `resolveLink` sigue comprobando la caducidad con su reloj (un enlace en
  caché responde 410 a su hora) y sigue registrando el clic en Postgres con la transacción
  `UPDATE` + `INSERT` ([nota](transaccion-contador-y-fila-de-clic.md)).
- **Tests de integración contra Postgres y Redis reales**
  ([`cached-link-repository.integration.test.ts`](../../apps/api/src/infrastructure/cache/cached-link-repository.integration.test.ts)):
  segunda lectura servida desde Redis con TTL, sin caché negativa, 410 a su hora con el enlace en
  caché, 100 redirecciones concurrentes con contador 100, y redirección sin esperas con Redis caído
  o colgado.

## El TTL

`LINK_CACHE_TTL_SECONDS`, 300 s por defecto; `0` desactiva la caché aunque haya Redis, que es lo
que permite comparar con y sin caché en el mismo commit
([`carga/sin-cache.env`](../../carga/sin-cache.env) y
[`carga/con-cache.env`](../../carga/con-cache.env)).

Normalmente el TTL limita cuánto tiempo puedes servir un dato viejo. Aquí no hace falta para eso,
porque los enlaces no se editan: el TTL solo **acota la memoria**. Un enlace que nadie visita en 5
minutos sale de Redis solo.

## Sin invalidación ni caché negativa

- **Sin invalidación**: no hay rutas para editar ni borrar un enlace, así que lo guardado en Redis
  nunca deja de ser correcto (salvo `clicks`, abajo). Si algún día se pueden editar, habrá que
  borrar la clave al cambiar el enlace; el ADR 0010 lo deja como motivo para revisarlo.
- **Sin caché negativa**: un código que no existe no se guarda como «no existe». Así, un enlace
  creado justo después de una visita fallida funciona al momento. El precio: quien recorra códigos
  al azar llega siempre a Postgres. Eso lo debería frenar el rate limiting, no la caché.

## Fallo abierto

La caché es una mejora de rendimiento: si falla, la redirección no puede fallar con ella.

- `main.ts` no espera a que Redis conecte: la API arranca aunque Redis no esté, y la caché empieza
  a funcionar cuando conecta.
- El cliente ([`redis-client.ts`](../../apps/api/src/infrastructure/cache/redis-client.ts)) usa
  `disableOfflineQueue`: sin conexión, un comando falla al momento en vez de quedarse en cola. Y
  mientras el cliente no está listo, el decorador ni lo intenta y va a Postgres.
- Cada `GET` y `SET` compite contra un temporizador de **200 ms**: un Redis que acepta la conexión
  pero no contesta no frena la visita más de eso. La opción `timeout` de node-redis no sirve,
  porque solo cubre la espera hasta enviar el comando, no la respuesta.
- Un solo `warn` por racha de fallos (`link cache failing…`), no uno por visita: con Redis
  colgado, cada visita fallaría y llenaría los logs.

El coste aceptado: con Redis colgado, cada visita paga hasta 200 ms antes de ir a Postgres mientras
dure el cuelgue. Un _circuit breaker_ lo evitaría; queda como pregunta abierta en el ADR 0010.

## El `clicks` que va por detrás

El enlace guardado en Redis incluye `clicks`, el contador del momento en que se guardó. Leído de la
caché, ese número puede ir hasta un TTL por detrás del real. No importa porque **nadie lo lee por
ese camino**: la redirección no usa `clicks`, y el listado y las estadísticas leen el contador con
otros métodos que no pasan por la caché. Está escrito en el puerto
([`ports.ts`](../../apps/api/src/application/ports.ts)) para que quien use `findByCode` en el
futuro lo sepa.

## Qué dijo la medición

Informe completo en
[prueba de carga y percentiles](prueba-de-carga-y-percentiles.md#informe-sin-caché-contra-con-caché-24).
Mismo commit y máquina, 3 rondas alternadas, 50 VU:

- La caché **funcionó donde se midió**: 98,7 y 98,8 % de aciertos en los bloques completos de las
  rondas 2 y 3, y 98,0 % en `reparto` de la ronda 1 (de su `caliente` no se leyeron los
  contadores); ningún aviso de fallo; `dbsize` 1 000 tras `reparto` y 1 001 tras `caliente`.
- En `reparto` (1 000 enlaces), mediana de 1 569,3 req/s con caché frente a 1 453,9 sin ella, pero
  el rango con caché (1 238,4–1 804,0) contiene todos los valores sin caché: **diferencia dentro
  del ruido**.
- En `caliente` (un enlace), mediana de 457,4 frente a 398,6 req/s, pero la configuración sin
  caché quedó por debajo de la línea base de la v2 (468,4) sin explicación, y la configuración con
  caché corrió siempre después de la sin caché: **no se puede separar el efecto de la caché del
  entorno**.

Es lo que cabe esperar al quitar una `SELECT` por clave primaria de una petición que además espera
turno en el pool y escribe una transacción, aunque dónde se va el tiempo tampoco se midió.

## Trade-offs (cuándo NO)

- **Cuando la lectura no es el cuello.** Aquí cada visita escribe en Postgres; una caché de
  lecturas no quita ese coste. Antes de añadirla, mide dónde se va el tiempo.
- **Cuando el dato cambia a menudo y debe estar al día.** Sin invalidación, servirías datos viejos
  durante un TTL; con invalidación, cada escritura toca dos sistemas y aparecen carreras (borrar la
  clave mientras otro la está rellenando con el valor antiguo).
- **Cuando una pieza más cuesta más de lo que ahorra.** Redis es otro servicio que desplegar,
  vigilar y pagar. Aquí es opcional precisamente por eso: la demo gratuita no lo tiene.
- **Alternativas**: una caché en memoria del proceso (sin red, pero una copia por instancia y se
  pierde en cada despliegue) o write-through, guardar al crear el enlace (sin primer fallo, pero
  llena Redis de enlaces que quizá nadie visite). Descartadas en el ADR 0010.

## Preguntas de entrevista (con respuesta)

1. **«¿Qué es cache-aside y en qué se diferencia de write-through?»** — En cache-aside la
   aplicación mira primero la caché; si no está, lee de la base de datos y la guarda ella misma.
   La caché solo tiene lo que alguien ha pedido. En write-through se escribe en la caché a la vez
   que en la base de datos: no hay primer fallo, pero se guarda todo, se pida o no. Elegí
   cache-aside porque muchos enlaces no se visitan nunca.
2. **«¿Qué pasa si Redis se cae?»** — Nada visible: fallo abierto. La API arranca sin Redis, un
   comando sin conexión falla al momento y cada `GET` o `SET` tiene un límite de 200 ms; si falla,
   se lee de Postgres. Se registra un aviso por racha de fallos, no uno por visita. Lo que acepto:
   con un Redis colgado, cada visita paga esos 200 ms.
3. **«¿Cómo invalidas la caché?»** — No hace falta: los enlaces no se editan ni se borran. El TTL
   solo acota la memoria. El único dato que envejece es `clicks`, y nadie lo lee desde la caché.
   Si los enlaces se pudieran editar, habría que borrar la clave al cambiarlos.
4. **«¿Por qué no guardas en caché los códigos que no existen?»** — Para que un enlace recién
   creado funcione al momento. Con caché negativa, una visita fallida justo antes lo taparía hasta
   que venciera el TTL. El coste es que barrer códigos al azar llega a Postgres; eso se frena con
   rate limiting.
5. **«¿Mejoró el rendimiento?»** — No lo puedo afirmar. Acertó más del 98 %, pero en el reparto la
   diferencia queda dentro del ruido de tres ejecuciones, y en el enlace caliente la mejora no se
   separa de que la tanda sin caché rindió peor que la línea base. Tiene sentido: la caché quita
   una `SELECT` por clave primaria, y cada visita sigue escribiendo el clic en Postgres. El
   siguiente paso sería medir dónde se va el tiempo antes de añadir más piezas.

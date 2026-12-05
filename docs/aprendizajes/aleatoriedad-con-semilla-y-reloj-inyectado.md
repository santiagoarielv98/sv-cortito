# Aleatoriedad con semilla y reloj inyectado: tráfico que se puede repetir

> 2026-12-05 · v2 · ticket #19 ·
> [ADR 0009](../adr/0009-bot-de-trafico-en-proceso-con-reloj-simulado.md)

## En pocas palabras

El bot de tráfico genera cientos de visitas «al azar» con país, dispositivo y hora, y aun así
**dos ejecuciones con la misma semilla escriben exactamente lo mismo**. Lo consigue con dos piezas:

- un **generador pseudoaleatorio con semilla** (PRNG): una función determinista que, a partir de
  un número inicial, produce siempre la misma secuencia de números que parecen aleatorios;
- un **reloj inyectado**: los casos de uso preguntan la hora a un puerto `Clock` que reciben por
  parámetro, así que el bot puede darles un reloj que marca el instante que él decide, días atrás.

Analogía: el PRNG es una baraja que se reparte siempre en el mismo orden si se empieza por la
misma carta (la semilla). El reloj inyectado es el reloj de pared de un plató de cine: los
actores (los casos de uso) miran la hora que marca, y el director (el bot) la cambia entre toma y
toma.

## Cómo funciona el generador con semilla

[`random.ts`](../../apps/api/src/bot/random.ts) implementa **mulberry32**: guarda un estado de 32
bits que empieza en la semilla. Cada llamada suma una constante al estado, lo mezcla con
desplazamientos, XOR y multiplicaciones de 32 bits (`Math.imul`), y divide el resultado entre 2³²
para devolver un número en [0, 1). No hay nada aleatorio: el siguiente número depende solo del
estado. Por eso:

```ts
seededRandom(42)(); // siempre el mismo número
```

[`random.test.ts`](../../apps/api/src/bot/random.test.ts) comprueba tres cosas: misma semilla →
misma secuencia, otra semilla → otra secuencia, y 10 000 valores repartidos por todo el intervalo
(cada décima parte recibe entre el 8 % y el 12 %).

El generador entra **por parámetro** (`Random = () => number`) en todo lo que sortea:
[`weightedPicker`](../../apps/api/src/bot/weighted-choice.ts) para enlace, país y dispositivo, y
[`clickTimePicker`](../../apps/api/src/bot/schedule.ts) para día, hora e instante. Ninguna de esas
funciones llama a `Math.random`: son puras y sus tests usan semillas fijas.

### Por qué no vale para nada secreto

Determinista quiere decir **predecible**. Con mulberry32 basta conocer el estado (32 bits, unos
4 300 millones de valores posibles, que se recorren por fuerza bruta en poco tiempo) para saber
todos los números que vendrán. Si los códigos cortos salieran de aquí, alguien podría adivinar los
siguientes enlaces creados. Por eso los códigos usan `crypto.randomBytes`
([`main.ts`](../../apps/api/src/main.ts), [ADR 0002](../adr/0002-codigos-aleatorios-base62-y-redireccion-302.md)):
un generador criptográfico, que se alimenta de entropía del sistema operativo y no se puede
repetir ni predecir. Regla práctica: tokens, contraseñas, identificadores públicos o claves →
`crypto`; simulaciones, tests y datos de prueba que quieras repetir → PRNG con semilla.

## Cómo funciona el reloj inyectado

Los casos de uso no llaman a `new Date()`. Reciben un `Clock` (`() => Date`, en
[`ports.ts`](../../apps/api/src/application/ports.ts)) y lo consultan:
[`resolveLink`](../../apps/api/src/application/resolve-link.ts) usa esa hora para decidir si el
enlace caducó y como `clickedAt` del clic; `createLink` la usa como fecha de creación.

Quién pasa qué reloj lo decide cada raíz de composición:

| Quién                                                                          | Reloj                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------- |
| [`main.ts`](../../apps/api/src/main.ts) (la app)                               | `() => new Date()`: la hora real             |
| Tests de casos de uso (p. ej. `resolve-link.test.ts`)                          | `() => now`: una fecha fija                  |
| [`test-app.ts`](../../apps/api/src/test-support/test-app.ts) (tests de la app) | la hora real, o la que el test pase en `now` |
| [`traffic-bot.ts`](../../apps/api/src/traffic-bot.ts) (el bot)                 | `simulatedClock`: la hora que el bot coloque |

[`simulatedClock`](../../apps/api/src/bot/simulated-clock.ts) es un reloj que no avanza solo:
expone `now` (el `Clock`) y `set(instant)`. En
[`run-traffic-bot.ts`](../../apps/api/src/bot/run-traffic-bot.ts) el bot:

1. calcula la ventana (los `days` días completos en UTC anteriores a hoy);
2. pone el reloj al inicio de la ventana y crea los enlaces: su `createdAt` es ese instante;
3. sortea todas las visitas, las **ordena por fecha** y, para cada una, hace `clock.set(at)` y
   llama a `resolveLink`. El clic queda guardado con la hora sorteada, por el mismo camino que una
   visita real.

Sin el puerto, la única forma de fechar visitas en el pasado sería escribir en la tabla a mano
(saltándose el caso de uso) o abrir en la API pública una cabecera con fecha falsa (ADR 0009).

## Por qué las dos piezas juntas dan reproducibilidad

Semilla fija + reloj controlado = mismas entradas en el mismo orden. El test de integración
[`run-traffic-bot.integration.test.ts`](../../apps/api/src/bot/run-traffic-bot.integration.test.ts)
fija también «hoy» (`2026-12-05T15:42Z`) y comprueba contra Postgres que:

- las estadísticas de la API coinciden cifra a cifra con el resumen que imprime el bot;
- con la misma semilla, tras vaciar la BD, el resumen es idéntico;
- todos los enlaces se crean al inicio de la ventana y ningún clic es anterior a su enlace ni
  posterior a la medianoche de hoy.

Si en el bot se usara `Math.random` o el reloj real, los dos primeros tests no podrían escribirse.

## Trade-offs (cuándo NO)

- **Un reloj compartido obliga a ir en secuencia**: si dos visitas se resolvieran a la vez, una
  podría leer la hora que puso la otra. Para paralelizar habría que pasar la hora con cada visita,
  no con un reloj global.
- **Reproducible no es lo mismo que estable entre versiones**: si cambia el orden en que se
  consumen los números (por ejemplo, sortear el dispositivo antes que el país), la misma semilla
  da otro tráfico. Los tests comparan con el resumen de la propia ejecución, no con cifras fijas
  escritas a mano, para no romperse por eso.
- **El reloj simulado no prueba la hora real del servidor**: en producción la pone `main.ts`. Que
  la app use la hora real lo cubren los tests de la app y el e2e, no el bot.
- No uses un PRNG con semilla para nada que un atacante gane adivinando.

## Preguntas de entrevista (con respuesta)

1. **«¿Qué es un generador pseudoaleatorio con semilla y para qué sirve?»**: una función
   determinista que produce una secuencia que parece aleatoria a partir de un valor inicial. Con
   la misma semilla da la misma secuencia, así que sirve para simulaciones, datos de prueba y tests
   que hay que poder repetir. Aquí permite comparar el resumen del bot con las estadísticas.
2. **«¿Por qué no usar ese generador para los códigos cortos?»**: porque es predecible: conociendo
   el estado se conocen todos los valores siguientes, y alguien podría adivinar enlaces. Para eso
   se usa `crypto.randomBytes`, que toma entropía del sistema operativo.
3. **«¿Por qué inyectar el reloj en vez de llamar a `new Date()`?»**: porque la hora es una
   dependencia externa como la base de datos. Inyectada, los tests usan una fecha fija y el bot
   un reloj simulado, sin mocks de módulos ni tocar el reloj del sistema. Es lo que permite fechar
   visitas en el pasado pasando por el caso de uso real.
4. **«¿Por qué el bot no hace peticiones HTTP como un usuario real?»**: porque por HTTP la hora la
   pone el servidor; simular horas pasadas exigiría aceptar una cabecera de fecha falsa en la
   redirección pública, y cualquiera podría usarla. El coste es que el bot no prueba la capa HTTP;
   eso lo hacen los tests de la app y el e2e.
5. **«¿Cómo eliges entre opciones con pesos distintos?»**: se calculan los pesos acumulados, se
   saca un número entre 0 y el total, y se busca (con búsqueda binaria) el primer acumulado mayor
   que ese número. Cada opción ocupa un tramo proporcional a su peso, y una con peso 0 nunca sale
   porque su tramo está vacío.

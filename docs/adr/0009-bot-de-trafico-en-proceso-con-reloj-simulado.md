# ADR 0009: Bot de tráfico en proceso con reloj simulado

- Fecha: 2026-12-05
- Estado: Aceptada (decisión abierta 2 de la spec v2, reversible; revisar en el PR de la versión);
  complementada en la v4 por un bot HTTP con k6 (ver «Revisión v4»)

## Contexto

La demo no tiene visitas reales y el país de las visitas reales es desconocido en la v2
([ADR 0008](0008-tabla-de-clics-junto-al-contador.md)). Para que el panel de analíticas enseñe
algo, y para el criterio de aceptación «el panel refleja la distribución que generó el bot» (spec
`docs/specs/v2.md`), hace falta un generador de tráfico que:

- reparta clics por país, dispositivo y **hora**, en días pasados (si no, todas las visitas caen en
  la hora en que se lanza);
- sea **reproducible**: misma configuración, mismo tráfico, para poder comparar cifra a cifra lo
  que imprime con lo que devuelven las estadísticas;
- escriba los clics por el mismo camino que una visita real, no con `INSERT` directos que se
  salten las reglas.

Explicación del generador con semilla y del reloj inyectado en
`docs/aprendizajes/aleatoriedad-con-semilla-y-reloj-inyectado.md`.

## Decisión

**Un script en proceso (`pnpm --filter @sv-cortito/api bot`) que llama a los casos de uso reales
`createLink` y `resolveLink` con el repositorio de Postgres y un reloj simulado que el propio bot
avanza visita a visita.**

- **Segunda raíz de composición**:
  [`traffic-bot.ts`](../../apps/api/src/traffic-bot.ts) monta las piezas como
  [`main.ts`](../../apps/api/src/main.ts), pero con `simulatedClock` en vez de `() => new Date()`.
  Los casos de uso no saben que el reloj es falso: ya recibían el puerto `Clock` por parámetro.
- **Reloj simulado**
  ([`simulated-clock.ts`](../../apps/api/src/bot/simulated-clock.ts)): no avanza solo; el bot lo
  coloca al inicio de la ventana para crear los enlaces y en el instante de cada visita antes de
  resolverla, con las visitas ordenadas por fecha
  ([`run-traffic-bot.ts`](../../apps/api/src/bot/run-traffic-bot.ts)). Así ningún clic es anterior
  a su enlace ni posterior a la medianoche UTC de hoy.
- **Generador con semilla** (mulberry32, [`random.ts`](../../apps/api/src/bot/random.ts)): misma
  semilla, misma secuencia. La semilla también forma parte del alias (`bot-<semilla>-<n>`).
- **Elección ponderada pura** ([`weighted-choice.ts`](../../apps/api/src/bot/weighted-choice.ts)):
  recibe las opciones con peso y la fuente de aleatoriedad por parámetro; acumulados calculados
  una vez y búsqueda binaria en cada elección. Con ella se eligen enlace (pesos 1, 1/2, 1/3…),
  país, dispositivo y hora ([`schedule.ts`](../../apps/api/src/bot/schedule.ts)).
- **El dispositivo pasa por el clasificador real**: el bot envía un `User-Agent` de ejemplo por
  categoría ([`user-agents.ts`](../../apps/api/src/bot/user-agents.ts)) y `classifyDevice` lo
  clasifica; un test comprueba que cada ejemplo cae en su categoría.
- **Semilla ya usada**: si existe algún enlace `bot-<semilla>-<n>` antes de empezar, el bot no
  escribe nada y termina con `seed-already-used`.
- Las funciones del bot viven en `apps/api/src/bot/`, fuera de `domain/`: no son reglas del
  acortador, son una herramienta de la demo.

## Alternativas consideradas

- **Bot HTTP** (peticiones `GET /:code` contra la app levantada): ejercitaría la ruta completa,
  pero la hora del clic la pone el servidor con su reloj. Simular horas pasadas exigiría que la
  redirección pública aceptara una cabecera con una fecha falsa: cualquiera podría falsear la hora
  de sus visitas en producción. Descartado para la v2.
- **`INSERT` directos en `links` y `clicks`** (o `generate_series`): rápido y apto para volumen,
  pero se salta los casos de uso y el clasificador, y el contador y las filas podrían no cuadrar
  si el script se equivoca. No demostraría que el panel refleja visitas registradas por el camino
  normal.
- **`Math.random`**: no admite semilla, así que dos ejecuciones darían tráfico distinto y no se
  podría comparar con un resultado esperado.
- **`crypto` de Node**: tampoco es reproducible, y la imprevisibilidad no aporta nada aquí (sí la
  necesitan los códigos cortos, [ADR 0002](0002-codigos-aleatorios-base62-y-redireccion-302.md)).
- **Librería de aleatoriedad con semilla**: una dependencia para una función de diez líneas.

## Consecuencias

- Positivas:
  - Reproducible: el test de integración
    [`run-traffic-bot.integration.test.ts`](../../apps/api/src/bot/run-traffic-bot.integration.test.ts)
    comprueba contra Postgres que las estadísticas de la API coinciden cifra a cifra con el
    resumen del bot, y que la misma semilla genera el mismo tráfico dos veces.
  - Los clics pasan por `resolveLink` y `recordClick`: misma transacción, mismo clasificador y
    misma comprobación de caducidad que una visita real.
  - No hay que abrir ninguna puerta en la API pública para fechar visitas en el pasado.
- Negativas / lo que aceptamos:
  - **No ejercita la capa HTTP** (rutas de Hono, cabeceras, 302). La cubren los tests de la app y
    el e2e.
  - **Es secuencial**: el reloj simulado es uno solo y compartido; dos visitas en paralelo se
    pisarían la hora. Con el máximo de la configuración (10⁶ clics) es lento, una redirección
    tras otra.
  - **Una semilla interrumpida o en carrera queda gastada**: la comprobación de enlaces existentes
    se hace al principio, no dentro de una transacción. Si el bot se corta a medias, o dos
    procesos con la misma semilla compiten, pueden quedar enlaces o clics escritos y la siguiente
    ejecución falla con `seed-already-used`. Solución: otra semilla o `docker compose down -v`.
  - mulberry32 no sirve para nada secreto: su salida se puede predecir. Aquí no importa.
- Cuándo revisarla: en la v4, cuando el criterio sea «el total del bot coincide con el contado»
  con los clics por eventos; probablemente haga falta un bot HTTP que pruebe el camino completo y
  acepte la hora del servidor. También si la v3 necesita volumen y el bot secuencial es demasiado
  lento.

## Revisión v4: bot HTTP con k6 junto al bot en proceso (#29 y #33)

**La decisión se mantiene y se complementa**, como preveía «Cuándo revisarla»:

- **El bot en proceso sigue** para rellenar analíticas creíbles con horas pasadas (su reloj simulado no
  tiene sustituto por HTTP) y sigue escribiendo directo en Postgres, sin la cola (spec v4, fuera de
  alcance).
- **Nuevo: un bot HTTP con k6** ([`carga/clics.js`](../../carga/clics.js), #29) para el criterio «el
  total del bot coincide con el contado»: envía un número fijo de visitas a `GET /:code` con la hora del
  servidor, sin seguir la redirección, y al terminar comprueba por la API, enlace a enlace y dispositivo
  a dispositivo, que se contó lo enviado, con una segunda consulta 5 s después. No necesita fechar
  visitas en el pasado, así que no abre ninguna puerta en la API pública.
- **Resultados** ([informe](../aprendizajes/prueba-de-carga-cola-de-clics.md#bot-http-visitas-enviadas-frente-a-clics-contados)):
  escritura síncrona, 10 000 de 10 000 en la primera consulta; con la cola, 10 000 de 10 000 en 4,7 s;
  con la cola y Redis parado a mitad, 100 000 de 100 000 en 30,6 s (6 308 escritas directo por el fallo
  abierto). Todas con los umbrales cumplidos y confirmadas 5 s después.
- **Límite**: para parar Redis a mano a mitad hicieron falta 100 000 visitas (con la cola, 10 000 duran
  1,4 s). El bot no simula la caída de Redis él mismo: el paro es manual y depende del momento en que se
  lanza.

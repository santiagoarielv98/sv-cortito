# Gráficas de barras accesibles sin librería

> 2026-12-05 · v2 · ticket #18 · sin ADR (decisiones menores y reversibles)

## En pocas palabras

El panel de analíticas de un enlace pinta tres «gráficas» (por país, por dispositivo y por hora
UTC) sin Chart.js ni Recharts: cada una es una **tabla HTML** con su `caption`, y la barra es un
`<span>` con un ancho en porcentaje. El dato de verdad es el número de la tabla; la barra solo lo
acompaña. Así el lector de pantalla lee una tabla normal, el usuario que no distingue colores lee
el número y no se añade ni una dependencia.

Analogía: es el extracto del banco con una columna de «rayitas» al lado del importe. Si tapas las
rayitas, el extracto sigue siendo completo; si tapas los importes, no. Falla en que en el banco
nadie mira las rayitas; aquí son lo que hace legible la hora del día de un vistazo.

## 1. Una tabla con barras dentro

Archivo: [`link-stats-panel.tsx`](../../apps/web/src/features/links/link-stats-panel.tsx)
(componente `StatsTable`) y estilos en [`app.css`](../../apps/web/src/styles/app.css) (bloque
«Panel de analíticas»).

```
<table class="stats-table">
  <caption>Por dispositivo</caption>          ← nombre accesible de la tabla
  <thead> País/Dispositivo/Hora | Clics        ← <th scope="col">
  <tbody>
    <th scope="row">Móvil</th>                 ← el grupo es cabecera de fila
    <td> [██████████····]  3 </td>             ← barra (span vacío) + número
```

- **`caption`** da nombre a la tabla: un lector de pantalla anuncia «tabla, Por dispositivo» y el
  e2e la encuentra con `getByRole('table', { name: 'Por dispositivo' })`. Un `<h3>` encima no
  queda asociado a la tabla; el `caption` sí.
- **`th scope="row"`** para el grupo: al moverse por la celda de clics, el lector dice «Móvil, 3».
- **La barra** es `.bar-track` (el carril, `flex: 1`) con `.bar` dentro (`width: N%`, color
  `--accent`). Está vacía: no tiene texto, así que no añade nada a lo que lee el lector.
- **El porcentaje se calcula fuera del componente**, en
  [`link-stats-view.ts`](../../apps/web/src/features/links/link-stats-view.ts) (`withBars`):
  cada barra se mide contra el grupo con más clics **de su bloque**, que ocupa el 100 %. Si todos
  son 0, todas las barras son 0 (sin dividir entre cero). Es una función pura y la cubren los
  tests unitarios de `link-stats-view.test.ts` (por ejemplo, 3/1/1 → 100/33/33).

## 2. Los datos no dependen solo del color

WCAG 1.4.1 (uso del color) pide que la información no se transmita solo con color. Aquí:

- El número de clics está **escrito** en cada fila (`.bar-value`); la barra es redundante.
- El aviso de clics anteriores a las analíticas dice en texto «N clics sin detalle (anteriores a
  las analíticas)»; el color de aviso de `callout-warning` (`--warning-soft`) solo lo refuerza.
- Los errores van en un `<p role="alert">` con el mensaje; el rojo es decoración.

Alternativa descartada: una gráfica en `<canvas>` o SVG de una librería. Habría que añadir un
texto alternativo o una tabla oculta con los mismos datos; aquí la tabla **es** la gráfica.

## 3. Foco: al abrir, al cerrar y con Escape

Archivos: [`links-panel.tsx`](../../apps/web/src/features/links/links-panel.tsx) y
[`links-table.tsx`](../../apps/web/src/features/links/links-table.tsx).

```
botón «Ver analíticas de /abc» ──click──► LinksPanel guarda el botón (statsTriggerRef)
                                          y monta LinkStatsPanel
LinkStatsPanel monta ──useEffect──► foco al <h2 tabIndex={-1}> «Analíticas de /abc»
Escape (onKeyDown en la <section>) o «Cerrar» ──► onClose ──► desmonta el panel
                                                  y foco de vuelta al botón guardado
```

- **Foco al título al abrir**: el panel aparece debajo de la lista; sin mover el foco, quien usa
  teclado o lector de pantalla no se enteraría. `tabIndex={-1}` permite enfocar el `<h2>` por
  código sin meterlo en el orden de tabulación.
- **Escape** se escucha en la `<section>`: funciona mientras el foco esté dentro del panel (en el
  título o en «Cerrar»), que es donde lo deja la apertura.
- **Vuelta al botón**: al desmontar el panel, el elemento enfocado desaparece y el navegador
  manda el foco al `<body>`; el usuario tendría que volver a tabular desde arriba. Por eso
  `showStats` recibe el `event.currentTarget` del botón y `closeStats` lo enfoca.
- **`key={statsCode}`** en el panel: si se abre otro enlace, React lo monta de cero (vuelve a
  «Cargando…» y vuelve a enfocar el título) en vez de enseñar un instante los datos del anterior.

No es un diálogo modal (no hay `role="dialog"` ni trampa de foco): el panel es una tarjeta más de
la página y se puede seguir tabulando fuera de él.

## 4. Nombres de país con `Intl.DisplayNames`

La API devuelve el país como código ISO de dos letras (`AR`) o `null`. Para mostrarlo en español:

```ts
const countryNames = new Intl.DisplayNames('es', { type: 'region' });
countryNames.of('AR'); // 'Argentina'
```

Viene con el navegador: sin tabla de países propia ni dependencia. Dos casos límite, los dos en
`countryLabel` de `link-stats-view.ts`:

- `null` → «Desconocido».
- Un código **mal formado** (el test usa `T1`) hace que `of()` lance `RangeError`. Se captura y
  se muestra el código tal cual: es mejor ver `T1` que un panel roto. Lo cubre el test «deja el
  código tal cual si no es un código de región válido». (Un código bien formado pero sin nombre
  conocido no lanza; para ese caso está el `?? country`.)

Además, si algo inesperado falla al preparar la vista, el `.catch` de `LinkStatsPanel` pasa el
panel a error con un mensaje en lugar de dejarlo en «Cargando…» para siempre (commit `8aee0df`).

## 5. Por qué se quitó `aria-expanded`

El botón «Ver analíticas» llegó a llevar `aria-expanded` y el commit `e2a7110` lo quitó. Ese
atributo anuncia un **disclosure**: un botón que muestra y oculta contenido, y que al pulsarlo otra
vez lo vuelve a ocultar. Este botón no se comporta así, como se ve en el código:

- `showStats` siempre abre (o cambia de enlace); nunca cierra. Cerrar es cosa de «Cerrar» o
  Escape.
- Hay un botón por fila y un solo panel bajo la lista: un `aria-expanded="true"` en una fila y
  `false` en las demás contaría un estado que el botón no controla.

Lo que el usuario necesita saber (que se ha abierto algo) ya se lo da el foco moviéndose al título
del panel. (El motivo se deduce del código; el mensaje del commit solo dice qué se quitó.)

## 6. Cómo lo comprueba el e2e

Archivo: [`e2e/links.spec.ts`](../../e2e/links.spec.ts), contra `docker compose`.

- **Datos**: `createLinkWithVisits` crea un enlace y lo visita por API con `User-Agent` de móvil
  y de ordenador (sin seguir el 302). Luego comprueba «5 clics en total», que no hay aviso «sin
  detalle», Móvil 3 y Ordenador 2 **buscando la tabla por su `caption` y la fila por su
  cabecera** (`getByRole('row', { name: 'Móvil' })`), y 25 filas en la tabla de horas (cabecera
  - 24). Si las tablas no fueran accesibles, estos selectores no encontrarían nada.
- **Foco**: el título está enfocado al abrir; tras `Escape`, el panel desaparece y el botón «Ver
  analíticas de /…» vuelve a tener el foco.
- **401**: con `page.route` se intercepta `**/api/links/*/stats` y se responde 401. El test
  comprueba que vuelve el formulario de clave con su aviso y que el panel no queda en pantalla.
- **axe**: el panel abierto pasa `@axe-core/playwright` con las reglas `wcag2a`, `wcag2aa` y
  `wcag21aa`, en tema claro y en oscuro (el contraste del texto y del foco cambia con el tema).

axe detecta lo automatizable (contraste, nombres, estructura de tablas); no juzga si el orden del
foco tiene sentido. Eso lo cubren las comprobaciones de foco del test de arriba.

## Trade-offs (cuándo NO)

- Si hace falta una gráfica de líneas, ejes con escala, zoom o tooltips, una librería ahorra
  trabajo. Para barras horizontales con un número al lado, HTML y CSS bastan.
- Escalar cada bloque a su propio máximo hace que las barras **no sean comparables entre
  bloques** (el 100 % de «país» y el de «hora» no son el mismo número). Se acepta porque cada
  tabla se lee por separado y el número exacto está siempre al lado.
- El panel bajo la lista obliga a gestionar el foco a mano. Una página propia (`/links/:code`)
  lo resolvería con la navegación, pero exigiría una ruta nueva y reservar su alias en
  `domain/short-code.ts`.

## Preguntas de entrevista (con respuesta)

1. **«¿Por qué no usaste una librería de gráficas?»**: porque son barras horizontales con un
   número al lado. Una tabla con `caption` ya es accesible y testeable por rol; una gráfica en
   `<canvas>` necesitaría una alternativa textual con los mismos datos. Cero dependencias y el
   dato no depende de ver la barra.
2. **«¿Cómo gestionas el foco cuando aparece contenido nuevo?»**: lo muevo al título del panel
   (`tabIndex={-1}` + `focus()` al montar) para que el lector lo anuncie; guardo el botón que lo
   abrió y, al cerrar con Escape o «Cerrar», le devuelvo el foco. Si no, el foco cae en el
   `<body>` al desmontar el panel.
3. **«¿Cuándo pondrías `aria-expanded`?»**: en un botón que muestra y oculta contenido y alterna
   al pulsarlo, como un acordeón. Aquí el botón solo abre y hay uno por fila para un único panel,
   así que el atributo anunciaría un estado falso.
4. **«¿Qué pasa si `Intl.DisplayNames` recibe un código raro?»**: con uno mal formado lanza
   `RangeError`; lo capturo y muestro el código crudo. Hay test unitario con `T1`.
5. **«¿Qué no ve axe?»**: si el foco va adonde debe o si el orden de lectura tiene sentido. axe
   mira reglas automáticas (contraste, nombres, estructura); el foco lo compruebo aparte en el e2e
   con `toBeFocused()`.

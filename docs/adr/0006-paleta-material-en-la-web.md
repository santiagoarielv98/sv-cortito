# ADR 0006: Paleta Material (MUI) en la web

- Fecha: 2026-12-05
- Estado: Aceptada

## Contexto

La web copiaba los tokens del portfolio (identidad «Eléctrica»: violeta pastel y cian). Quiero que
cortito tenga un aspecto de herramienta de producto, reconocible y sobrio, más cercano a las
apps hechas con Material UI que a la identidad personal del portfolio.

## Decisión

**`tokens.css` usa la paleta por defecto de MUI y deja de ser copia del portfolio.**

- Primario: blue de MUI (`#1976d2` en claro, `#90caf9` en oscuro). Para texto, `#1565c0` en
  claro, porque `#1976d2` sobre el fondo `#f5f5f5` no llega a 4,5:1.
- Secundario: purple de MUI. Estados: colores del componente Alert «standard» de MUI.
- Neutros: grey de Material en claro; en oscuro, `#121212` con superficies más claras por nivel.
- Sombras de elevación de MUI (umbra, penumbra y ambiente) y radios de 4-8 px.
- Botones al estilo «contained» y «text» de MUI (mayúsculas, peso 500).
- Se mantienen los **nombres** semánticos (`--bg`, `--accent`…): los componentes no cambian.
- No se añade MUI como dependencia: solo se copian valores de color, sin JS ni fuentes nuevas.

## Alternativas consideradas

- **Seguir copiando el portfolio**: coherencia entre proyectos, pero el violeta pastel no encaja
  con una herramienta de uso diario.
- **Instalar `@mui/material`**: da los componentes hechos, pero añade Emotion y cientos de KB a
  una web de dos formularios y una tabla.
- **Material 3 (tonal, Material You)**: más moderno, pero pide paletas tonales completas; MUI es
  lo que el usuario reconoce como «Material».

## Consecuencias

- Positivas: aspecto familiar; contraste AA revisado en los dos temas; cambiar de nuevo es tocar
  un archivo.
- Negativas / lo que acepto: cortito ya no comparte identidad visual con el portfolio; si cambian
  los tokens del portfolio, ya no se copian aquí.
- Cuándo revisarla: si la web crece y conviene usar componentes de MUI de verdad.

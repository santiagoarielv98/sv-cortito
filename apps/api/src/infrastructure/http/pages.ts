// Páginas para personas (las abre el navegador al seguir un enlace), no respuestas JSON.
// No incluyen nada que venga de la petición: así no hay riesgo de inyectar HTML (los segundos de la
// página 429 son un número que calcula el servidor).

function page(title: string, message: string): string {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · cortito</title>
<style>
  :root { color-scheme: light dark; font-family: Roboto, system-ui, sans-serif; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 1rem;
    background: light-dark(#f5f5f5, #121212);
    color: light-dark(#212121, #ffffff);
  }
  /* Mismos valores que --bg, --fg y --accent-text de apps/web/src/styles/tokens.css. */
  a { color: light-dark(#1565c0, #90caf9); }
  main { max-width: 32rem; text-align: center; }
  h1 { font-size: 1.5rem; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>${message}</p>
<p><a href="/">Ir a cortito</a></p>
</main>
</body>
</html>`;
}

export const notFoundPage = page('Este enlace no existe', 'Revisa que esté bien escrito.');
export const expiredPage = page('Este enlace caducó', 'Quien lo creó le puso fecha de caducidad y ya pasó.');
export function tooManyRequestsPage(retryAfterSeconds: number): string {
  const wait = retryAfterSeconds === 1 ? '1 segundo' : `${String(retryAfterSeconds)} segundos`;
  return page(
    'Demasiadas visitas',
    `Has abierto muchos enlaces en poco tiempo. Vuelve a intentarlo dentro de ${wait}.`,
  );
}

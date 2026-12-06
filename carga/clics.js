// Bot HTTP de clics con k6: envía un número fijo de visitas a la redirección (`GET /:code`) y, al
// terminar, comprueba por la API que cada enlace contó exactamente las que recibió. Comandos y
// cómo leer el resultado en `carga/README.md`.
//
// - `setup()` crea sus propios 100 enlaces con `POST /api/links`: no depende de datos previos.
// - `shared-iterations`: las VU se reparten un número fijo de visitas (`-e VISITAS=…`, 10 000 por
//   defecto; `-e VUS=…`, 20 por defecto).
// - Asignación determinista por iteración (`exec.scenario.iterationInTest`, única en toda la
//   prueba): enlace = iteración módulo 100 y dispositivo = vuelta (iteración / 100) módulo 4. Así el
//   resultado esperado de cada enlace se calcula sin compartir contadores entre VU.
// - No se sigue la redirección (`redirects: 0`) y se exige `302` en todas.
// - `teardown()` consulta las estadísticas de cada enlace hasta que cuadran o pasan 60 s y registra
//   comprobaciones etiquetadas `fase:teardown`, que entran en el umbral de `checks`. Si cuadran,
//   repite la consulta 5 s después y las comprobaciones usan esa: un clic de más que llegue tarde
//   (con la cola) también hace fallar la ejecución.
// - `-e ESPERADAS_DE_MAS=n` suma n visitas esperadas a cada enlace sin enviarlas: sirve solo para
//   comprobar que el `teardown()` hace fallar la ejecución. Ese resumen no es una medición.
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const LINKS = 100;
const CREATE_BATCH_SIZE = 50;
const STATS_BATCH_SIZE = 20;
const MATCH_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_S = 1;
const CONFIRM_DELAY_S = 5;
const MAX_REPORTED_MISMATCHES = 5;

// Copiados de `apps/api/src/bot/user-agents.ts` (los del bot en proceso): k6 no puede importar el
// TypeScript de la API. Un User-Agent real por categoría, que la API clasifica como en una visita.
const SAMPLE_USER_AGENTS = {
  desktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  mobile:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  tablet:
    'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  other: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};
const DEVICES = Object.keys(SAMPLE_USER_AGENTS);

function nonNegativeInteger(name, fallback) {
  const raw = __ENV[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} debe ser un entero mayor o igual que 0: «${raw}».`);
  }
  return value;
}

const visits = nonNegativeInteger('VISITAS', 10_000);
const vus = nonNegativeInteger('VUS', 20);
const extraExpected = nonNegativeInteger('ESPERADAS_DE_MAS', 0);
if (visits === 0 || vus === 0) {
  throw new Error('VISITAS y VUS deben ser mayores que 0.');
}

const baseUrl = __ENV.BASE_URL;
const adminApiKey = __ENV.ADMIN_API_KEY;
if (!baseUrl || !adminApiKey) {
  throw new Error('Faltan BASE_URL o ADMIN_API_KEY: lanza la prueba con el servicio k6 de compose.');
}

const authHeaders = { Authorization: `Bearer ${adminApiKey}` };

// Un estado distinto de 302 cuenta como fallo en `http_req_failed` (por defecto, 2xx y 3xx son
// éxito, así que un 301 o un 200 pasarían).
const onlyRedirect = http.expectedStatuses(302);

// Redirecciones recibidas: su umbral exige exactamente las visitas pedidas.
const redirects = new Counter('visitas_302');

export const options = {
  scenarios: {
    visitas: { executor: 'shared-iterations', vus, iterations: visits, maxDuration: '10m' },
  },
  setupTimeout: '60s',
  // Hasta 60 s esperando a que cuadren, más las consultas: margen holgado.
  teardownTimeout: '180s',
  // La ejecución es válida solo si se cumplen todos (en el JSON, todos `false`).
  thresholds: {
    // Todas las comprobaciones: las de las visitas (302) y las del `teardown()`.
    checks: ['rate==1'],
    // Las mismas, por fase, para leerlas por separado en el resumen.
    'checks{fase:visitas}': ['rate==1'],
    'checks{fase:teardown}': ['rate==1'],
    'http_req_failed{fase:visitas}': ['rate==0'],
    visitas_302: [`count==${String(visits)}`],
  },
};

/** Enlace y dispositivo de una iteración: el mismo cálculo que usa `expectedFor`. */
function assignment(iteration) {
  return {
    linkIndex: iteration % LINKS,
    device: DEVICES[Math.floor(iteration / LINKS) % DEVICES.length],
  };
}

/**
 * Visitas y reparto por dispositivo esperados para un enlace. Recibe las iteraciones
 * `linkIndex`, `linkIndex + 100`, `linkIndex + 200`…; la vuelta r va al dispositivo r módulo 4.
 */
function expectedFor(linkIndex) {
  const sent = Math.floor(visits / LINKS) + (linkIndex < visits % LINKS ? 1 : 0);
  const byDevice = {};
  DEVICES.forEach((device, d) => {
    const clicks = Math.floor(sent / DEVICES.length) + (d < sent % DEVICES.length ? 1 : 0);
    if (clicks > 0) byDevice[device] = clicks;
  });
  // `ESPERADAS_DE_MAS` (solo para la ejecución de prueba) las pone todas en `desktop`.
  if (extraExpected > 0) byDevice.desktop = (byDevice.desktop ?? 0) + extraExpected;
  return { total: sent + extraExpected, byDevice };
}

export function setup() {
  const params = {
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    tags: { name: 'POST /api/links', fase: 'setup' },
  };
  const codes = [];
  for (let start = 0; start < LINKS; start += CREATE_BATCH_SIZE) {
    const batch = [];
    for (let i = start; i < Math.min(start + CREATE_BATCH_SIZE, LINKS); i++) {
      const body = JSON.stringify({ targetUrl: `https://example.com/carga/clics/${String(i)}` });
      batch.push(['POST', `${baseUrl}/api/links`, body, params]);
    }
    for (const response of http.batch(batch)) {
      if (response.status !== 201) {
        throw new Error(`No se pudo crear un enlace: ${String(response.status)} ${String(response.body)}`);
      }
      codes.push(response.json('code'));
    }
  }
  return { codes };
}

export default function visit({ codes }) {
  const { linkIndex, device } = assignment(exec.scenario.iterationInTest);
  const response = http.get(`${baseUrl}/${codes[linkIndex]}`, {
    redirects: 0,
    responseCallback: onlyRedirect,
    headers: { 'User-Agent': SAMPLE_USER_AGENTS[device] },
    // Una sola etiqueta para todas las URL: si no, k6 crearía una serie por enlace.
    tags: { name: 'GET /:code', fase: 'visitas' },
  });
  const isRedirect = response.status === 302;
  redirects.add(isRedirect ? 1 : 0);
  check(response, { 'responde 302': () => isRedirect }, { fase: 'visitas' });
}

/** Estadísticas de todos los enlaces, en lotes. `null` si la consulta de un enlace no da 200. */
function fetchStats(codes) {
  const stats = [];
  for (let start = 0; start < codes.length; start += STATS_BATCH_SIZE) {
    const batch = codes
      .slice(start, start + STATS_BATCH_SIZE)
      .map((code) => [
        'GET',
        `${baseUrl}/api/links/${code}/stats`,
        null,
        { headers: authHeaders, tags: { name: 'GET /api/links/{code}/stats', fase: 'teardown' } },
      ]);
    for (const response of http.batch(batch)) {
      stats.push(response.status === 200 ? response.json() : null);
    }
  }
  return stats;
}

/** Compara las estadísticas de un enlace con lo esperado. */
function compare(stat, expected) {
  if (stat === null) return { total: false, rows: false, devices: false };
  const actualByDevice = {};
  for (const { device, clicks } of stat.byDevice) actualByDevice[device] = clicks;
  const rows = Object.values(actualByDevice).reduce((sum, clicks) => sum + clicks, 0);
  const devices = [...new Set([...Object.keys(actualByDevice), ...Object.keys(expected.byDevice)])];
  return {
    total: stat.totalClicks === expected.total,
    rows: rows === expected.total,
    devices: devices.every((device) => actualByDevice[device] === expected.byDevice[device]),
  };
}

export function teardown({ codes }) {
  const expected = codes.map((_, linkIndex) => expectedFor(linkIndex));
  const expectedSum = expected.reduce((sum, { total }) => sum + total, 0);
  const startedAt = Date.now();
  let attempts = 0;
  let stats;
  let results;
  let matches;
  do {
    if (attempts > 0) sleep(POLL_INTERVAL_S);
    attempts++;
    stats = fetchStats(codes);
    results = stats.map((stat, i) => compare(stat, expected[i]));
    matches = results.every(({ total, rows, devices }) => total && rows && devices);
  } while (!matches && Date.now() - startedAt < MATCH_TIMEOUT_MS);
  const elapsedMs = Date.now() - startedAt;

  // Con la cola, un clic de más (un evento contado dos veces) puede llegar después de cuadrar: se
  // repite la consulta pasados unos segundos y las comprobaciones usan esa última foto.
  let confirmed = false;
  if (matches) {
    sleep(CONFIRM_DELAY_S);
    stats = fetchStats(codes);
    results = stats.map((stat, i) => compare(stat, expected[i]));
    confirmed = results.every(({ total, rows, devices }) => total && rows && devices);
  }

  const tags = { fase: 'teardown' };
  let reported = 0;
  results.forEach((result, i) => {
    const ok = check(
      result,
      {
        'totalClicks del enlace igual a sus visitas enviadas': (r) => r.total,
        'filas del enlace (suma de byDevice) iguales a sus visitas enviadas': (r) => r.rows,
        'byDevice del enlace igual al reparto esperado': (r) => r.devices,
      },
      tags,
    );
    // Solo los primeros que no cuadran: con 100 enlaces mal, la salida sería ilegible.
    if (!ok && reported < MAX_REPORTED_MISMATCHES) {
      reported++;
      const received =
        stats[i] === null ? null : { total: stats[i].totalClicks, byDevice: stats[i].byDevice };
      // eslint-disable-next-line no-console -- el detalle del enlace que no cuadra va en la salida.
      console.warn(
        `No cuadra ${codes[i]}: esperado ${JSON.stringify(expected[i])}, recibido ${JSON.stringify(received)}`,
      );
    }
  });
  const countedSum = stats.reduce((sum, stat) => sum + (stat === null ? 0 : stat.totalClicks), 0);
  // Con `visitas_302` en `count==VISITAS`, esto compara el total contado con las 302 enviadas.
  check(countedSum, { 'suma de totalClicks igual a las 302 enviadas': (sum) => sum === expectedSum }, tags);

  // eslint-disable-next-line no-console -- el tiempo hasta cuadrar es parte del resultado.
  console.log(
    !matches
      ? `Los clics NO cuadran tras ${String(elapsedMs)} ms (${String(attempts)} consultas): ${String(countedSum)} contados de ${String(expectedSum)} esperados.`
      : confirmed
        ? `Clics cuadrados en ${String(elapsedMs)} ms (${String(attempts)} consulta(s)) y confirmados ${String(CONFIRM_DELAY_S)} s después: ${String(countedSum)} contados de ${String(expectedSum)} esperados.`
        : `Los clics cuadraron en ${String(elapsedMs)} ms (${String(attempts)} consulta(s)), pero ${String(CONFIRM_DELAY_S)} s después ya NO: ${String(countedSum)} contados de ${String(expectedSum)} esperados.`,
  );
}

// Prueba de carga de la redirección (`GET /:code`) con k6. Comandos y método en `carga/README.md`.
//
// - `setup()` crea sus propios enlaces con `POST /api/links`: no depende de datos previos.
// - Patrón con `-e PATRON=…`: `reparto` (1 000 enlaces, cada petición a uno al azar) o `caliente`
//   (todas las peticiones a un único enlace).
// - Modelo cerrado: 50 VU constantes. `calentamiento` (10 s) no cuenta; las cifras salen de las
//   submétricas `{scenario:medicion}` (30 s, empieza a los 10 s).
// - No se sigue la redirección (`redirects: 0`): se mide este servidor, no el destino.
import { check } from 'k6';
import http from 'k6/http';

const PATTERNS = { reparto: 1000, caliente: 1 };
const VUS = 50;
const CREATE_BATCH_SIZE = 50;

const pattern = __ENV.PATRON ?? 'reparto';
const linkCount = PATTERNS[pattern];
if (linkCount === undefined) {
  throw new Error(`PATRON desconocido: «${pattern}». Usa «reparto» o «caliente».`);
}

const baseUrl = __ENV.BASE_URL;
const adminApiKey = __ENV.ADMIN_API_KEY;
if (!baseUrl || !adminApiKey) {
  throw new Error('Faltan BASE_URL o ADMIN_API_KEY: lanza la prueba con el servicio k6 de compose.');
}

// Un estado distinto de 302 cuenta como fallo en `http_req_failed` (por defecto, 2xx y 3xx son
// éxito, así que un 301 o un 200 pasarían).
const onlyRedirect = http.expectedStatuses(302);

export const options = {
  scenarios: {
    calentamiento: { executor: 'constant-vus', vus: VUS, duration: '10s' },
    medicion: { executor: 'constant-vus', vus: VUS, duration: '30s', startTime: '10s' },
  },
  // 1 000 enlaces en lotes: margen sobre los 60 s por defecto si la máquina va lenta.
  setupTimeout: '120s',
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'avg', 'max'],
  // Las submétricas por escenario solo salen en el resumen si tienen umbral. Los de duración y
  // recuento siempre se cumplen: están para que aparezcan, no para juzgar el rendimiento.
  // Los de `checks` y `http_req_failed` sí juzgan: una sola respuesta distinta de 302 (también en
  // el calentamiento) hace fallar la ejecución, que entonces no es válida.
  thresholds: {
    'http_req_duration{scenario:medicion}': ['max>=0'],
    'http_reqs{scenario:medicion}': ['count>=0'],
    'http_req_failed{scenario:medicion}': ['rate==0'],
    checks: ['rate==1'],
  },
};

export function setup() {
  const params = {
    headers: { Authorization: `Bearer ${adminApiKey}`, 'Content-Type': 'application/json' },
    tags: { name: 'POST /api/links' },
  };
  const codes = [];
  for (let start = 0; start < linkCount; start += CREATE_BATCH_SIZE) {
    const batch = [];
    for (let i = start; i < Math.min(start + CREATE_BATCH_SIZE, linkCount); i++) {
      const body = JSON.stringify({ targetUrl: `https://example.com/carga/${pattern}/${i}` });
      batch.push(['POST', `${baseUrl}/api/links`, body, params]);
    }
    for (const response of http.batch(batch)) {
      if (response.status !== 201) {
        throw new Error(`No se pudo crear un enlace: ${response.status} ${response.body}`);
      }
      codes.push(response.json('code'));
    }
  }
  return { codes };
}

export default function redirect({ codes }) {
  const code = codes[Math.floor(Math.random() * codes.length)];
  const response = http.get(`${baseUrl}/${code}`, {
    redirects: 0,
    responseCallback: onlyRedirect,
    // Una sola etiqueta para todas las URL: con 1 000 distintas, k6 crearía una serie por enlace.
    tags: { name: 'GET /:code' },
  });
  check(response, { 'responde 302': (r) => r.status === 302 });
}

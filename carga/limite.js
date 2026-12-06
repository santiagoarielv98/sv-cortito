// Provoca el límite de visitas de la redirección (`GET /:code`) con k6, contra compose levantado
// con `carga/limite.env` (100 visitas por minuto y cliente). Comandos en `carga/README.md`.
//
// - `setup()` crea un enlace con `POST /api/links`: no depende de datos previos.
// - 1 VU hace 150 visitas seguidas desde una sola IP, en pocos segundos: más que el límite y, salvo
//   mala suerte, dentro de la misma ventana de 60 s (las ventanas empiezan en cada minuto del reloj).
// - No se sigue la redirección (`redirects: 0`): interesa el estado, no el destino.
import { check } from 'k6';
import http from 'k6/http';
import { Counter, Rate } from 'k6/metrics';

const VISITS = 150;
const LIMIT_PER_MINUTE = 100;

const baseUrl = __ENV.BASE_URL;
const adminApiKey = __ENV.ADMIN_API_KEY;
if (!baseUrl || !adminApiKey) {
  throw new Error('Faltan BASE_URL o ADMIN_API_KEY: lanza la prueba con el servicio k6 de compose.');
}

// 302 y 429 son respuestas esperadas: no cuentan en `http_req_failed`.
const redirectOrLimited = http.expectedStatuses(302, 429);

// Cada visita suma 0 o 1 a cada contador: así todos tienen muestras y salen en el resumen aunque
// valgan 0 (un umbral sobre una métrica sin muestras no dice nada).
const redirects = new Counter('visitas_302');
const limited = new Counter('visitas_429');
const limitedWithRetryAfter = new Counter('visitas_429_con_retry_after');
const otherStatus = new Counter('visitas_otro_estado');
// Solo recibe muestras en las 429: proporción de 429 con `Retry-After` válido.
const retryAfterValid = new Rate('retry_after_valido');

export const options = {
  scenarios: {
    visitas: { executor: 'shared-iterations', vus: 1, iterations: VISITS, maxDuration: '30s' },
  },
  // La ejecución es válida solo si se cumplen todos. Si falla `visitas_302`, la prueba cruzó el
  // cambio de ventana (el contador volvió a 0): se repite.
  thresholds: {
    visitas_otro_estado: ['count==0'],
    visitas_429: ['count>=1'],
    visitas_302: [`count<=${String(LIMIT_PER_MINUTE)}`],
    retry_after_valido: ['rate==1'],
    checks: ['rate==1'],
  },
};

export function setup() {
  const response = http.post(
    `${baseUrl}/api/links`,
    JSON.stringify({ targetUrl: 'https://example.com/carga/limite' }),
    {
      headers: { Authorization: `Bearer ${adminApiKey}`, 'Content-Type': 'application/json' },
      tags: { name: 'POST /api/links' },
    },
  );
  if (response.status !== 201) {
    throw new Error(`No se pudo crear el enlace: ${response.status} ${response.body}`);
  }
  return { code: response.json('code') };
}

// `Retry-After` en segundos: entero entre 1 y 60 (la ventana dura 60 s).
function isValidRetryAfter(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return false;
  const seconds = Number(value);
  return seconds >= 1 && seconds <= 60;
}

export default function visit({ code }) {
  const response = http.get(`${baseUrl}/${code}`, {
    redirects: 0,
    responseCallback: redirectOrLimited,
    tags: { name: 'GET /:code' },
  });

  const isRedirect = response.status === 302;
  const isLimited = response.status === 429;
  const hasValidRetryAfter = isLimited && isValidRetryAfter(response.headers['Retry-After']);

  redirects.add(isRedirect ? 1 : 0);
  limited.add(isLimited ? 1 : 0);
  limitedWithRetryAfter.add(hasValidRetryAfter ? 1 : 0);
  otherStatus.add(isRedirect || isLimited ? 0 : 1);
  if (isLimited) retryAfterValid.add(hasValidRetryAfter);

  check(response, { 'responde 302 o 429': () => isRedirect || isLimited });
  if (isLimited) {
    check(response, { '429 con Retry-After entre 1 y 60': () => hasValidRetryAfter });
  }
}

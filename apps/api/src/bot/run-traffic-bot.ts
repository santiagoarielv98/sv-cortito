import type { CreateLink } from '../application/create-link.ts';
import type { LinkRepository } from '../application/ports.ts';
import type { ResolveLink } from '../application/resolve-link.ts';
import type { DeviceType } from '../domain/click.ts';
import { err, ok, type Result } from '../domain/result.ts';
import { parseAlias, type ShortCode } from '../domain/short-code.ts';
import type { BotConfig } from './bot-config.ts';
import { seededRandom } from './random.ts';
import { clickTimePicker, HOURS_PER_DAY, utcWindow, type TrafficWindow } from './schedule.ts';
import type { SimulatedClock } from './simulated-clock.ts';
import { SAMPLE_USER_AGENTS } from './user-agents.ts';
import { weightedPicker } from './weighted-choice.ts';

export type TrafficBotError = 'seed-already-used';

// Record exhaustivo, como en link-routes.ts: un error nuevo no compila hasta tener su mensaje.
export const TRAFFIC_BOT_ERROR_MESSAGES: Record<TrafficBotError, string> = {
  'seed-already-used': 'Ya hay tráfico de esta semilla: usa otra o vacía la BD (`docker compose down -v`)',
};

/** Lo que el bot generó para un enlace, para compararlo con sus estadísticas. */
export type LinkTraffic = {
  readonly code: ShortCode;
  clicks: number;
  /** Clics por código de país. */
  readonly byCountry: Record<string, number>;
  /** Solo los dispositivos con algún clic. */
  readonly byDevice: Partial<Record<DeviceType, number>>;
  /** 24 entradas: el índice es la hora UTC. */
  readonly byHour: number[];
};

export type TrafficSummary = { readonly window: TrafficWindow; readonly links: readonly LinkTraffic[] };

/**
 * Los casos de uso reales, construidos con el mismo `clock` simulado que recibe el bot: así cada
 * enlace y cada clic quedan con la hora que el bot decide.
 */
export type TrafficBotDependencies = {
  links: Pick<LinkRepository, 'findByCode'>;
  createLink: CreateLink;
  resolveLink: ResolveLink;
  clock: SimulatedClock;
  /** Instante real: la ventana son los días completos (UTC) anteriores a este. */
  today: Date;
};

type Visit = { link: LinkTraffic; at: Date; country: string; device: DeviceType };

function botAlias(seed: number, n: number): ShortCode {
  const alias = parseAlias(`bot-${String(seed)}-${String(n)}`);
  // Con los límites de la configuración el alias siempre es válido: si no, es un fallo del programa.
  if (!alias.ok) throw new Error(`Alias del bot no válido (${alias.error})`);
  return alias.value;
}

/**
 * Crea los enlaces `bot-<semilla>-<n>` al inicio de la ventana y genera `config.clicks` visitas con
 * la distribución configurada, en orden cronológico y avanzando el reloj simulado visita a visita.
 * Si alguno de esos enlaces ya existe al empezar, no escribe nada. Si otro proceso con la misma
 * semilla compite o el bot se corta a medias, pueden quedar enlaces o clics escritos y la semilla
 * queda gastada: una nueva ejecución falla con `seed-already-used`.
 */
export async function runTrafficBot(
  { links, createLink, resolveLink, clock, today }: TrafficBotDependencies,
  config: BotConfig,
): Promise<Result<TrafficSummary, TrafficBotError>> {
  const codes = Array.from({ length: config.links }, (_, i) => botAlias(config.seed, i + 1));
  for (const code of codes) {
    if ((await links.findByCode(code)) !== null) return err('seed-already-used');
  }

  const trafficWindow = utcWindow(today, config.days);
  clock.set(trafficWindow.start);
  const traffic: LinkTraffic[] = [];
  for (const [i, code] of codes.entries()) {
    const targetUrl = `https://example.com/bot/${String(i + 1)}`;
    const created = await createLink({ targetUrl, alias: code });
    if (!created.ok) {
      // Otro proceso pudo crear el mismo alias entre la comprobación y el alta.
      if (created.error === 'alias-taken') return err('seed-already-used');
      throw new Error(`El bot no pudo crear ${code} (${created.error})`);
    }
    const byHour = Array<number>(HOURS_PER_DAY).fill(0);
    traffic.push({ code, clicks: 0, byCountry: {}, byDevice: {}, byHour });
  }

  const random = seededRandom(config.seed);
  // Pesos 1, 1/2, 1/3…: el primer enlace se lleva muchos clics y los últimos pocos, como en la realidad.
  const pickLink = weightedPicker(traffic.map((link, i) => ({ value: link, weight: 1 / (i + 1) })));
  const pickTime = clickTimePicker(trafficWindow, config.hourWeights);
  const pickCountry = weightedPicker(config.countryWeights);
  const pickDevice = weightedPicker(config.deviceWeights);
  const visits: Visit[] = Array.from({ length: config.clicks }, () => ({
    link: pickLink(random),
    at: pickTime(random),
    country: pickCountry(random),
    device: pickDevice(random),
  }));
  // En orden cronológico: el reloj simulado solo avanza, como uno de verdad.
  visits.sort((a, b) => a.at.getTime() - b.at.getTime());

  for (const { link, at, country, device } of visits) {
    clock.set(at);
    const resolved = await resolveLink(link.code, { userAgent: SAMPLE_USER_AGENTS[device], country });
    if (!resolved.ok) throw new Error(`La visita a ${link.code} falló (${resolved.error})`);
    link.clicks += 1;
    link.byCountry[country] = (link.byCountry[country] ?? 0) + 1;
    link.byDevice[device] = (link.byDevice[device] ?? 0) + 1;
    const hour = at.getUTCHours();
    link.byHour[hour] = (link.byHour[hour] ?? 0) + 1;
  }

  return ok({ window: trafficWindow, links: traffic });
}

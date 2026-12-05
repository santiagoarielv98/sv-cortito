import { parseArgs } from 'node:util';
import { DEVICE_TYPES, type DeviceType } from '../domain/click.ts';
import { err, ok, type Result } from '../domain/result.ts';
import { HOURS_PER_DAY } from './schedule.ts';
import type { Weighted } from './weighted-choice.ts';

export type BotConfig = {
  /** Misma semilla, mismo tráfico. También forma parte del alias: `bot-<semilla>-<n>`. */
  readonly seed: number;
  readonly links: number;
  /** Clics en total. Se reparten con pesos 1, 1/2, 1/3…: pocos enlaces populares y muchos con pocos. */
  readonly clicks: number;
  /** Días hacia atrás desde hoy (UTC) por los que se reparten los clics. */
  readonly days: number;
  /** Códigos ISO 3166-1 alfa-2: la web los traduce con `Intl.DisplayNames`. */
  readonly countryWeights: readonly Weighted<string>[];
  readonly deviceWeights: readonly Weighted<DeviceType>[];
  /** 24 pesos; el índice es la hora UTC. */
  readonly hourWeights: readonly number[];
};

export const MAX_SEED = 4_294_967_295;
const MAX_LINKS = 100_000;
const MAX_CLICKS = 1_000_000;
const MAX_DAYS = 365;

// Un día cualquiera: valle de madrugada, subida por la mañana y pico por la tarde-noche.
const DEFAULT_HOUR_WEIGHTS = [1, 1, 1, 1, 1, 2, 3, 5, 7, 8, 8, 7, 8, 8, 7, 7, 7, 8, 9, 10, 9, 7, 4, 2];

export const DEFAULT_BOT_CONFIG: BotConfig = {
  seed: 42,
  links: 5,
  clicks: 500,
  days: 7,
  countryWeights: [
    { value: 'ES', weight: 35 },
    { value: 'AR', weight: 25 },
    { value: 'MX', weight: 20 },
    { value: 'US', weight: 12 },
    { value: 'DE', weight: 8 },
  ],
  deviceWeights: [
    { value: 'desktop', weight: 35 },
    { value: 'mobile', weight: 55 },
    { value: 'tablet', weight: 8 },
    { value: 'other', weight: 2 },
  ],
  hourWeights: DEFAULT_HOUR_WEIGHTS,
};

const OPTIONS = {
  seed: { type: 'string' },
  links: { type: 'string' },
  clicks: { type: 'string' },
  days: { type: 'string' },
  countries: { type: 'string' },
  devices: { type: 'string' },
  hours: { type: 'string' },
} as const;

const INTEGER = /^\d+$/;
const WEIGHT = /^\d+(\.\d+)?$/;
const COUNTRY_CODE = /^[A-Z]{2}$/;

function readOptions(args: readonly string[]) {
  try {
    // pnpm puede dejar pasar el `--` con el que se separan los argumentos del script.
    const rest = args[0] === '--' ? args.slice(1) : [...args];
    return ok(parseArgs({ args: rest, options: OPTIONS, strict: true, allowPositionals: false }).values);
  } catch (error) {
    return err(`Argumentos no válidos: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function parseInteger(
  option: string,
  raw: string | undefined,
  fallback: number,
  [min, max]: [number, number],
): Result<number, string> {
  if (raw === undefined) return ok(fallback);
  const value = Number(raw);
  if (!INTEGER.test(raw) || value < min || value > max) {
    return err(`--${option} tiene que ser un número entero entre ${String(min)} y ${String(max)}`);
  }
  return ok(value);
}

/** `CLAVE=peso,CLAVE=peso`, con claves sin repetir y algún peso mayor que 0. */
function parseWeights(
  option: string,
  raw: string,
  normalizeKey: (key: string) => string | null,
): Result<Map<string, number>, string> {
  const weights = new Map<string, number>();
  for (const pair of raw.split(',')) {
    const [rawKey = '', rawWeight = '', ...extra] = pair.split('=').map((part) => part.trim());
    const key = normalizeKey(rawKey);
    if (key === null || extra.length > 0 || !WEIGHT.test(rawWeight)) {
      return err(`--${option} tiene que ser una lista CLAVE=peso separada por comas`);
    }
    if (weights.has(key)) return err(`--${option} repite ${key}`);
    weights.set(key, Number(rawWeight));
  }
  if (![...weights.values()].some((weight) => weight > 0)) {
    return err(`--${option} necesita al menos un peso mayor que 0`);
  }
  return ok(weights);
}

function parseCountries(raw: string | undefined): Result<readonly Weighted<string>[], string> {
  if (raw === undefined) return ok(DEFAULT_BOT_CONFIG.countryWeights);
  const toCode = (key: string) => (COUNTRY_CODE.test(key.toUpperCase()) ? key.toUpperCase() : null);
  const weights = parseWeights('countries', raw, toCode);
  if (!weights.ok) return err(`${weights.error} (códigos ISO de dos letras, por ejemplo ES=3,AR=2)`);
  return ok([...weights.value].map(([value, weight]) => ({ value, weight })));
}

function parseDevices(raw: string | undefined): Result<readonly Weighted<DeviceType>[], string> {
  if (raw === undefined) return ok(DEFAULT_BOT_CONFIG.deviceWeights);
  const toDevice = (key: string) => ((DEVICE_TYPES as readonly string[]).includes(key) ? key : null);
  const weights = parseWeights('devices', raw, toDevice);
  if (!weights.ok) return err(`${weights.error} (dispositivos: ${DEVICE_TYPES.join(', ')})`);
  return ok(DEVICE_TYPES.map((value) => ({ value, weight: weights.value.get(value) ?? 0 })));
}

function parseHours(raw: string | undefined): Result<readonly number[], string> {
  if (raw === undefined) return ok(DEFAULT_BOT_CONFIG.hourWeights);
  const parts = raw.split(',').map((part) => part.trim());
  if (parts.length !== HOURS_PER_DAY || !parts.every((part) => WEIGHT.test(part))) {
    return err(`--hours tiene que ser una lista de ${String(HOURS_PER_DAY)} pesos, de las 00 a las 23 UTC`);
  }
  const weights = parts.map(Number);
  if (!weights.some((weight) => weight > 0)) return err('--hours necesita al menos un peso mayor que 0');
  return ok(weights);
}

/** Configuración del bot a partir de los argumentos; lo que no se indica toma el valor por defecto. */
export function parseBotArgs(args: readonly string[]): Result<BotConfig, string> {
  const options = readOptions(args);
  if (!options.ok) return options;
  const values = options.value;

  const seed = parseInteger('seed', values.seed, DEFAULT_BOT_CONFIG.seed, [0, MAX_SEED]);
  if (!seed.ok) return seed;
  const links = parseInteger('links', values.links, DEFAULT_BOT_CONFIG.links, [1, MAX_LINKS]);
  if (!links.ok) return links;
  const clicks = parseInteger('clicks', values.clicks, DEFAULT_BOT_CONFIG.clicks, [0, MAX_CLICKS]);
  if (!clicks.ok) return clicks;
  const days = parseInteger('days', values.days, DEFAULT_BOT_CONFIG.days, [1, MAX_DAYS]);
  if (!days.ok) return days;
  const countryWeights = parseCountries(values.countries);
  if (!countryWeights.ok) return countryWeights;
  const deviceWeights = parseDevices(values.devices);
  if (!deviceWeights.ok) return deviceWeights;
  const hourWeights = parseHours(values.hours);
  if (!hourWeights.ok) return hourWeights;

  return ok({
    seed: seed.value,
    links: links.value,
    clicks: clicks.value,
    days: days.value,
    countryWeights: countryWeights.value,
    deviceWeights: deviceWeights.value,
    hourWeights: hourWeights.value,
  });
}

import type { Random } from './random.ts';
import { weightedPicker } from './weighted-choice.ts';

export const HOURS_PER_DAY = 24;
const HOUR_MS = 3_600_000;
const DAY_MS = HOURS_PER_DAY * HOUR_MS;

/** Ventana de días completos en UTC: empieza a medianoche para que la hora elegida sea la hora UTC. */
export type TrafficWindow = { readonly start: Date; readonly days: number };

/** Los `days` días anteriores a hoy (UTC). Termina a medianoche de hoy: ningún clic queda en el futuro. */
export function utcWindow(now: Date, days: number): TrafficWindow {
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { start: new Date(todayStart - days * DAY_MS), days };
}

/**
 * Reparto horario: día al azar dentro de la ventana, hora según los pesos (índice = hora UTC) e
 * instante al azar dentro de esa hora.
 */
export function clickTimePicker(
  trafficWindow: TrafficWindow,
  hourWeights: readonly number[],
): (random: Random) => Date {
  if (hourWeights.length !== HOURS_PER_DAY) {
    throw new Error(`Hacen falta ${String(HOURS_PER_DAY)} pesos por hora, uno por hora UTC`);
  }
  const pickHour = weightedPicker(hourWeights.map((weight, hour) => ({ value: hour, weight })));
  return (random) => {
    const day = Math.floor(random() * trafficWindow.days);
    const hour = pickHour(random);
    const withinHour = Math.floor(random() * HOUR_MS);
    return new Date(trafficWindow.start.getTime() + day * DAY_MS + hour * HOUR_MS + withinHour);
  };
}

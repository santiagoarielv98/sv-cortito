import type { DeviceType } from '../domain/click.ts';
import { err, ok, type Result } from '../domain/result.ts';
import type { ShortCode } from '../domain/short-code.ts';
import type { LinkRepository } from './ports.ts';

export type GetLinkStatsError = 'not-found';

export type LinkStats = {
  code: ShortCode;
  totalClicks: number;
  /** De más a menos clics; en empate, por país ascendente y el desconocido (`null`) al final. */
  byCountry: { country: string | null; clicks: number }[];
  /** De más a menos clics; en empate, por dispositivo ascendente. */
  byDevice: { device: DeviceType; clicks: number }[];
  /** Siempre 24 entradas, de 0 a 23 (UTC); las horas sin clics van con 0. */
  byHour: { hour: number; clicks: number }[];
};

const HOURS_PER_DAY = 24;

// Orden por código de carácter, no por idioma: las claves son códigos (ISO, dispositivo), no texto.
function compareKeys(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function byClicksThenKey<T extends { clicks: number }>(keyOf: (item: T) => string | null) {
  return (a: T, b: T) => b.clicks - a.clicks || compareKeys(keyOf(a), keyOf(b));
}

/** Estadísticas de un enlace. No mira la caducidad: un enlace caducado conserva sus clics. */
export function getLinkStatsUseCase({ links }: { links: LinkRepository }) {
  return async (code: ShortCode): Promise<Result<LinkStats, GetLinkStatsError>> => {
    const counts = await links.countClicks(code);
    if (counts === null) return err('not-found');

    const clicksByHour = new Map(counts.byHour.map((entry) => [entry.hour, entry.clicks]));
    return ok({
      code,
      totalClicks: counts.totalClicks,
      byCountry: counts.byCountry.toSorted(byClicksThenKey((entry) => entry.country)),
      byDevice: counts.byDevice.toSorted(byClicksThenKey((entry) => entry.device)),
      byHour: Array.from({ length: HOURS_PER_DAY }, (_, hour) => ({
        hour,
        clicks: clicksByHour.get(hour) ?? 0,
      })),
    });
  };
}

export type GetLinkStats = ReturnType<typeof getLinkStatsUseCase>;

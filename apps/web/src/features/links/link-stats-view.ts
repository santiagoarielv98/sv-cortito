import type { DeviceType, LinkStats } from '../../lib/api.ts';

export type StatsRow = { key: string; label: string; clicks: number; barPercent: number };

export type LinkStatsView = {
  totalClicks: number;
  detailedClicks: number;
  /** Clics que cuenta el contador pero no tienen fila de detalle (anteriores a las analíticas). */
  clicksWithoutDetail: number;
  byCountry: StatsRow[];
  byDevice: StatsRow[];
  byHour: StatsRow[];
};

const deviceLabels = {
  desktop: 'Ordenador',
  mobile: 'Móvil',
  tablet: 'Tableta',
  other: 'Otro',
} as const satisfies Record<DeviceType, string>;

const countryNames = new Intl.DisplayNames('es', { type: 'region' });

function countryLabel(country: string | null): string {
  if (country === null) return 'Desconocido';
  // `of` lanza RangeError con códigos mal formados (p. ej. «T1»): se muestra el código tal cual.
  try {
    return countryNames.of(country) ?? country;
  } catch {
    return country;
  }
}

// Cada barra se mide contra el grupo con más clics de su bloque: el mayor ocupa todo el ancho.
function withBars(rows: Omit<StatsRow, 'barPercent'>[]): StatsRow[] {
  const max = Math.max(0, ...rows.map((row) => row.clicks));
  return rows.map((row) => ({ ...row, barPercent: max === 0 ? 0 : Math.round((row.clicks / max) * 100) }));
}

export function toLinkStatsView(stats: LinkStats): LinkStatsView {
  const detailedClicks = stats.byDevice.reduce((sum, row) => sum + row.clicks, 0);
  return {
    totalClicks: stats.totalClicks,
    detailedClicks,
    // La API lee contador y desglose en la misma foto, así que no debería ser negativo; por si acaso, 0.
    clicksWithoutDetail: Math.max(0, stats.totalClicks - detailedClicks),
    byCountry: withBars(
      stats.byCountry.map(({ country, clicks }) => ({
        key: country ?? 'unknown',
        label: countryLabel(country),
        clicks,
      })),
    ),
    byDevice: withBars(
      stats.byDevice.map(({ device, clicks }) => ({ key: device, label: deviceLabels[device], clicks })),
    ),
    byHour: withBars(
      stats.byHour.map(({ hour, clicks }) => ({
        key: String(hour),
        label: `${String(hour).padStart(2, '0')}:00`,
        clicks,
      })),
    ),
  };
}

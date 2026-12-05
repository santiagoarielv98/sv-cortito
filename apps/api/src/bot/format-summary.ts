import type { TrafficSummary } from './run-traffic-bot.ts';

const DAY_MS = 86_400_000;

type Count = readonly [key: string, clicks: number | undefined];

/** `clave n · clave n`, de más a menos clics y, en empate, por clave: el mismo orden que el panel. */
function formatCounts(entries: readonly Count[]): string {
  const withClicks = entries.flatMap(([key, clicks = 0]) => (clicks > 0 ? [{ key, clicks }] : []));
  if (withClicks.length === 0) return '—';
  return withClicks
    .toSorted((a, b) => b.clicks - a.clicks || (a.key < b.key ? -1 : 1))
    .map(({ key, clicks }) => `${key} ${String(clicks)}`)
    .join(' · ');
}

const isoDate = (instant: Date) => instant.toISOString().slice(0, 10);
const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}h`;

/** Resumen legible del tráfico generado, para compararlo con el panel de analíticas. */
export function formatTrafficSummary({ window: trafficWindow, links }: TrafficSummary): string {
  const end = new Date(trafficWindow.start.getTime() + trafficWindow.days * DAY_MS);
  const total = links.reduce((sum, link) => sum + link.clicks, 0);
  const period = `${isoDate(trafficWindow.start)} → ${isoDate(end)}`;
  const lines = [`Ventana (UTC): ${period} · ${String(links.length)} enlaces · ${String(total)} clics`, ''];
  for (const link of links) {
    const hours = formatCounts(link.byHour.map((clicks, hour): Count => [hourLabel(hour), clicks]));
    lines.push(
      `${link.code} · ${String(link.clicks)} clics`,
      `  País:        ${formatCounts(Object.entries(link.byCountry))}`,
      `  Dispositivo: ${formatCounts(Object.entries(link.byDevice))}`,
      `  Hora UTC:    ${hours === '—' ? hours : `${hours} (el resto, 0)`}`,
      '',
    );
  }
  return lines.join('\n');
}

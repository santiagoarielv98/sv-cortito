import { describe, expect, it } from 'vitest';
import type { LinkStats } from '../../lib/api.ts';
import { toLinkStatsView } from './link-stats-view.ts';

const hours = (clicksByHour: Record<number, number>) =>
  Array.from({ length: 24 }, (_, hour) => ({ hour, clicks: clicksByHour[hour] ?? 0 }));

const stats: LinkStats = {
  code: 'abc1234',
  totalClicks: 7,
  byCountry: [
    { country: 'AR', clicks: 3 },
    { country: null, clicks: 2 },
  ],
  byDevice: [
    { device: 'mobile', clicks: 3 },
    { device: 'desktop', clicks: 1 },
    { device: 'tablet', clicks: 1 },
  ],
  byHour: hours({ 9: 4, 21: 1 }),
};

describe('toLinkStatsView', () => {
  it('cuenta como clics sin detalle la diferencia entre el total y el desglose', () => {
    const view = toLinkStatsView(stats);

    expect(view.totalClicks).toBe(7);
    expect(view.detailedClicks).toBe(5);
    expect(view.clicksWithoutDetail).toBe(2);
  });

  it('no da clics sin detalle cuando el desglose cuadra con el total', () => {
    const view = toLinkStatsView({ ...stats, totalClicks: 5 });

    expect(view.clicksWithoutDetail).toBe(0);
  });

  it('nombra los países en español y llama «Desconocido» al país nulo', () => {
    const view = toLinkStatsView(stats);

    expect(view.byCountry.map((row) => row.label)).toEqual(['Argentina', 'Desconocido']);
  });

  it('deja el código tal cual si no es un código de región válido', () => {
    const view = toLinkStatsView({ ...stats, byCountry: [{ country: 'T1', clicks: 1 }] });

    expect(view.byCountry.map((row) => row.label)).toEqual(['T1']);
  });

  it('nombra los dispositivos en español', () => {
    const view = toLinkStatsView({
      ...stats,
      byDevice: [
        { device: 'desktop', clicks: 1 },
        { device: 'mobile', clicks: 1 },
        { device: 'tablet', clicks: 1 },
        { device: 'other', clicks: 1 },
      ],
    });

    expect(view.byDevice.map((row) => row.label)).toEqual(['Ordenador', 'Móvil', 'Tableta', 'Otro']);
  });

  it('mantiene las 24 horas con su etiqueta, también las que no tienen clics', () => {
    const view = toLinkStatsView(stats);

    expect(view.byHour).toHaveLength(24);
    expect(view.byHour[0]).toMatchObject({ label: '00:00', clicks: 0 });
    expect(view.byHour[9]).toMatchObject({ label: '09:00', clicks: 4 });
    expect(view.byHour[23]).toMatchObject({ label: '23:00', clicks: 0 });
  });

  it('mide cada barra en porcentaje del grupo con más clics de su bloque', () => {
    const view = toLinkStatsView(stats);

    expect(view.byDevice.map((row) => row.barPercent)).toEqual([100, 33, 33]);
    expect(view.byHour[9]?.barPercent).toBe(100);
    expect(view.byHour[21]?.barPercent).toBe(25);
    expect(view.byHour[0]?.barPercent).toBe(0);
  });

  it('deja todas las barras a 0 si el enlace no tiene clics', () => {
    const view = toLinkStatsView({
      code: 'abc1234',
      totalClicks: 0,
      byCountry: [],
      byDevice: [],
      byHour: hours({}),
    });

    expect(view.detailedClicks).toBe(0);
    expect(view.byHour.every((row) => row.barPercent === 0)).toBe(true);
  });
});

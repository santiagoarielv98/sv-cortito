import { describe, expect, it } from 'vitest';
import { seededRandom } from './random.ts';
import { clickTimePicker, utcWindow } from './schedule.ts';

describe('utcWindow', () => {
  it('termina al empezar el día UTC de hoy y empieza tantos días antes', () => {
    expect(utcWindow(new Date('2026-12-05T15:42:10.123Z'), 7)).toEqual({
      start: new Date('2026-11-28T00:00:00.000Z'),
      days: 7,
    });
  });
});

describe('clickTimePicker', () => {
  const trafficWindow = { start: new Date('2026-11-28T00:00:00.000Z'), days: 7 };
  const end = new Date('2026-12-05T00:00:00.000Z');
  const onlyHour = (hour: number) => Array.from({ length: 24 }, (_, h) => (h === hour ? 1 : 0));

  it('reparte los clics por los días de la ventana, sin salirse', () => {
    const pickTime = clickTimePicker(trafficWindow, onlyHour(0));
    const random = seededRandom(3);
    const times = Array.from({ length: 2_000 }, () => pickTime(random));

    expect(times.every((time) => time >= trafficWindow.start && time < end)).toBe(true);
    const days = new Set(times.map((time) => time.toISOString().slice(0, 10)));
    expect(days.size).toBe(7);
  });

  it('solo usa las horas UTC con peso', () => {
    const pickTime = clickTimePicker(trafficWindow, onlyHour(17));
    const random = seededRandom(4);

    const hours = new Set(Array.from({ length: 500 }, () => pickTime(random).getUTCHours()));

    expect(hours).toEqual(new Set([17]));
  });

  it('respeta la proporción de los pesos por hora', () => {
    const weights = Array.from({ length: 24 }, (_, h) => (h === 9 ? 3 : h === 21 ? 1 : 0));
    const pickTime = clickTimePicker(trafficWindow, weights);
    const random = seededRandom(5);
    const hours = Array.from({ length: 10_000 }, () => pickTime(random).getUTCHours());

    const shareAt9 = hours.filter((hour) => hour === 9).length / hours.length;
    expect(shareAt9).toBeGreaterThan(0.73);
    expect(shareAt9).toBeLessThan(0.77);
  });

  it('rechaza una lista de pesos que no tenga 24 horas', () => {
    expect(() => clickTimePicker(trafficWindow, [1, 2, 3])).toThrow();
  });
});

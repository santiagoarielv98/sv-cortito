import { describe, expect, it } from 'vitest';
import { seededRandom } from './random.ts';

const take = (random: () => number, n: number) => Array.from({ length: n }, () => random());

describe('seededRandom', () => {
  it('con la misma semilla da siempre la misma secuencia', () => {
    expect(take(seededRandom(42), 5)).toEqual(take(seededRandom(42), 5));
  });

  it('con otra semilla da otra secuencia', () => {
    expect(take(seededRandom(42), 5)).not.toEqual(take(seededRandom(43), 5));
  });

  it('da números en [0, 1) repartidos por todo el intervalo', () => {
    const values = take(seededRandom(7), 10_000);

    expect(values.every((value) => value >= 0 && value < 1)).toBe(true);
    // Cada décima parte del intervalo recibe en torno al 10 %: no hay zonas vacías.
    for (let tenth = 0; tenth < 10; tenth++) {
      const share = values.filter((value) => Math.floor(value * 10) === tenth).length / values.length;
      expect(share).toBeGreaterThan(0.08);
      expect(share).toBeLessThan(0.12);
    }
  });
});

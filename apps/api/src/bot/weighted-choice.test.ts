import { describe, expect, it } from 'vitest';
import { seededRandom } from './random.ts';
import { weightedPicker } from './weighted-choice.ts';

const fixed = (value: number) => () => value;

describe('weightedPicker', () => {
  const pick = weightedPicker([
    { value: 'a', weight: 1 },
    { value: 'b', weight: 0 },
    { value: 'c', weight: 3 },
  ]);

  it('reparte [0, 1) en tramos proporcionales al peso', () => {
    // Pesos 1 y 3 sobre un total de 4: «a» ocupa [0, 0.25) y «c» [0.25, 1).
    expect(pick(fixed(0))).toBe('a');
    expect(pick(fixed(0.249))).toBe('a');
    expect(pick(fixed(0.25))).toBe('c');
    expect(pick(fixed(0.999))).toBe('c');
  });

  it('nunca elige una opción con peso 0', () => {
    const random = seededRandom(1);
    const picked = new Set(Array.from({ length: 1_000 }, () => pick(random)));

    expect(picked).toEqual(new Set(['a', 'c']));
  });

  it('con muchas elecciones se acerca a la proporción de los pesos', () => {
    const random = seededRandom(2);
    const picks = Array.from({ length: 10_000 }, () => pick(random));
    const shareOfC = picks.filter((value) => value === 'c').length / picks.length;

    expect(shareOfC).toBeGreaterThan(0.73);
    expect(shareOfC).toBeLessThan(0.77);
  });

  it('rechaza una lista sin ningún peso positivo', () => {
    expect(() => weightedPicker([])).toThrow();
    expect(() => weightedPicker([{ value: 'a', weight: 0 }])).toThrow();
  });

  it('rechaza pesos negativos o no finitos', () => {
    expect(() => weightedPicker([{ value: 'a', weight: -1 }])).toThrow();
    expect(() => weightedPicker([{ value: 'a', weight: Number.POSITIVE_INFINITY }])).toThrow();
  });
});

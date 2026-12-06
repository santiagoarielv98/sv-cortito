import { describe, expect, it } from 'vitest';
import { retryDelay } from './click-queue-consumer.ts';

describe('pausa entre reintentos del consumidor', () => {
  it('empieza en la pausa inicial, se dobla en cada fallo seguido y se queda en el máximo', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 20].map((failures) =>
      retryDelay({ failures, initialMs: 1000, maxMs: 30_000 }),
    );

    expect(delays).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
  });
});

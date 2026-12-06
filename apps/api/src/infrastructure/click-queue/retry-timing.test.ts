import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pause, retryDelay, settlesWithin } from './retry-timing.ts';

describe('pausa entre reintentos del consumidor', () => {
  it('empieza en la pausa inicial, se dobla en cada fallo seguido y se queda en el máximo', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 20].map((failures) =>
      retryDelay({ failures, initialMs: 1000, maxMs: 30_000 }),
    );

    expect(delays).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
  });
});

describe('esperas con tope', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Si la promesa ya terminó, sin esperar más tiempo del que se ha adelantado el reloj. */
  async function isSettled(promise: Promise<unknown>): Promise<boolean> {
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    return settled;
  }

  it('la pausa termina al cumplir su tiempo, no antes', async () => {
    const { finished } = pause(1000);

    await vi.advanceTimersByTimeAsync(999);
    expect(await isSettled(finished)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await isSettled(finished)).toBe(true);
  });

  it('wakeUp corta la pausa al momento y no deja el temporizador vivo', async () => {
    const { finished, wakeUp } = pause(30_000);

    wakeUp();

    expect(await isSettled(finished)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settlesWithin vuelve en cuanto la promesa termina, aunque sea con error', async () => {
    const failing = Promise.reject(new Error('fallo'));

    expect(await isSettled(settlesWithin(failing, 5000))).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settlesWithin no espera más del tope a una promesa que no termina', async () => {
    const waiting = settlesWithin(new Promise<never>(() => undefined), 5000);

    await vi.advanceTimersByTimeAsync(4999);
    expect(await isSettled(waiting)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await isSettled(waiting)).toBe(true);
  });
});

import type { Clock } from '../application/ports.ts';

/** Reloj que no avanza solo: el bot lo coloca en el instante de cada visita antes de hacerla. */
export type SimulatedClock = { readonly now: Clock; set(instant: Date): void };

export function simulatedClock(start: Date): SimulatedClock {
  let current = start;
  return {
    now: () => current,
    set(instant) {
      current = instant;
    },
  };
}

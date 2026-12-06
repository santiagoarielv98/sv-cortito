/**
 * Pausa tras `failures` fallos seguidos: la inicial, doblada en cada fallo, hasta el máximo. Con
 * Postgres o Redis caídos mucho rato, el bucle no los martillea; al volver, tarda como mucho el máximo.
 */
export function retryDelay({
  failures,
  initialMs,
  maxMs,
}: {
  failures: number;
  initialMs: number;
  maxMs: number;
}): number {
  return Math.min(initialMs * 2 ** (failures - 1), maxMs);
}

/** Espera a que la promesa termine, como mucho `ms`. No lanza: solo se usa para esperar. */
export async function settlesWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise.catch(() => undefined), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Una pausa de `ms` que `wakeUp()` corta antes de tiempo: al detener el consumidor, el bucle no se
 * queda esperando la pausa entera. Llamar a `wakeUp()` cuando ya terminó no hace nada.
 */
export function pause(ms: number): { finished: Promise<void>; wakeUp: () => void } {
  let wakeUp = (): void => undefined;
  const finished = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    wakeUp = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  return { finished, wakeUp };
}

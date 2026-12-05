import type { Random } from './random.ts';

export type Weighted<T> = { readonly value: T; readonly weight: number };

/**
 * Elección ponderada: cada opción ocupa en [0, 1) un tramo proporcional a su peso. Los acumulados
 * se calculan una vez y cada elección es una búsqueda binaria, porque el bot elige enlace entre
 * miles en cada visita.
 */
export function weightedPicker<T>(options: readonly Weighted<T>[]): (random: Random) => T {
  if (options.some((option) => !Number.isFinite(option.weight) || option.weight < 0)) {
    throw new Error('Los pesos tienen que ser números finitos mayores o iguales que 0');
  }
  const cumulative: number[] = [];
  let total = 0;
  for (const option of options) {
    total += option.weight;
    cumulative.push(total);
  }
  if (total <= 0) throw new Error('Hace falta al menos una opción con peso mayor que 0');

  return (random) => {
    const target = random() * total;
    // Primer acumulado estrictamente mayor que el objetivo: así un peso 0 nunca sale elegido.
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((cumulative[middle] ?? total) > target) high = middle;
      else low = middle + 1;
    }
    const chosen = options[low];
    if (chosen === undefined) throw new Error('Elección ponderada fuera de rango');
    return chosen.value;
  };
}

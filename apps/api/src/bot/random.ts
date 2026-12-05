/** Número pseudoaleatorio en [0, 1). Entra por parámetro para que el bot sea reproducible. */
export type Random = () => number;

/**
 * Generador con semilla (mulberry32): misma semilla, misma secuencia. No sirve para nada secreto
 * (para eso está `crypto`, ADR 0002); aquí lo que se busca es poder repetir el tráfico.
 */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

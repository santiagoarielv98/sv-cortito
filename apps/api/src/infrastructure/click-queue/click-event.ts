import { z } from 'zod';
import { DEVICE_TYPES, type Click } from '../../domain/click.ts';
import { parseShortCode } from '../../domain/short-code.ts';

/** Nombres por defecto del stream y del grupo de consumidores; los tests usan otros, únicos. */
export const CLICK_STREAM = 'click-events';
export const CLICK_GROUP = 'click-recorder';

/**
 * Campos de una entrada del stream de clics. Exactamente estos cinco: ni IP ni `User-Agent`
 * (ADR 0008, también en la cola). Redis guarda cadenas: la hora va en ISO 8601 y el país
 * desconocido, vacío.
 */
export type ClickEventFields = {
  eventId: string;
  code: string;
  clickedAt: string;
  device: string;
  country: string;
};

export function toClickEventFields(click: Click): ClickEventFields {
  return {
    eventId: click.eventId,
    code: click.code,
    clickedAt: click.clickedAt.toISOString(),
    device: click.device,
    country: click.country ?? '',
  };
}

// Las mismas restricciones que la base de datos: lo que pasa de aquí, Postgres lo acepta.
const clickEventSchema = z.object({
  // Minúsculas: Postgres trata igual un uuid en mayúsculas, pero el lote se ordena y se deduplica
  // comparando texto, y dos formas del mismo id irían por separado.
  eventId: z.uuid().transform((value) => value.toLowerCase()),
  code: z.string().transform((value, ctx) => {
    const code = parseShortCode(value);
    if (code === null) {
      ctx.addIssue({ code: 'custom', message: 'no es un código corto' });
      return z.NEVER;
    }
    return code;
  }),
  clickedAt: z.iso.datetime().transform((value) => new Date(value)),
  device: z.enum(DEVICE_TYPES),
  country: z
    .union([z.literal(''), z.string().regex(/^[A-Z]{2}$/)])
    .transform((value) => (value === '' ? null : value)),
});

/** El clic de una entrada del stream, o `null` si no tiene la forma acordada. */
export function parseClickEvent(fields: unknown): Click | null {
  const parsed = clickEventSchema.safeParse(fields);
  return parsed.success ? parsed.data : null;
}

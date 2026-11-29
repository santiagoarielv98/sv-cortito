import { z } from '@hono/zod-openapi';

/** Forma única de los errores de la API: un código estable para programas y un mensaje para personas. */
export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'alias-taken' }),
      message: z.string().openapi({ example: 'Ese alias ya está en uso.' }),
    }),
  })
  .openapi('Error');

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

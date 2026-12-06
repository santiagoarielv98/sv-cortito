import { z } from 'zod';

/** Una entrada leída del stream. `message` null: seguía pendiente pero ya no está en el stream. */
export type StreamEntry = { id: string; message: Record<string, string> | null };

// Respuesta en crudo de XREADGROUP (RESP2): `[stream, [[id, [campo, valor, …]], …]]` por stream, o
// null si no había nada. Una entrada pendiente que se borró del stream llega con los campos a null:
// se lee en crudo porque la transformación de node-redis 5 no lo admite y lanza un TypeError.
const readReplySchema = z
  .array(z.tuple([z.string(), z.array(z.tuple([z.string(), z.array(z.string()).nullable()]))]))
  .nullable();

const streamEntrySchema = z.object({ id: z.string(), message: z.record(z.string(), z.string()) });

// Respuesta de XAUTOCLAIM: el cursor para seguir (`0-0`: se acabó la lista) y las entradas reclamadas.
const claimReplySchema = z.object({ nextId: z.string(), messages: z.array(streamEntrySchema.nullable()) });

function toMessage(fields: string[] | null): Record<string, string> | null {
  if (fields === null) return null;
  const message: Record<string, string> = {};
  for (let i = 0; i + 1 < fields.length; i += 2) message[fields[i] as string] = fields[i + 1] as string;
  return message;
}

/** Las entradas de una respuesta en crudo de XREADGROUP, de todos los streams. */
export function parseReadReply(reply: unknown): StreamEntry[] {
  return (
    readReplySchema
      .parse(reply)
      ?.flatMap(([, entries]) => entries.map(([id, fields]) => ({ id, message: toMessage(fields) }))) ?? []
  );
}

/** El cursor y las entradas reclamadas de una respuesta de `xAutoClaim` de node-redis. */
export function parseClaimReply(reply: unknown): { nextId: string; entries: StreamEntry[] } {
  const { nextId, messages } = claimReplySchema.parse(reply);
  // null: una entrada borrada del stream que seguía pendiente; XAUTOCLAIM ya la quita de la lista.
  return { nextId, entries: messages.filter((entry) => entry !== null) };
}

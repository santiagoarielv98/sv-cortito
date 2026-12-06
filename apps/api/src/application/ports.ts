import type { Click, DeviceType } from '../domain/click.ts';
import type { Link } from '../domain/link.ts';
import type { Result } from '../domain/result.ts';
import type { ShortCode } from '../domain/short-code.ts';

/** Recuentos crudos: solo los grupos con clics y sin orden garantizado (el caso de uso rellena y ordena). */
export type ClickCounts = {
  /** El contador del enlace: incluye los clics anteriores a la v2, que no tienen fila. */
  totalClicks: number;
  byCountry: { country: string | null; clicks: number }[];
  byDevice: { device: DeviceType; clicks: number }[];
  /** Hora del día en UTC, 0-23. */
  byHour: { hour: number; clicks: number }[];
};

export type LinkRepository = {
  /** Falla con `code-taken` si el código ya existe: la unicidad la decide el almacenamiento. */
  insert(link: Link): Promise<Result<void, 'code-taken'>>;
  /**
   * Puede venir de una caché (ADR 0010): entonces `clicks` puede ir hasta un TTL por detrás. La
   * redirección no lo usa; el listado y las estadísticas leen el contador por otros métodos.
   */
  findByCode(code: ShortCode): Promise<Link | null>;
  /**
   * Registra un lote de clics en una transacción: guarda la fila de cada clic y suma al contador de
   * cada enlace los que se guardaron de verdad. Idempotente por `eventId`: un evento ya registrado
   * (en otra llamada o repetido en el lote) no suma ni deja otra fila. Si falla un clic, no queda
   * nada del lote. Un lote vacío no hace nada.
   *
   * Con la cola de clics (v4), la versión decorada puede volver antes de que el clic esté guardado:
   * lo publica en Redis y un consumidor lo escribe después, así que el contador y las estadísticas
   * pueden ir unos instantes por detrás de las visitas.
   */
  recordClicks(clicks: readonly Click[]): Promise<void>;
  listRecent(limit: number): Promise<Link[]>;
  /** Contador y recuentos leídos en la misma foto, para que cuadren. `null` si el enlace no existe. */
  countClicks(code: ShortCode): Promise<ClickCounts | null>;
};

export type Clock = () => Date;
export type CodeGenerator = () => ShortCode;
/** Un UUID nuevo por llamada (`crypto.randomUUID` en producción). */
export type EventIdGenerator = () => string;

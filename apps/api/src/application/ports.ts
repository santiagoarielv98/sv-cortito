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
  /** Suma uno al contador del enlace y guarda la fila del clic: o las dos cosas o ninguna. */
  recordClick(click: Click): Promise<void>;
  listRecent(limit: number): Promise<Link[]>;
  /** Contador y recuentos leídos en la misma foto, para que cuadren. `null` si el enlace no existe. */
  countClicks(code: ShortCode): Promise<ClickCounts | null>;
};

export type Clock = () => Date;
export type CodeGenerator = () => ShortCode;

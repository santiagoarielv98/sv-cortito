import type { Link } from '../domain/link.ts';
import type { Result } from '../domain/result.ts';
import type { ShortCode } from '../domain/short-code.ts';

export type LinkRepository = {
  /** Falla con `code-taken` si el código ya existe: la unicidad la decide el almacenamiento. */
  insert(link: Link): Promise<Result<void, 'code-taken'>>;
  findByCode(code: ShortCode): Promise<Link | null>;
  incrementClicks(code: ShortCode): Promise<void>;
  listRecent(limit: number): Promise<Link[]>;
};

export type Clock = () => Date;
export type CodeGenerator = () => ShortCode;

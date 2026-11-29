import type { Link } from '../domain/link.ts';
import type { LinkRepository } from './ports.ts';

// Sin paginación en la v1: el listado es para el panel de administración, con pocos enlaces.
export const LIST_LIMIT = 100;

export function listLinksUseCase({ links }: { links: LinkRepository }) {
  return (): Promise<Link[]> => links.listRecent(LIST_LIMIT);
}

export type ListLinks = ReturnType<typeof listLinksUseCase>;

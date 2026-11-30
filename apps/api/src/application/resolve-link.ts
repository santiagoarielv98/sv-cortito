import { isExpired } from '../domain/link.ts';
import { err, ok, type Result } from '../domain/result.ts';
import type { ShortCode } from '../domain/short-code.ts';
import type { Clock, LinkRepository } from './ports.ts';

export type ResolveLinkError = 'not-found' | 'expired';

type Dependencies = {
  links: LinkRepository;
  clock: Clock;
};

/** Devuelve la URL de destino y cuenta el clic. */
export function resolveLinkUseCase({ links, clock }: Dependencies) {
  return async (code: ShortCode): Promise<Result<string, ResolveLinkError>> => {
    const link = await links.findByCode(code);
    if (link === null) return err('not-found');
    if (isExpired(link, clock())) return err('expired');
    await links.incrementClicks(code);
    return ok(link.targetUrl);
  };
}

export type ResolveLink = ReturnType<typeof resolveLinkUseCase>;

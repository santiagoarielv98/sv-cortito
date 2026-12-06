import { classifyDevice } from '../domain/click.ts';
import { isExpired } from '../domain/link.ts';
import { err, ok, type Result } from '../domain/result.ts';
import type { ShortCode } from '../domain/short-code.ts';
import type { Clock, EventIdGenerator, LinkRepository } from './ports.ts';

export type ResolveLinkError = 'not-found' | 'expired';

/** Lo que se sabe de quien sigue el enlace. Se usa para clasificar, no se guarda tal cual. */
export type Visit = {
  userAgent: string | null;
  country: string | null;
};

type Dependencies = {
  links: LinkRepository;
  clock: Clock;
  generateEventId: EventIdGenerator;
};

/** Devuelve la URL de destino y registra el clic. */
export function resolveLinkUseCase({ links, clock, generateEventId }: Dependencies) {
  return async (code: ShortCode, visit: Visit): Promise<Result<string, ResolveLinkError>> => {
    const now = clock();
    const link = await links.findByCode(code);
    if (link === null) return err('not-found');
    if (isExpired(link, now)) return err('expired');
    await links.recordClicks([
      {
        eventId: generateEventId(),
        code,
        clickedAt: now,
        device: classifyDevice(visit.userAgent),
        country: visit.country,
      },
    ]);
    return ok(link.targetUrl);
  };
}

export type ResolveLink = ReturnType<typeof resolveLinkUseCase>;

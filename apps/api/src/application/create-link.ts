import { newLink, type Link, type LinkError } from '../domain/link.ts';
import { err, type Result } from '../domain/result.ts';
import { parseAlias, type AliasError, type ShortCode } from '../domain/short-code.ts';
import type { Clock, CodeGenerator, LinkRepository } from './ports.ts';

export type CreateLinkInput = {
  targetUrl: string;
  alias?: string | undefined;
  expiresAt?: Date | undefined;
};

export type CreateLinkError = LinkError | AliasError | 'alias-taken' | 'code-generation-failed';

// ADR 0002: con 7 caracteres base62 que choquen 3 seguidos indica un fallo real, no mala suerte.
export const MAX_GENERATION_ATTEMPTS = 3;

type Dependencies = {
  links: LinkRepository;
  clock: Clock;
  generateCode: CodeGenerator;
  ownHost: string;
};

export function createLinkUseCase({ links, clock, generateCode, ownHost }: Dependencies) {
  return async (input: CreateLinkInput): Promise<Result<Link, CreateLinkError>> => {
    const now = clock();
    const build = (code: ShortCode) =>
      newLink({ code, targetUrl: input.targetUrl, expiresAt: input.expiresAt ?? null, now, ownHost });

    if (input.alias !== undefined) {
      const alias = parseAlias(input.alias);
      if (!alias.ok) return alias;
      const link = build(alias.value);
      if (!link.ok) return link;
      const inserted = await links.insert(link.value);
      return inserted.ok ? link : err('alias-taken');
    }

    for (let attempt = 1; attempt <= MAX_GENERATION_ATTEMPTS; attempt++) {
      const link = build(generateCode());
      if (!link.ok) return link;
      const inserted = await links.insert(link.value);
      if (inserted.ok) return link;
    }
    return err('code-generation-failed');
  };
}

export type CreateLink = ReturnType<typeof createLinkUseCase>;

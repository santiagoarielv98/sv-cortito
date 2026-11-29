import { err, ok, type Result } from './result.ts';
import type { ShortCode } from './short-code.ts';

export type Link = {
  readonly code: ShortCode;
  readonly targetUrl: string;
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly clicks: number;
};

export type TargetUrlError = 'invalid-url' | 'unsupported-protocol' | 'url-too-long' | 'self-referencing-url';
export type LinkError = TargetUrlError | 'expiry-not-in-future';

export const MAX_URL_LENGTH = 2048;

export function validateTargetUrl(raw: string, ownHost: string): Result<string, TargetUrlError> {
  if (raw.length > MAX_URL_LENGTH) return err('url-too-long');
  if (!URL.canParse(raw)) return err('invalid-url');
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return err('unsupported-protocol');
  // Un enlace corto que apunta a otro de este mismo dominio puede formar un bucle de redirecciones.
  if (url.host === ownHost) return err('self-referencing-url');
  return ok(url.href);
}

type NewLinkInput = {
  code: ShortCode;
  targetUrl: string;
  expiresAt: Date | null;
  now: Date;
  ownHost: string;
};

export function newLink({ code, targetUrl, expiresAt, now, ownHost }: NewLinkInput): Result<Link, LinkError> {
  const url = validateTargetUrl(targetUrl, ownHost);
  if (!url.ok) return url;
  if (expiresAt !== null && expiresAt <= now) return err('expiry-not-in-future');
  return ok({ code, targetUrl: url.value, createdAt: now, expiresAt, clicks: 0 });
}

export function isExpired(link: Link, now: Date): boolean {
  return link.expiresAt !== null && link.expiresAt <= now;
}

import type { ShortCode } from './short-code.ts';

// Lista constante + unión de literales en vez de `enum` (erasableSyntaxOnly).
export const DEVICE_TYPES = ['desktop', 'mobile', 'tablet', 'other'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

/** Una redirección contada. Sin IP ni User-Agent completo: no identifica al visitante (ADR 0008). */
export type Click = {
  /**
   * UUID que nace con la visita: identifica el clic para registrarlo una sola vez aunque se escriba
   * dos veces (v4, cola con entrega al menos una vez).
   */
  readonly eventId: string;
  readonly code: ShortCode;
  readonly clickedAt: Date;
  readonly device: DeviceType;
  /** ISO 3166-1 alfa-2, o null si no se conoce (todas las visitas reales en la v2). */
  readonly country: string | null;
};

// El orden importa: Googlebot para móvil dice «Android … Mobile» y un iPad antiguo dice «Mobile».
const BOT_PATTERN = /bot|crawl|spider|slurp|facebookexternalhit|preview/i;
const TABLET_PATTERN = /iPad|Tablet|Kindle|Silk|PlayBook/i;
const MOBILE_PATTERN = /Mobi|iPhone|iPod|Windows Phone/i;
const DESKTOP_PATTERN = /Windows NT|Macintosh|X11|CrOS/;

/** Tipo de dispositivo a partir del User-Agent. Lo que no parece un navegador cae en `other`. */
export function classifyDevice(userAgent: string | null): DeviceType {
  if (userAgent === null || userAgent === '') return 'other';
  if (BOT_PATTERN.test(userAgent)) return 'other';
  if (TABLET_PATTERN.test(userAgent)) return 'tablet';
  // Android sin «Mobile» es una tableta: es la convención de Google para los UA de Android.
  if (/Android/i.test(userAgent) && !/Mobi/i.test(userAgent)) return 'tablet';
  if (MOBILE_PATTERN.test(userAgent)) return 'mobile';
  if (DESKTOP_PATTERN.test(userAgent)) return 'desktop';
  return 'other';
}

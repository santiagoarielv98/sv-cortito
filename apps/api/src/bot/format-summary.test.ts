import { describe, expect, it } from 'vitest';
import type { ShortCode } from '../domain/short-code.ts';
import { formatTrafficSummary } from './format-summary.ts';

const hours = (counts: Record<number, number>) => Array.from({ length: 24 }, (_, hour) => counts[hour] ?? 0);

describe('formatTrafficSummary', () => {
  it('imprime la ventana y, por enlace, los clics por país, dispositivo y hora de más a menos', () => {
    const text = formatTrafficSummary({
      window: { start: new Date('2026-11-28T00:00:00.000Z'), days: 7 },
      links: [
        {
          code: 'bot-7-1' as ShortCode,
          clicks: 4,
          byCountry: { AR: 1, ES: 3 },
          byDevice: { desktop: 2, mobile: 2 },
          byHour: hours({ 9: 1, 21: 3 }),
        },
        { code: 'bot-7-2' as ShortCode, clicks: 0, byCountry: {}, byDevice: {}, byHour: hours({}) },
      ],
    });

    expect(text).toBe(
      [
        'Ventana (UTC): 2026-11-28 → 2026-12-05 · 2 enlaces · 4 clics',
        '',
        'bot-7-1 · 4 clics',
        '  País:        ES 3 · AR 1',
        '  Dispositivo: desktop 2 · mobile 2',
        '  Hora UTC:    21h 3 · 09h 1 (el resto, 0)',
        '',
        'bot-7-2 · 0 clics',
        '  País:        —',
        '  Dispositivo: —',
        '  Hora UTC:    —',
        '',
      ].join('\n'),
    );
  });
});

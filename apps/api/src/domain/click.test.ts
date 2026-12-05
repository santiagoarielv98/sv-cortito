import { describe, expect, it } from 'vitest';
import { classifyDevice, type DeviceType } from './click.ts';

// User-Agent reales, copiados de navegadores y rastreadores.
const cases: [string, string | null, DeviceType][] = [
  [
    'Chrome en Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'desktop',
  ],
  [
    'Safari en macOS',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    'desktop',
  ],
  ['Firefox en Linux', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'desktop'],
  [
    'Chrome en ChromeOS',
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'desktop',
  ],
  [
    'Safari en iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'mobile',
  ],
  [
    'Chrome en Android',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'mobile',
  ],
  ['Firefox en Android', 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0', 'mobile'],
  [
    'Safari en iPad (iOS 12)',
    'Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    'tablet',
  ],
  [
    'Chrome en tableta Android',
    'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'tablet',
  ],
  ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'other'],
  [
    'Googlebot para móvil',
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'other',
  ],
  [
    'vista previa de Facebook',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'other',
  ],
  ['vista previa de Slack', 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', 'other'],
  ['vista previa de WhatsApp', 'WhatsApp/2.23.20.0', 'other'],
  ['curl', 'curl/8.4.0', 'other'],
  ['cabecera vacía', '', 'other'],
  ['sin cabecera', null, 'other'],
  // Limitación conocida (ADR 0008): desde iPadOS 13, Safari en iPad se presenta como un Mac.
  [
    'Safari en iPad con UA de escritorio',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    'desktop',
  ],
];

describe('classifyDevice', () => {
  it.each(cases)('%s → %s', (_name, userAgent, expected) => {
    expect(classifyDevice(userAgent)).toBe(expected);
  });
});

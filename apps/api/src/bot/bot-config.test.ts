import { describe, expect, it } from 'vitest';
import { DEFAULT_BOT_CONFIG, parseBotArgs } from './bot-config.ts';

describe('parseBotArgs', () => {
  it('sin argumentos usa la configuración por defecto', () => {
    expect(parseBotArgs([])).toEqual({ ok: true, value: DEFAULT_BOT_CONFIG });
  });

  it('lee la semilla, el número de enlaces y de clics y la ventana de días', () => {
    const parsed = parseBotArgs(['--seed', '7', '--links', '3', '--clicks', '90', '--days', '2']);

    expect(parsed).toMatchObject({ ok: true, value: { seed: 7, links: 3, clicks: 90, days: 2 } });
  });

  it('acepta el separador -- que añade pnpm delante de los argumentos', () => {
    expect(parseBotArgs(['--', '--seed', '7'])).toMatchObject({ ok: true, value: { seed: 7 } });
  });

  it('lee los pesos por país y por dispositivo; los dispositivos sin peso quedan con 0', () => {
    const parsed = parseBotArgs(['--countries', 'es=3,AR=1', '--devices', 'mobile=2,desktop=1.5']);

    expect(parsed).toMatchObject({
      ok: true,
      value: {
        countryWeights: [
          { value: 'ES', weight: 3 },
          { value: 'AR', weight: 1 },
        ],
        deviceWeights: [
          { value: 'desktop', weight: 1.5 },
          { value: 'mobile', weight: 2 },
          { value: 'tablet', weight: 0 },
          { value: 'other', weight: 0 },
        ],
      },
    });
  });

  it('lee los 24 pesos por hora', () => {
    const hours = Array.from({ length: 24 }, (_, hour) => hour);

    expect(parseBotArgs(['--hours', hours.join(',')])).toMatchObject({
      ok: true,
      value: { hourWeights: hours },
    });
  });

  it.each<[string[], string]>([
    [['--seed', '-1'], '--seed'],
    [['--seed', '4294967296'], '--seed'],
    [['--links', '0'], '--links'],
    [['--clicks', 'muchos'], '--clicks'],
    [['--days', '1.5'], '--days'],
    [['--countries', 'T1=3'], '--countries'],
    [['--countries', 'ES=3,ES=1'], '--countries'],
    [['--countries', 'ES=0'], '--countries'],
    [['--devices', 'phone=1'], '--devices'],
    [['--hours', '1,2,3'], '--hours'],
    [['--color', 'azul'], 'color'],
  ])('rechaza %j con un mensaje que nombra la opción', (args, option) => {
    const parsed = parseBotArgs(args);

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain(option);
  });
});

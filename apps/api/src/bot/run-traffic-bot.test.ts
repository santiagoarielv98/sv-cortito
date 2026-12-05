import { describe, expect, it } from 'vitest';
import { TRAFFIC_BOT_ERROR_MESSAGES } from './run-traffic-bot.ts';

describe('TRAFFIC_BOT_ERROR_MESSAGES', () => {
  it('tells how to recover when the seed was already used', () => {
    expect(TRAFFIC_BOT_ERROR_MESSAGES['seed-already-used']).toBe(
      'Ya hay tráfico de esta semilla: usa otra o vacía la BD (`docker compose down -v`)',
    );
  });
});

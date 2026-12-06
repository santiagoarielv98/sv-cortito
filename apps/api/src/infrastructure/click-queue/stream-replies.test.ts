import { describe, expect, it } from 'vitest';
import { parseClaimReply, parseReadReply } from './stream-replies.ts';

describe('respuestas de Redis del consumidor', () => {
  it('XREADGROUP sin nada que leer: ninguna entrada', () => {
    expect(parseReadReply(null)).toEqual([]);
  });

  it('XREADGROUP en crudo: cada entrada con sus campos como objeto', () => {
    const reply = [
      [
        'click-events',
        [
          ['1-0', ['code', 'abc', 'device', 'mobile']],
          ['2-0', ['code', 'def']],
        ],
      ],
    ];

    expect(parseReadReply(reply)).toEqual([
      { id: '1-0', message: { code: 'abc', device: 'mobile' } },
      { id: '2-0', message: { code: 'def' } },
    ]);
  });

  it('XREADGROUP con una entrada pendiente borrada del stream: la devuelve con message null', () => {
    const reply = [['click-events', [['1-0', null]]]];

    expect(parseReadReply(reply)).toEqual([{ id: '1-0', message: null }]);
  });

  it('XAUTOCLAIM: el cursor y las entradas, sin las borradas del stream', () => {
    const reply = { nextId: '0-0', messages: [{ id: '1-0', message: { code: 'abc' } }, null] };

    expect(parseClaimReply(reply)).toEqual({
      nextId: '0-0',
      entries: [{ id: '1-0', message: { code: 'abc' } }],
    });
  });
});

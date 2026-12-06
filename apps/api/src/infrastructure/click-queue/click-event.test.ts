import { describe, expect, it } from 'vitest';
import type { Click } from '../../domain/click.ts';
import type { ShortCode } from '../../domain/short-code.ts';
import { parseClickEvent, toClickEventFields } from './click-event.ts';

const click: Click = {
  eventId: '0b4e7c1a-3f5d-4e2b-9a8c-1d2e3f4a5b6c',
  code: 'abc1234' as ShortCode,
  clickedAt: new Date('2026-12-06T10:15:30.123Z'),
  device: 'mobile',
  country: 'ES',
};

const fields = {
  eventId: '0b4e7c1a-3f5d-4e2b-9a8c-1d2e3f4a5b6c',
  code: 'abc1234',
  clickedAt: '2026-12-06T10:15:30.123Z',
  device: 'mobile',
  country: 'ES',
};

describe('toClickEventFields', () => {
  it('guarda los cinco campos acordados, con la hora en ISO 8601', () => {
    expect(toClickEventFields(click)).toEqual(fields);
  });

  it('un país desconocido se guarda vacío', () => {
    expect(toClickEventFields({ ...click, country: null }).country).toBe('');
  });
});

describe('parseClickEvent', () => {
  it('devuelve el clic con la hora como fecha', () => {
    expect(parseClickEvent(fields)).toEqual(click);
  });

  it('un país vacío es un país desconocido', () => {
    expect(parseClickEvent({ ...fields, country: '' })?.country).toBeNull();
  });

  it('normaliza el id del evento a minúsculas: el orden y la deduplicación del lote comparan texto', () => {
    expect(parseClickEvent({ ...fields, eventId: fields.eventId.toUpperCase() })?.eventId).toBe(
      fields.eventId,
    );
  });

  it('rechaza lo que la base de datos no aceptaría', () => {
    const invalid = [
      { ...fields, eventId: 'no-es-un-uuid' },
      { ...fields, code: 'con espacio' },
      { ...fields, code: '' },
      { ...fields, device: 'fridge' },
      { ...fields, country: 'es' },
      { ...fields, country: 'ESP' },
      { ...fields, clickedAt: 'ayer' },
      { eventId: fields.eventId, code: fields.code },
    ];
    for (const entry of invalid) expect(parseClickEvent(entry)).toBeNull();
  });
});

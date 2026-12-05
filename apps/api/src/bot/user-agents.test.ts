import { describe, expect, it } from 'vitest';
import { classifyDevice, DEVICE_TYPES } from '../domain/click.ts';
import { SAMPLE_USER_AGENTS } from './user-agents.ts';

describe('SAMPLE_USER_AGENTS', () => {
  it.each([...DEVICE_TYPES])('el User-Agent de %s se clasifica como tal', (device) => {
    expect(classifyDevice(SAMPLE_USER_AGENTS[device])).toBe(device);
  });
});

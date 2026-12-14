import { describe, expect, it } from 'vitest';
import { isLei } from './lei.ts';

describe('isLei', () => {
  it.each([
    ['506700GE1G29325QX363', true],
    ['5493001KJTIIGC8Y1R12', true],
    ['506700GE1G29325QX364', false],
    ['506700ge1g29325qx363', false],
    ['5555555000', false],
    ['1234567', false],
    ['506700GE1G29325QX36', false],
  ])('%s is %s', (id, expected) => {
    expect(isLei(id)).toBe(expected);
  });
});

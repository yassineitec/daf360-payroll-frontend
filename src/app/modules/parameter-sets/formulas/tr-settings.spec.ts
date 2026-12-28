import { describe, expect, it } from 'vitest';
import { EMPTY_TR, normalizeTr, sameTr } from './tr-settings';

describe('tr-settings', () => {
  it('normalizes blanks and strings', () => {
    expect(normalizeTr({ ...EMPTY_TR, fullMonthDays: '' as unknown as number, faceValuePerDay: '9' as unknown as number, grossUpMethod: '' }))
      .toEqual({ ...EMPTY_TR, faceValuePerDay: 9 });
  });
  it('compares normalized values', () => {
    expect(sameTr({ ...EMPTY_TR, cnssExemptPerDay: 8 }, { ...EMPTY_TR, cnssExemptPerDay: '8' as unknown as number })).toBe(true);
    expect(sameTr(EMPTY_TR, { ...EMPTY_TR, grossUpMethod: 'EXACT' })).toBe(false);
    expect(sameTr({ ...EMPTY_TR, settleCnssInDecember: false }, EMPTY_TR)).toBe(false);
  });
});

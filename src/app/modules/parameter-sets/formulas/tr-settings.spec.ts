import { describe, expect, it } from 'vitest';
import { EMPTY_TR, normalizeTr, retenueDefault, sameTr } from './tr-settings';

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
  it('retenue default follows the method', () => {
    expect(retenueDefault('NET_CONTRACTUEL')).toBe('TR_NET');
    expect(retenueDefault('EXACT')).toBe('TR_MONTANT');
    expect(retenueDefault('ONE_PASS')).toBe('TR_MONTANT');
    expect(retenueDefault('SAGE')).toBe('TR_MONTANT');
    expect(retenueDefault(null)).toBe('TR_NET');
    expect(retenueDefault('INCONNU')).toBe('TR_NET');
  });
});

import { describe, expect, it } from 'vitest';
import { autoCloseExample, reasonError, stateVariant, REASON_MIN } from './period-closure.util';

describe('period-closure util', () => {
  it('maps each state to a badge variant', () => {
    expect(stateVariant('CLOSED')).toBe('success');
    expect(stateVariant('OVERDUE')).toBe('danger');
    expect(stateVariant('OVERDUE_NOT_CALCULATED')).toBe('danger');
    expect(stateVariant('DUE_SOON')).toBe('warning');
    expect(stateVariant('OPEN')).toBe('neutral');
  });

  it('checks the reopening reason length after trimming', () => {
    expect(reasonError('   court   ')).toBe('TOO_SHORT');
    expect(reasonError('x'.repeat(REASON_MIN))).toBeNull();
    expect(reasonError('x'.repeat(501))).toBe('TOO_LONG');
  });

  it('computes the example dates of the admin card', () => {
    expect(autoCloseExample(25, 5, 2026, 11)).toEqual({ target: '2026-11-25', autoClose: '2026-11-30' });
    expect(autoCloseExample(31, null, 2026, 11)).toEqual({ target: '2026-11-30', autoClose: null });
    expect(autoCloseExample(null, null, 2026, 11)).toBeNull();
    expect(autoCloseExample(0, 5, 2026, 11)).toBeNull();
    expect(autoCloseExample(32, 5, 2026, 11)).toBeNull();
    expect(autoCloseExample(25, -1, 2026, 11)).toEqual({ target: '2026-11-25', autoClose: null });
    expect(autoCloseExample(25, 61, 2026, 11)).toEqual({ target: '2026-11-25', autoClose: null });
    expect(autoCloseExample(25, 60, 2026, 11)).toEqual({ target: '2026-11-25', autoClose: '2027-01-24' });
  });
});

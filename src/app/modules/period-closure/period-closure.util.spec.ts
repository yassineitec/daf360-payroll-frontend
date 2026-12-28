import { describe, expect, it } from 'vitest';
import { autoCloseExample, checklistIcon, checklistIssueCount, checklistSummary, inputDeadlineDate, reasonError, stateVariant, REASON_MIN } from './period-closure.util';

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
  it('computes the input deadline date, clamped to the month end', () => {
    expect(inputDeadlineDate(20, 2026, 11)).toBe('2026-11-20');
    expect(inputDeadlineDate(31, 2026, 11)).toBe('2026-11-30');
    expect(inputDeadlineDate(31, 2026, 2)).toBe('2026-02-28');
    expect(inputDeadlineDate(null, 2026, 11)).toBeNull();
    expect(inputDeadlineDate(0, 2026, 11)).toBeNull();
    expect(inputDeadlineDate(32, 2026, 11)).toBeNull();
  });

  it('counts only WARNING items in ISSUE and maps statuses to icons', () => {
    const it = (severity: 'WARNING' | 'INFO', status: 'OK' | 'ISSUE' | 'UNKNOWN') =>
      ({ code: 'X', severity, status, count: null, label: '', details: [] });
    expect(checklistIssueCount([it('WARNING', 'ISSUE'), it('INFO', 'ISSUE'), it('WARNING', 'OK'), it('WARNING', 'UNKNOWN'), it('WARNING', 'ISSUE')])).toBe(2);
    expect(checklistIssueCount(null)).toBe(0);
    expect(checklistIcon('OK')).toBe('check_circle');
    expect(checklistIcon('ISSUE')).toBe('warning');
    expect(checklistIcon('UNKNOWN')).toBe('help');
  });

  it('summarises the checklist: issues > unknown > ok', () => {
    const mk = (severity: 'WARNING' | 'INFO', status: 'OK' | 'ISSUE' | 'UNKNOWN') => ({ severity, status }) as never;
    expect(checklistSummary([mk('WARNING', 'ISSUE'), mk('INFO', 'UNKNOWN')])).toEqual({ kind: 'ISSUES', count: 1 });
    expect(checklistSummary([mk('WARNING', 'OK'), mk('WARNING', 'UNKNOWN')])).toEqual({ kind: 'UNKNOWN', count: 0 });
    expect(checklistSummary([mk('WARNING', 'OK'), mk('INFO', 'OK')])).toEqual({ kind: 'OK', count: 0 });
    expect(checklistSummary(null)).toEqual({ kind: 'OK', count: 0 });
  });
});

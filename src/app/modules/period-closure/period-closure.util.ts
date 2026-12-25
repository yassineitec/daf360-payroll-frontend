import type { PeriodClosureState } from '../../core/payroll-api.service';

/** Same bounds as PeriodClosureService (REASON_MIN / REASON_MAX). */
export const REASON_MIN = 10;
export const REASON_MAX = 500;

export type BadgeVariant = 'success' | 'danger' | 'warning' | 'neutral';

export function stateVariant(state: PeriodClosureState): BadgeVariant {
  switch (state) {
    case 'CLOSED': return 'success';
    case 'OVERDUE':
    case 'OVERDUE_NOT_CALCULATED': return 'danger';
    case 'DUE_SOON': return 'warning';
    default: return 'neutral';
  }
}

export function reasonError(reason: string): 'TOO_SHORT' | 'TOO_LONG' | null {
  const r = (reason ?? '').trim();
  if (r.length < REASON_MIN) return 'TOO_SHORT';
  if (r.length > REASON_MAX) return 'TOO_LONG';
  return null;
}

function iso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Target (clamped to the month's last day) and auto-close date — same rule as ClosureCalendar. */
export function autoCloseExample(closingDay: number | null, delay: number | null, year: number, month: number):
    { target: string; autoClose: string | null } | null {
  if (closingDay == null || !Number.isInteger(closingDay) || closingDay < 1 || closingDay > 31) return null;
  const d = delay != null && Number.isInteger(delay) && delay >= 0 && delay <= 60 ? delay : null;
  const last = new Date(year, month, 0).getDate();
  const target = new Date(year, month - 1, Math.min(closingDay, last));
  const auto = d == null ? null : new Date(target.getFullYear(), target.getMonth(), target.getDate() + d);
  return { target: iso(target), autoClose: auto ? iso(auto) : null };
}

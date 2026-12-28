import type { PeriodClosureMonthDto } from '../../core/payroll-api.service';

/** « Ce mois est clôturé (le 05/11/2026 par X). Rouvrez-le … » — bandeau des pop-up de calcul. */
export function closedText(m: PeriodClosureMonthDto,
                           t: (k: { key: string; params?: Record<string, unknown> }) => string,
                           lang: string | null | undefined): string {
  const date = m.closedAt ? new Date(m.closedAt).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR') : '';
  const by = m.closedAuto
    ? t({ key: 'PAYROLL.ENGINE_RESULTS.MONTH_CLOSED_AUTO' })
    : m.closedByName ? t({ key: 'PAYROLL.ENGINE_RESULTS.MONTH_CLOSED_BY', params: { name: m.closedByName } }) : '';
  return t({ key: 'PAYROLL.ENGINE_RESULTS.MONTH_CLOSED', params: { date, by } });
}

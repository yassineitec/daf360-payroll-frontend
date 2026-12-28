import { PayrollTrSettingsValues } from '../../../core/payroll-api.service';

export const EMPTY_TR: PayrollTrSettingsValues = {
  grossUpMethod: null, fullMonthDays: null, faceValuePerDay: null,
  cnssExemptPerDay: null, cnssExcessMode: null, settleCnssInDecember: null,
};

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));

/** Champs vides → null, nombres saisis en texte → nombres (null = défaut du moteur). */
export function normalizeTr(v: PayrollTrSettingsValues): PayrollTrSettingsValues {
  return {
    grossUpMethod: str(v.grossUpMethod), fullMonthDays: num(v.fullMonthDays), faceValuePerDay: num(v.faceValuePerDay),
    cnssExemptPerDay: num(v.cnssExemptPerDay), cnssExcessMode: str(v.cnssExcessMode),
    settleCnssInDecember: v.settleCnssInDecember === null || v.settleCnssInDecember === undefined ? null : !!v.settleCnssInDecember,
  };
}

export function sameTr(a: PayrollTrSettingsValues, b: PayrollTrSettingsValues): boolean {
  return JSON.stringify(normalizeTr(a)) === JSON.stringify(normalizeTr(b));
}

/** Miroir de TrFormulas.defaultOf côté service : défaut de TR_RETENUE selon la méthode en vigueur. */
export function retenueDefault(method: string | null): string {
  return method && ['EXACT', 'ONE_PASS', 'SAGE'].includes(method.trim().toUpperCase()) ? 'TR_MONTANT' : 'TR_NET';
}

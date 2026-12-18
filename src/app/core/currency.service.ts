import { Injectable, computed, inject, signal } from '@angular/core';
import { catchError, of } from 'rxjs';
import { FxRateDto, PayrollApiService } from './payroll-api.service';

/**
 * Devise d'affichage de la paie et taux de conversion — comme les pages finance
 * (`MonthlyCurrencyRateService` de daf360-facturation-frontend) depuis le 2026-12-08 : taux
 * mensuels d'Administration → Taux de change, servis par la paie (`GET /ref/fx-rates?month=`,
 * copie de la finance). Chaque montant se convertit au taux de SON mois ; un taux provisoire
 * (ni gelé ni confirmé, ou emprunté à un autre mois) est signalé « ≈ ». Plus d'API publique ni
 * de taux codés en dur : sans taux, le montant reste dans sa devise.
 */
const DISPLAY_KEY = 'payroll_display_currency';

export const SUPPORTED_CURRENCIES = ['TND', 'EUR', 'USD', 'EGP', 'SAR', 'AED'] as const;

/** 1–3 characters drawn in the radial menu circle (`glyph`). */
export const CURRENCY_GLYPHS: Record<string, string> = { TND: 'DT', EUR: '€', USD: '$', EGP: 'E£', SAR: 'SR', AED: 'DH' };

/** « 2026-03 » pour (2026, 3). */
export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Mois d'une date ISO (« 2026-03-14… » → « 2026-03 »), nul si illisible. */
export function monthOfDate(date: string | null | undefined): string | null {
  return date && /^\d{4}-\d{2}/.test(date) ? date.slice(0, 7) : null;
}

/** Mois en cours à Tunis (fuseau de l'entreprise, comme côté serveur). */
export function currentMonthKey(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis', year: 'numeric', month: '2-digit' })
      .formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch { /* fuseau inconnu du navigateur */ }
  const d = new Date();
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}

/** Taux d'un mois : 1 code = `toEur[code]` EUR ; `approximate` = codes au taux provisoire. */
export interface MonthRates {
  toEur: Record<string, number>;
  approximate: ReadonlySet<string>;
}

@Injectable({ providedIn: 'root' })
export class CurrencyService {
  private readonly api = inject(PayrollApiService);

  /** Currency chosen in the radial menu; `null` = show each amount in its own currency. */
  readonly display = signal<string | null>(this.read(DISPLAY_KEY));

  /** Taux chargés, par mois (« 2026-03 »). */
  private readonly months = signal<Record<string, MonthRates>>({});
  private readonly requested = new Set<string>();

  /** Taux du mois en cours. */
  readonly current = computed<MonthRates | null>(() => this.months()[currentMonthKey()] ?? null);

  /** 1 EUR = X currency, mois en cours (ancien format, gardé pour les écrans qui le lisent). */
  readonly rates = computed<Record<string, number>>(() => {
    const out: Record<string, number> = { EUR: 1 };
    const toEur = this.current()?.toEur ?? {};
    for (const [code, v] of Object.entries(toEur)) if (v > 0) out[code] = 1 / v;
    return out;
  });

  constructor() {
    this.ensureMonth(currentMonthKey());
  }

  setDisplay(code: string | null): void {
    this.display.set(code);
    if (code) this.write(DISPLAY_KEY, code);
    else try { localStorage.removeItem(DISPLAY_KEY); } catch { /* storage unavailable */ }
  }

  /** Charge les taux d'un mois (une fois). */
  ensureMonth(month: string): void {
    if (!month || this.requested.has(month)) return;
    this.requested.add(month);
    this.api.getFxRates(month).pipe(catchError(() => of([] as FxRateDto[]))).subscribe(list => {
      const toEur: Record<string, number> = { EUR: 1 };
      const approximate = new Set<string>();
      for (const r of list) {
        if (!(r.rateToEur > 0)) continue;
        toEur[r.currencyCode] = r.rateToEur;
        if (r.approximate) approximate.add(r.currencyCode);
      }
      this.months.update(m => ({ ...m, [month]: { toEur, approximate } }));
    });
  }

  /**
   * Taux du mois demandé (nul = mois en cours). Mois pas encore chargé : on le demande et, en
   * attendant, on prend le mois en cours en marquant tout provisoire.
   */
  ratesFor(month?: string | null): MonthRates | null {
    const key = month || currentMonthKey();
    const loaded = this.months()[key];
    if (loaded) return loaded;
    this.ensureMonth(key);
    const cur = this.current();
    return cur ? { toEur: cur.toEur, approximate: new Set(Object.keys(cur.toEur).filter(c => c !== 'EUR')) } : null;
  }

  /** Vrai si `from` → `to` a un taux pour ce mois. */
  canConvert(from: string | null | undefined, to: string | null | undefined, month?: string | null): boolean {
    if (!from || !to) return false;
    if (from.toUpperCase() === to.toUpperCase()) return true;
    const r = this.ratesFor(month)?.toEur ?? {};
    return r[from.toUpperCase()] != null && r[to.toUpperCase()] != null;
  }

  /** `amount` de `from` vers `to` au taux de `month` (nul = mois en cours) ; inchangé sans taux. */
  convert(amount: number, from: string, to: string, month?: string | null): number {
    if (!from || !to || from.toUpperCase() === to.toUpperCase()) return amount;
    const r = this.ratesFor(month)?.toEur ?? {};
    const f = r[from.toUpperCase()], t = r[to.toUpperCase()];
    return f != null && t != null ? amount * f / t : amount;
  }

  /** Vrai si la conversion `from` → `to` de ce mois repose sur un taux provisoire (≈). */
  isApproximate(from: string | null | undefined, to: string | null | undefined, month?: string | null): boolean {
    if (!from || !to || from.toUpperCase() === to.toUpperCase()) return false;
    const rates = this.ratesFor(month);
    if (!rates) return true;
    return rates.approximate.has(from.toUpperCase()) || rates.approximate.has(to.toUpperCase());
  }

  /** Vrai quand un montant en `code` ne peut pas être affiché exact au mois en cours : pas de taux
   *  mensuel, ou taux provisoire — l'appelant affiche alors « ≈ ». */
  needsFallbackRate(code: string, month?: string | null): boolean {
    const rates = this.ratesFor(month);
    const c = code.toUpperCase();
    if (c === 'EUR') return false;
    return !rates || rates.toEur[c] == null || rates.approximate.has(c);
  }

  private read(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  private write(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
  }
}

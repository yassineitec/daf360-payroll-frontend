import { Injectable, computed, inject } from '@angular/core';
import { CurrencyService } from './currency.service';

/**
 * Conversion d'affichage de la paie, aux taux mensuels de la finance (2026-12-08) — les mêmes
 * que le simulateur et que les pages finance (`CurrencyService`, `GET /ref/fx-rates?month=`).
 *
 * The target is the shell's global pick (`CurrencyService.display()`); `null` = each amount in
 * its own currency. When a rate is missing on either side the amount stays in its own
 * currency — never a guessed rate. `month` (« 2026-03 ») = mois du montant ; absent = mois en
 * cours (simulations, cohortes, encours).
 *
 * Idempotent by design: an amount already in the display currency is returned untouched, so a
 * caller may convert first and format later without converting twice.
 */
@Injectable({ providedIn: 'root' })
export class PayrollFxDisplayService {
  private readonly currency = inject(CurrencyService);

  /** Currency picked in the shell (`null` = native currencies). */
  readonly display = computed(() => this.currency.display());

  /** 1 code = X EUR, mois en cours. */
  readonly rateMap = computed<Record<string, number>>(() => ({ EUR: 1, ...(this.currency.current()?.toEur ?? {}) }));

  /** Mirrors the backend's FxEntryConversionService.NATIVE_CURRENCY_BY_PAYS_ID (same map as
   *  the simulator and employee-config): countries whose `pays_ref.devise` is an accounting
   *  label for a different real currency. */
  private static readonly NATIVE_CURRENCY_BY_PAYS_ID: Record<number, string> = {
    179: 'TND', // Tunisie
    53: 'EGP',  // Egypte
  };

  /** The REAL currency of a country's payroll amounts — what to convert FROM. */
  realCurrency(paysId: number | null | undefined, devise: string | null | undefined): string | null {
    return (paysId != null ? PayrollFxDisplayService.NATIVE_CURRENCY_BY_PAYS_ID[paysId] : undefined) ?? devise ?? null;
  }

  /** Currency an amount in `from` is actually shown in. */
  target(from: string | null | undefined, month?: string | null): string | null {
    const display = this.display();
    if (!from || !display || display === from) return from ?? null;
    return this.currency.canConvert(from, display, month) ? display : from;
  }

  /** `value` (in `from`) expressed in `target(from)`, au taux de `month`. */
  convert(value: number, from: string | null | undefined, month?: string | null): number {
    const to = this.target(from, month);
    if (!from || !to || to === from) return value;
    return this.currency.convert(value, from, to, month);
  }

  /** Same as `convert`, null-safe. */
  convertOrNull(value: number | null | undefined, from: string | null | undefined, month?: string | null): number | null {
    return value == null ? null : this.convert(value, from, month);
  }

  /** Vrai si l'affichage de `from` passe par un taux provisoire (≈). */
  isApproximate(from: string | null | undefined, month?: string | null): boolean {
    const to = this.target(from, month);
    return !!from && !!to && to !== from && this.currency.isApproximate(from, to, month);
  }

  /** « ≈ » à placer devant un montant converti au taux provisoire, sinon rien. */
  approxPrefix(from: string | null | undefined, month?: string | null): string {
    return this.isApproximate(from, month) ? '≈ ' : '';
  }
}

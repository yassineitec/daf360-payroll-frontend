import { Injectable, computed, inject, signal } from '@angular/core';
import { catchError, of } from 'rxjs';
import { CurrencyService } from './currency.service';
import { FxRateDto, PayrollApiService } from './payroll-api.service';

/**
 * Display-currency conversion with the SAME rates as `/payroll/simulator`: payroll's cache of
 * finance's `RATE_EUR_*` (`GET /ref/fx-rates`, 1 currency = `rateToEur` EUR), not
 * `CurrencyService`'s live market rate — see `simulator.component.ts` `fxRateMap` for why.
 *
 * The target is the shell's global pick (`CurrencyService.display()`); `null` = each amount in
 * its own currency. When a rate is missing on either side the amount stays in its own
 * currency (same rule as the simulator) — never a guessed rate.
 *
 * Idempotent by design: an amount already in the display currency is returned untouched, so a
 * caller may convert first and format later without converting twice.
 */
@Injectable({ providedIn: 'root' })
export class PayrollFxDisplayService {
  private readonly api = inject(PayrollApiService);
  private readonly currency = inject(CurrencyService);

  private readonly fxRates = signal<FxRateDto[]>([]);

  /** Currency picked in the shell (`null` = native currencies). */
  readonly display = computed(() => this.currency.display());

  /** 1 code = X EUR. EUR is never a row of `fx-rates`, hence the hardcoded 1. */
  readonly rateMap = computed<Record<string, number>>(() => {
    const map: Record<string, number> = { EUR: 1 };
    for (const r of this.fxRates()) map[r.currencyCode] = r.rateToEur;
    return map;
  });

  constructor() {
    this.api.getFxRates().pipe(catchError(() => of([] as FxRateDto[])))
      .subscribe(rates => this.fxRates.set(rates));
  }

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
  target(from: string | null | undefined): string | null {
    const display = this.display();
    if (!from || !display || display === from) return from ?? null;
    const rates = this.rateMap();
    return rates[from] != null && rates[display] != null ? display : from;
  }

  /** `value` (in `from`) expressed in `target(from)`. */
  convert(value: number, from: string | null | undefined): number {
    const to = this.target(from);
    if (!from || !to || to === from) return value;
    const rates = this.rateMap();
    return value * rates[from] / rates[to];
  }

  /** Same as `convert`, null-safe. */
  convertOrNull(value: number | null | undefined, from: string | null | undefined): number | null {
    return value == null ? null : this.convert(value, from);
  }
}

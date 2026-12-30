import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CheckboxComponent, FormFieldComponent, SelectComponent, SelectOption } from '@khalilrebhiitec/daf360';
import { PayrollTrSettingsResponse, PayrollTrSettingsValues } from '../../../core/payroll-api.service';

@Component({
  selector: 'app-tr-settings-card',
  standalone: true,
  imports: [TranslatePipe, SelectComponent, FormFieldComponent, CheckboxComponent],
  templateUrl: './tr-settings-card.component.html',
  styleUrl: './tr-settings-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrSettingsCardComponent {
  private readonly i18n = inject(TranslateService);

  readonly settings = input.required<PayrollTrSettingsResponse>();
  /** Valeurs en cours (null = champ au défaut). */
  readonly value = input.required<PayrollTrSettingsValues>();
  readonly valueChange = output<PayrollTrSettingsValues>();

  /** Options des listes : « Par défaut (…) » en tête, valeur '' = null (défaut du moteur). */
  readonly methodOptions = computed(() => this.options(this.settings().methods, 'TR_METHOD_', this.settings().defaults.grossUpMethod));
  readonly cnssOptions = computed(() => this.options(this.settings().cnssModes, 'TR_CNSS_', this.settings().defaults.cnssExcessMode));

  private options(values: string[], prefix: string, def: string | null): SelectOption[] {
    const t = (k: string) => this.i18n.instant('PAYROLL.FORMULAS.' + k);
    return [
      { value: '', label: this.i18n.instant('PAYROLL.FORMULAS.TR_DEFAULT_IS', { value: def ? t(prefix + def) : '—' }) },
      ...values.map(v => ({ value: v, label: t(prefix + v) })),
    ];
  }

  /** Champ numérique vidé = retour au défaut (null). */
  num(v: string | number | null): number | null {
    return v === null || v === '' ? null : +v;
  }

  patch(p: Partial<PayrollTrSettingsValues>): void {
    const next = { ...this.value(), ...p };
    // « Régulariser en décembre » n'a de sens que pour le mode « fin d'année ».
    if ('cnssExcessMode' in p && (next.cnssExcessMode ?? this.settings().defaults.cnssExcessMode) !== 'ACCRUED_YEAR_END') {
      next.settleCnssInDecember = null;
    }
    this.valueChange.emit(next);
  }

  /** Le réglage « régulariser en décembre » n'a de sens que pour le mode « fin d'année ». */
  accruedMode(): boolean {
    return (this.value().cnssExcessMode ?? this.settings().defaults.cnssExcessMode) === 'ACCRUED_YEAR_END';
  }
}

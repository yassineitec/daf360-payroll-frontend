import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { PayrollTrSettingsResponse, PayrollTrSettingsValues } from '../../../core/payroll-api.service';

@Component({
  selector: 'app-tr-settings-card',
  standalone: true,
  imports: [FormsModule, TranslatePipe],
  templateUrl: './tr-settings-card.component.html',
  styleUrl: './tr-settings-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrSettingsCardComponent {
  readonly settings = input.required<PayrollTrSettingsResponse>();
  /** Valeurs en cours (null = champ au défaut). */
  readonly value = input.required<PayrollTrSettingsValues>();
  readonly valueChange = output<PayrollTrSettingsValues>();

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

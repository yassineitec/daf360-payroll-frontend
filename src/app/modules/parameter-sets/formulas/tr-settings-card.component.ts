import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { PayrollTrSettingsResponse, PayrollTrSettingsValues } from '../../../core/payroll-api.service';

@Component({
  selector: 'app-tr-settings-card',
  standalone: true,
  imports: [FormsModule, TranslatePipe],
  templateUrl: './tr-settings-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrSettingsCardComponent {
  readonly settings = input.required<PayrollTrSettingsResponse>();
  /** Valeurs en cours (null = champ au défaut). */
  readonly value = input.required<PayrollTrSettingsValues>();
  readonly valueChange = output<PayrollTrSettingsValues>();

  patch(p: Partial<PayrollTrSettingsValues>): void { this.valueChange.emit({ ...this.value(), ...p }); }

  /** Le réglage « régulariser en décembre » n'a de sens que pour le mode « fin d'année ». */
  accruedMode(): boolean {
    return (this.value().cnssExcessMode ?? this.settings().defaults.cnssExcessMode) === 'ACCRUED_YEAR_END';
  }
}

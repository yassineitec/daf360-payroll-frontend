import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { PermissionService } from '@khalilrebhiitec/daf360';
import { EngineResultsListComponent } from '../engine-results/engine-results-list.component';
import { EmployeeConfigListComponent } from '../employee-config/employee-config-list.component';
import { REMUNERATION_CHARGE_PERMISSIONS } from './remuneration-section';

/**
 * `/payroll/remunerations` — UNE liste des collaborateurs pour les deux parties. Les deux
 * anciennes listes montraient les mêmes collaborateurs (annuaire RH, mêmes cartes) : on garde
 * celle de la Charge salariale (KPI de paie, « Calculer la paie du pays », export Excel).
 * Sans le droit de voir les calculs, c'est la liste du paramétrage qui s'affiche. Un clic
 * ouvre `/payroll/remunerations/:userId`.
 */
@Component({
  selector: 'app-remuneration-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EngineResultsListComponent, EmployeeConfigListComponent],
  template: `
    @if (withCharge()) {
      <app-engine-results-list />
    } @else {
      <app-employee-config-list />
    }
  `,
})
export class RemunerationListComponent {
  private readonly perms = inject(PermissionService);
  readonly withCharge = computed(() => this.perms.hasAny(REMUNERATION_CHARGE_PERMISSIONS));
}

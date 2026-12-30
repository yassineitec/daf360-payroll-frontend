import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import type { SimulationResultDto } from '../../core/payroll-api.service';
import type { CohortHistoryEntry } from '../../modules/cohort/cohort-history.service';
import { NewSimulationChooserService, type NewSimulationKind } from './new-simulation-chooser.service';
import { IndividualCalculatorDialogComponent } from './individual-calculator-dialog.component';
import { CohortCalculatorDialogComponent } from './cohort-calculator-dialog.component';

/**
 * Les calculatrices « Nouvelle simulation » d'une page de l'historique. Une simulation
 * enregistrée ramène sur l'onglet de son type : `saved` prévient la page quand elle EST cet
 * onglet (pour recharger sa liste), sinon on y navigue.
 */
@Component({
  selector: 'app-new-simulation-host',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IndividualCalculatorDialogComponent, CohortCalculatorDialogComponent],
  template: `
    @switch (chooser.dialog()) {
      @case ('individual') {
        <app-individual-calculator-dialog (closed)="chooser.close()" (saved)="onIndividual($event)" />
      }
      @case ('cohort') {
        <app-cohort-calculator-dialog (closed)="chooser.close()" (saved)="onCohort($event)" />
      }
    }
  `,
})
export class NewSimulationHostComponent {
  readonly chooser = inject(NewSimulationChooserService);

  /** Onglet de la page qui accueille la pop-up. */
  readonly saved = output<NewSimulationKind>();

  onIndividual(_r: SimulationResultDto): void { this.after('individual'); }
  onCohort(_e: CohortHistoryEntry): void { this.after('cohort'); }

  /** L'historique est une seule page (2026-12-28) : il recharge sa liste. */
  private after(kind: NewSimulationKind): void {
    this.chooser.close();
    this.saved.emit(kind);
  }
}

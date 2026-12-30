import { ChangeDetectionStrategy, Component, computed, inject, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { PermissionService } from '@khalilrebhiitec/daf360';
import { EmployeeConfigComponent } from '../employee-config/employee-config.component';
import { EngineResultsComponent } from '../engine-results/engine-results.component';
import { REMUNERATION_CONFIG_PERMISSIONS } from './remuneration-section';

/**
 * `/payroll/remunerations/:userId` — fiche « Rémunérations » d'un collaborateur, en UNE page
 * (2026-12-28) : la fiche de paramétrage, dont l'onglet « Paie calculée » (`?tab=paie`)
 * affiche l'ex-fiche « Charge salariale ».
 *
 * Sans droit de paramétrage, la fiche Charge salariale s'affiche seule, en page complète.
 */
@Component({
  selector: 'app-remuneration-employee',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmployeeConfigComponent, EngineResultsComponent],
  template: `
    @if (withConfig()) {
      <app-employee-config />
    } @else {
      <app-engine-results />
    }
  `,
})
export class RemunerationEmployeeComponent {
  private readonly route  = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly perms  = inject(PermissionService);

  private readonly config = viewChild(EmployeeConfigComponent);
  readonly withConfig = computed(() => this.perms.hasAny(REMUNERATION_CONFIG_PERMISSIONS));

  constructor() {
    // Lien de la première version (`?section=charge`) → l'onglet « Paie calculée ».
    if (this.route.snapshot.queryParamMap.get('section') === 'charge') {
      this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParamsHandling: 'merge',
        queryParams: { section: null, tab: 'paie' } });
    }
  }

  /** Garde de sortie : modifications non enregistrées du paramétrage. */
  canLeave(): boolean | Promise<boolean> {
    return this.config()?.canLeave() ?? true;
  }
}

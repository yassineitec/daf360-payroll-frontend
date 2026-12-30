import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { TabsComponent, type TabItem } from '@khalilrebhiitec/daf360';
import { UserStore } from '../../core/user.store';
import { SIMULATION_HISTORY_TABS, canOpen, type SimulationHistoryTab } from './simulation-history';

/**
 * Onglets Individuelle | Cohorte | Offres en haut des trois pages de l'historique des
 * simulations. Chaque onglet est une page à part : changer d'onglet = naviguer.
 */
@Component({
  selector: 'app-simulation-history-tabs',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TabsComponent, TranslatePipe],
  template: `
    @if (tabs().length > 1) {
      <daf-tabs
        variant="pill"
        [tabs]="tabs()"
        [active]="active()"
        (activeChange)="go($event)"
        [scrollControls]="false"
        [tabsLabel]="'PAYROLL.SIM_HISTORY.TABS_ARIA' | translate"
        idPrefix="sim-history" />
    }
  `,
})
export class SimulationHistoryTabsComponent {
  readonly active = input.required<SimulationHistoryTab>();

  private readonly router    = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);

  readonly tabs = computed((): TabItem[] => {
    this.translate.currentLang();
    return SIMULATION_HISTORY_TABS
      .filter(t => canOpen(this.userStore, t.permissions))
      .map(t => ({ id: t.id, label: this.translate.instant(t.labelKey), icon: t.icon }));
  });

  go(id: string): void {
    const tab = SIMULATION_HISTORY_TABS.find(t => t.id === id);
    if (tab && id !== this.active()) this.router.navigateByUrl(tab.url);
  }
}

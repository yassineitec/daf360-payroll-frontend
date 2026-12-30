import { Injectable, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { ModalService } from '@khalilrebhiitec/daf360';
import { UserStore } from '../../core/user.store';
import { NEW_SIMULATION_CHOICES, canOpen } from './simulation-history';

export type NewSimulationKind = 'individual' | 'cohort';

/**
 * « Nouvelle simulation » de l'historique : une pop-up demande le type — Individuelle ou
 * Cohorte — puis ouvre sa calculatrice, en pop-up elle aussi, par-dessus la page
 * (`<app-new-simulation-host>`, qui lit `dialog`). Avec un seul type permis, la calculatrice
 * s'ouvre directement.
 *
 * PAS `providedIn: 'root'` : à la racine, `TranslateService` serait celui du shell, qui n'a
 * pas les clés `PAYROLL.*` (la pop-up affichait les clés). Fourni par chaque page
 * (`providers: [NewSimulationChooserService]`), il reçoit le service isolé de la paie.
 */
@Injectable()
export class NewSimulationChooserService {
  private readonly modal     = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);

  /** Calculatrice ouverte, ou null. */
  readonly dialog = signal<NewSimulationKind | null>(null);

  /** Au moins un type de simulation peut être lancé. */
  canCreate(): boolean {
    return NEW_SIMULATION_CHOICES.some(c => canOpen(this.userStore, c.permissions));
  }

  open(): void {
    const t = (k: string) => this.translate.instant(k);
    const choices = NEW_SIMULATION_CHOICES.filter(c => canOpen(this.userStore, c.permissions));
    if (!choices.length) return;
    if (choices.length === 1) { this.dialog.set(choices[0].id); return; }
    this.modal.open({
      title: t('PAYROLL.SIM_HISTORY.NEW.TITLE'),
      icon: 'add_circle',
      size: 'sm',
      body: t('PAYROLL.SIM_HISTORY.NEW.TEXT'),
      buttons: choices.map(c => ({
        label: t(c.labelKey),
        icon: c.icon,
        variant: c.id === 'individual' ? 'primary' as const : 'secondary' as const,
        action: (m: { close(): void }) => { m.close(); this.dialog.set(c.id); },
      })),
    });
  }

  close(): void { this.dialog.set(null); }
}

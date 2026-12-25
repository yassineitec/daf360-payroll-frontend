import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { SelectComponent, type SelectOption } from '@khalilrebhiitec/daf360';

/**
 * Choix du pays d'une section de réglages de l'administration paie (paramètres moteur,
 * rubriques, avantages, journal, absences) quand la barre en affiche plusieurs — « Tous les
 * pays » ou plusieurs drapeaux : ces réglages vivent pays par pays, on en montre un à la fois,
 * comme les Régimes de /rh/admin. Caché quand un seul pays est affiché.
 *
 * `options` : les pays de paie affichés ; `paysIds` : ceux de la barre (`listPaysIds`).
 */
@Component({
  selector: 'app-admin-pays-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, SelectComponent],
  template: `
    @if (shown().length > 1) {
      <daf-select class="admin-pays-picker"
        [options]="shown()"
        [selected]="selected() ? ['' + selected()] : []"
        [config]="{ placeholder: ('PAYROLL.ADMIN_HOME.PAYS' | translate), searchable: true }"
        [attr.aria-label]="'PAYROLL.ADMIN_HOME.PAYS' | translate"
        (selectedChange)="$event[0] && picked.emit($event[0])" />
    }
  `,
  styles: [`:host { display: contents; } .admin-pays-picker { min-width: 220px; }`],
})
export class AdminPaysPickerComponent {
  readonly options  = input<SelectOption[]>([]);
  readonly paysIds  = input<number[]>([]);
  readonly selected = input<number | null>(null);
  readonly picked   = output<string>();

  /** Pays de paie qui sont aussi dans la barre (tous si la barre n'en donne pas). */
  readonly shown = computed(() => {
    const ids = this.paysIds();
    return ids.length ? this.options().filter(o => ids.includes(Number(o.value))) : [];
  });
}

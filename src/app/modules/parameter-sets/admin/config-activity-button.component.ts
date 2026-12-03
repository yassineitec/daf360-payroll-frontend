import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { EMPTY, Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, DrawerComponent, type DrawerConfig, type BadgeVariant } from '@khalilrebhiitec/daf360';

import { environment } from '../../../../environments/environment';
import { BodyPortalDirective } from '../../../shared/body-portal.directive';
import { HistoryEntry, HistoryTableComponent } from '../../../shared/history/history-table.component';

export type ConfigActivitySection = 'countries' | 'engine-params' | 'rubriques' | 'benefits';

const BADGES: Record<string, BadgeVariant> = {
  PAYS: 'primary', PARAMETRES: 'info', RUBRIQUES: 'secondary', AVANTAGES: 'teal', CYCLE: 'warning',
};

/**
 * Bouton « Activité » d'une section d'administration paie et son panneau latéral : chaque
 * création / modification de la section (avant → après), qui, quand — lu sur
 * `GET /api/payroll/admin/config-activity?section=…&paysId=…` (payroll_config_history).
 */
@Component({
  selector: 'app-config-activity-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DrawerComponent, BodyPortalDirective, HistoryTableComponent, TranslatePipe],
  template: `
    <daf-button [label]="'PAYROLL.ADMIN_HOME.ACTIVITY.BUTTON' | translate" variant="secondary"
      [options]="{ iconStart: 'history' }" (onClick)="open()" />
    <daf-drawer appBodyPortal [(open)]="isOpen" [config]="config()">
      @if (isOpen()) {
        <app-history-table mode="feed" [showExport]="false"
          [i18n]="'PAYROLL.CONFIG_HISTORY'"
          [entries]="entries()" [loading]="loading()" [error]="error()"
          [categoryBadges]="badges"
          [exporter]="noExport" exportFileName="" />
      }
    </daf-drawer>
  `,
})
export class ConfigActivityButtonComponent {
  readonly section = input.required<ConfigActivitySection>();
  /** Pays de la section ; null = tous (Admin › Pays). */
  readonly paysId  = input<number | null>(null);

  private readonly http      = inject(HttpClient);
  private readonly translate = inject(TranslateService);

  readonly isOpen  = signal(false);
  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);
  readonly badges  = BADGES;
  readonly noExport = (): Observable<Blob> => EMPTY;

  readonly config = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('PAYROLL.ADMIN_HOME.ACTIVITY.TITLE.' + this.section()),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('PAYROLL.ADMIN_HOME.ACTIVITY.BUTTON'),
      showToggle: false,
    };
  });

  open(): void {
    this.isOpen.set(true);
    this.loading.set(true);
    this.error.set(false);
    const params: Record<string, string> = { section: this.section() };
    if (this.paysId() != null) params['paysId'] = String(this.paysId());
    this.http.get<HistoryEntry[]>(`${environment.payrollApiUrl}/api/payroll/admin/config-activity`, { params }).subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}

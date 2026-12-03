import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { Observable } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import { PayrollApiService } from '../../core/payroll-api.service';
import { HistoryEntry, HistoryExportRow, HistoryTableComponent } from './history-table.component';

/** What the history is about: one parameter set, or the advance rules of one country. */
export type ConfigHistorySource =
  | { kind: 'parameter-set'; id: number; fileStem: string }
  | { kind: 'advance-policy'; paysId: number; fileStem: string };

const CATEGORY_BADGE: Record<string, BadgeVariant> = {
  CYCLE:      'primary',
  PARAMETRES: 'info',
  CHARGES:    'warning',
  AVANTAGES:  'teal',
  RUBRIQUES:  'secondary',
  REGLES:     'info',
};

const CATEGORY_ORDER = ['CYCLE', 'PARAMETRES', 'CHARGES', 'AVANTAGES', 'RUBRIQUES', 'REGLES'];

/**
 * History of one payroll configuration object (payroll_config_history): creation, every change
 * before → after, submission, validations, activation, archive. Self-loading from `source`;
 * `version` (the object's last update) reloads it after a save made next to it.
 */
@Component({
  selector: 'app-config-history',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HistoryTableComponent],
  host: { class: 'block' },
  template: `
    <app-history-table [mode]="mode()" [showExport]="mode() !== 'feed'"
      [i18n]="'PAYROLL.CONFIG_HISTORY'"
      [entries]="entries()" [loading]="loading()" [error]="error()"
      [categoryBadges]="categoryBadges" [categoryOrder]="categoryOrder"
      [exporter]="exporter" [exportFileName]="fileName()" />
  `,
})
export class ConfigHistoryComponent {
  readonly source  = input.required<ConfigHistorySource>();
  readonly version = input<unknown>(null);
  /** `feed` : fil d'activité (panneau ou fenêtre « Activité »). */
  readonly mode    = input<'table' | 'feed'>('table');

  private readonly api       = inject(PayrollApiService);
  private readonly translate = inject(TranslateService);

  readonly entries = signal<HistoryEntry[]>([]);
  readonly loading = signal(false);
  readonly error   = signal(false);

  readonly categoryBadges = CATEGORY_BADGE;
  readonly categoryOrder  = CATEGORY_ORDER;

  readonly fileName = computed(() => `Historique_${this.source().fileStem}.xlsx`);

  readonly exporter = (rows: HistoryExportRow[]): Observable<Blob> => {
    const s = this.source();
    const lang = this.translate.currentLang() ?? 'fr';
    return s.kind === 'parameter-set'
      ? this.api.exportParameterSetHistory(s.id, rows, lang)
      : this.api.exportAdvancePolicyHistory(s.paysId, rows, lang);
  };

  constructor() {
    effect(() => {
      const s = this.source();
      this.version();
      untracked(() => this.load(s));
    });
  }

  private load(s: ConfigHistorySource): void {
    this.loading.set(true);
    this.error.set(false);
    const call = s.kind === 'parameter-set' ? this.api.parameterSetHistory(s.id) : this.api.advancePolicyHistory(s.paysId);
    call.subscribe({
      next:  list => { this.entries.set(list); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set(true); },
    });
  }
}

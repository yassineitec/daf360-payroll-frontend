import { ChangeDetectionStrategy, Component, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { catchError, of } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DataTableComponent, ModalService, PageComponent, PageHeaderComponent, SelectComponent,
  type BadgeCell, type ModalRef, type SelectOption, type TableColumn, type TableConfig, type TableRow,
} from '@khalilrebhiitec/daf360';
import {
  PayrollApiService, type PaysDto, type PeriodClosureEventDto, type PeriodClosureMonthDto,
} from '../../core/payroll-api.service';
import { flagEntity, injectHeaderPays } from '../../core/header-pays';
import { PeriodClosureLookupService } from '../../core/period-closure-lookup.service';
import { PAYROLL_CLOSE_PERIOD_PERMISSIONS, PAYROLL_REOPEN_PERIOD_PERMISSIONS } from '../../core/payroll-nav';
import { PaysNamesService } from '../../core/pays-names.service';
import { UserStore } from '../../core/user.store';
import { reasonError, stateVariant } from './period-closure.util';

/**
 * Paie › Clôture de paie (V46). Le pays est celui des drapeaux de la barre du haut
 * (même règle que /payroll/budget : un drapeau → ce pays, sinon le pays de l'utilisateur),
 * l'année se choisit ici. Un tableau des 12 mois : date objectif, clôture automatique prévue,
 * état, auteur ; actions selon les permissions (clôturer, rouvrir avec motif, date, historique).
 */
@Component({
  selector: 'app-period-closure',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, ButtonComponent, DataTableComponent, PageComponent, PageHeaderComponent, SelectComponent],
  template: `
    <daf-page>
      <daf-page-header
        [title]="'PAYROLL.PERIOD_CLOSURE.TITLE' | translate"
        [subtitle]="subtitle()">
        <daf-select pageActions [options]="yearOptions()" [selected]="['' + year()]"
          [config]="{ label: ('PAYROLL.PERIOD_CLOSURE.YEAR' | translate) }"
          (selectedChange)="year.set(+$event[0])" />
      </daf-page-header>

      @if (!paysId()) {
        <p class="pc-empty">{{ 'PAYROLL.PERIOD_CLOSURE.NO_PAYS' | translate }}</p>
      } @else if (loadError()) {
        <div class="pc-error" role="alert">{{ loadError() }}</div>
      } @else {
        <daf-data-table [columns]="columns()" [rows]="rows()" [config]="tableConfig()" />
        @if (actionError()) {
          <div class="pc-error" role="alert">{{ actionError() }}</div>
        }
      }
    </daf-page>

    <ng-template #closeTpl>
      <div class="pc-modal">
        <p>{{ 'PAYROLL.PERIOD_CLOSURE.CLOSE_TEXT' | translate }}</p>
        @if (selected()?.resultCount === 0) {
          <label class="pc-check">
            <input type="checkbox" [checked]="confirmNoResults()" (change)="confirmNoResults.set($any($event.target).checked)" />
            {{ 'PAYROLL.PERIOD_CLOSURE.CLOSE_NO_RESULTS' | translate }}
          </label>
        }
        @if (modalError()) { <div class="pc-error" role="alert">{{ modalError() }}</div> }
        <div class="pc-actions">
          <daf-button [options]="{ variant: 'secondary', label: ('PAYROLL.PERIOD_CLOSURE.CANCEL' | translate) }"
            (onClick)="modalRef?.close()" />
          <daf-button
            [options]="{ variant: 'teal', label: ('PAYROLL.PERIOD_CLOSURE.CONFIRM_CLOSE' | translate),
                         disabled: busy() || (selected()?.resultCount === 0 && !confirmNoResults()) }"
            (onClick)="confirmClose()" />
        </div>
      </div>
    </ng-template>

    <ng-template #reopenTpl>
      <div class="pc-modal">
        <label class="pc-label" for="pc-reason">{{ 'PAYROLL.PERIOD_CLOSURE.REOPEN_REASON' | translate }}</label>
        <textarea id="pc-reason" class="pc-textarea" rows="4" maxlength="500"
          [value]="reason()" (input)="reason.set($any($event.target).value); modalError.set(null)"></textarea>
        <small class="pc-muted">{{ 'PAYROLL.PERIOD_CLOSURE.REOPEN_REASON_HINT' | translate }}</small>
        @if (modalError()) { <div class="pc-error" role="alert">{{ modalError() }}</div> }
        <div class="pc-actions">
          <daf-button [options]="{ variant: 'secondary', label: ('PAYROLL.PERIOD_CLOSURE.CANCEL' | translate) }"
            (onClick)="modalRef?.close()" />
          <daf-button
            [options]="{ variant: 'teal', label: ('PAYROLL.PERIOD_CLOSURE.CONFIRM_REOPEN' | translate), disabled: busy() }"
            (onClick)="confirmReopen()" />
        </div>
      </div>
    </ng-template>

    <ng-template #dateTpl>
      <div class="pc-modal">
        <label class="pc-label" for="pc-date">{{ 'PAYROLL.PERIOD_CLOSURE.DATE_LABEL' | translate }}</label>
        <input id="pc-date" class="pc-input" type="date" [value]="dateDraft() ?? ''"
          (input)="dateDraft.set($any($event.target).value || null); modalError.set(null)" />
        <small class="pc-muted">{{ 'PAYROLL.PERIOD_CLOSURE.DATE_HINT' | translate }}</small>
        @if (modalError()) { <div class="pc-error" role="alert">{{ modalError() }}</div> }
        <div class="pc-actions">
          <daf-button [options]="{ variant: 'secondary', label: ('PAYROLL.PERIOD_CLOSURE.CANCEL' | translate) }"
            (onClick)="modalRef?.close()" />
          <daf-button
            [options]="{ variant: 'teal', label: ('PAYROLL.PERIOD_CLOSURE.SAVE' | translate), disabled: busy() }"
            (onClick)="confirmDate()" />
        </div>
      </div>
    </ng-template>

    <ng-template #historyTpl>
      <div class="pc-modal">
        @if (!history().length) {
          <p class="pc-muted">{{ 'PAYROLL.PERIOD_CLOSURE.HISTORY_EMPTY' | translate }}</p>
        } @else {
          <ul class="pc-history">
            @for (e of history(); track e.id) {
              <li>
                <strong>{{ ('PAYROLL.PERIOD_CLOSURE.EVENT.' + e.eventType) | translate }}</strong>
                — {{ dateTime(e.createdAt) }}{{ e.actorName ? ' — ' + e.actorName : '' }}
                @if (e.reason) { <div class="pc-reason">« {{ e.reason }} »</div> }
                @if (e.eventType === 'DATE_CHANGED') {
                  <div class="pc-muted">{{ day(e.oldDate) }} → {{ day(e.newDate) }}</div>
                }
              </li>
            }
          </ul>
        }
      </div>
    </ng-template>
  `,
  styles: [`
    .pc-muted { margin: 0; color: var(--daf-text-muted, #5b6b73); font-size: .85rem; }
    .pc-empty { color: var(--daf-text-muted, #5b6b73); }
    .pc-error { padding: 10px 12px; border-radius: 6px; background: rgba(220, 38, 38, .08); color: #b91c1c; }
    .pc-modal { display: flex; flex-direction: column; gap: 12px; }
    .pc-actions { display: flex; justify-content: flex-end; gap: 8px; }
    .pc-textarea, .pc-input { width: 100%; font: inherit; padding: 8px; border: 1px solid var(--daf-border, #d5dde1); border-radius: 6px; }
    .pc-check { display: flex; gap: 8px; align-items: flex-start; }
    .pc-history { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 8px; }
    .pc-reason { font-style: italic; }
  `],
})
export class PeriodClosureComponent {
  private readonly api = inject(PayrollApiService);
  private readonly lookup = inject(PeriodClosureLookupService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);
  private readonly modal = inject(ModalService);
  private readonly headerPays = injectHeaderPays();
  private readonly paysNames = inject(PaysNamesService);
  private readonly paysList = signal<PaysDto[]>([]);

  /** Un seul pays à la fois : celui du drapeau coché, sinon le pays de l'utilisateur. */
  readonly paysId = computed<number | null>(() =>
    flagEntity(this.headerPays(), this.userStore.currentUser()?.paysId ?? null));
  /** Nom du pays affiché (langue de l'interface) ; null tant que la liste n'est pas chargée. */
  readonly paysLabel = computed<string | null>(() => {
    const id = this.paysId();
    const p = id == null ? undefined : this.paysList().find(x => x.id === id);
    return p ? this.paysNames.name(p.id, p.frenchLabel) : null;
  });
  readonly subtitle = computed(() => {
    const pays = this.paysLabel();
    return pays ? this.t('PAYROLL.PERIOD_CLOSURE.SUBTITLE_PAYS', { pays }) : this.t('PAYROLL.PERIOD_CLOSURE.SUBTITLE');
  });
  readonly year = signal(new Date().getFullYear());
  readonly months = signal<PeriodClosureMonthDto[]>([]);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly modalError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly selected = signal<PeriodClosureMonthDto | null>(null);
  readonly confirmNoResults = signal(false);
  readonly reason = signal('');
  readonly dateDraft = signal<string | null>(null);
  readonly history = signal<PeriodClosureEventDto[]>([]);
  modalRef: ModalRef | null = null;

  private readonly closeTpl = viewChild.required<TemplateRef<unknown>>('closeTpl');
  private readonly reopenTpl = viewChild.required<TemplateRef<unknown>>('reopenTpl');
  private readonly dateTpl = viewChild.required<TemplateRef<unknown>>('dateTpl');
  private readonly historyTpl = viewChild.required<TemplateRef<unknown>>('historyTpl');

  readonly canClose = computed(() => PAYROLL_CLOSE_PERIOD_PERMISSIONS.some(c => this.userStore.hasPermission(c)));
  readonly canReopen = computed(() => PAYROLL_REOPEN_PERIOD_PERMISSIONS.some(c => this.userStore.hasPermission(c)));

  readonly yearOptions = computed<SelectOption[]>(() => {
    const now = new Date().getFullYear();
    return [now - 2, now - 1, now, now + 1].map(y => ({ value: '' + y, label: '' + y }));
  });

  private readonly loadPays = this.api.listPayrollPays().pipe(catchError(() => of([] as PaysDto[])))
    .subscribe(list => this.paysList.set(list));

  private readonly reload = effect(() => {
    const id = this.paysId(), y = this.year();
    untracked(() => this.load(id, y));
  });

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }
  private locale(): string { return this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'; }
  day(iso: string | null): string {
    return iso ? new Date(iso + 'T00:00:00').toLocaleDateString(this.locale()) : this.t('PAYROLL.PERIOD_CLOSURE.NONE');
  }
  dateTime(iso: string): string { return new Date(iso).toLocaleString(this.locale()); }
  private monthLabel(m: number): string {
    const s = new Date(this.year(), m - 1, 1).toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  readonly columns = computed<TableColumn[]>(() => [
    { key: 'month',   label: this.t('PAYROLL.PERIOD_CLOSURE.COL_MONTH') },
    { key: 'target',  label: this.t('PAYROLL.PERIOD_CLOSURE.COL_TARGET') },
    { key: 'auto',    label: this.t('PAYROLL.PERIOD_CLOSURE.COL_AUTO') },
    { key: 'state',   label: this.t('PAYROLL.PERIOD_CLOSURE.COL_STATE'), type: 'badge' },
    { key: 'closed',  label: this.t('PAYROLL.PERIOD_CLOSURE.COL_CLOSED') },
    { key: 'results', label: this.t('PAYROLL.PERIOD_CLOSURE.COL_RESULTS'), align: 'right' },
  ]);

  readonly rows = computed<TableRow[]>(() => this.months().map(m => ({
    month: this.monthLabel(m.month),
    // Date objectif + sa provenance (règle du pays / propre au mois) sur une seule cellule texte.
    target: m.targetDateSource === 'NONE' ? this.day(m.targetDate)
      : `${this.day(m.targetDate)} (${this.t(m.targetDateSource === 'OVERRIDE'
          ? 'PAYROLL.PERIOD_CLOSURE.SOURCE_OVERRIDE' : 'PAYROLL.PERIOD_CLOSURE.SOURCE_RULE')})`,
    auto: m.autoCloseSuspended ? this.t('PAYROLL.PERIOD_CLOSURE.SUSPENDED') : this.day(m.autoCloseDate),
    state: { label: this.t('PAYROLL.PERIOD_CLOSURE.STATE.' + m.state),
             options: { variant: stateVariant(m.state), size: 'sm' } } satisfies BadgeCell,
    closed: m.status === 'CLOSED'
      ? `${m.closedAuto ? this.t('PAYROLL.PERIOD_CLOSURE.AUTO') : (m.closedByName ?? '')} — ${m.closedAt ? this.dateTime(m.closedAt) : ''}`
      : this.t('PAYROLL.PERIOD_CLOSURE.NONE'),
    results: m.resultCount,
    _source: m,
  })));

  readonly tableConfig = computed<TableConfig>(() => ({
    hoverable: true,
    rowId: row => (row['_source'] as PeriodClosureMonthDto).month,
    actions: [
      { id: 'close', icon: 'lock', tooltip: this.t('PAYROLL.PERIOD_CLOSURE.ACTION_CLOSE'),
        hidden: (row: TableRow) => !this.canClose() || (row['_source'] as PeriodClosureMonthDto).status !== 'OPEN'
          || this.isFuture((row['_source'] as PeriodClosureMonthDto).month),
        onClick: (row: TableRow) => this.openClose(row['_source'] as PeriodClosureMonthDto) },
      { id: 'reopen', icon: 'lock_open', tooltip: this.t('PAYROLL.PERIOD_CLOSURE.ACTION_REOPEN'),
        hidden: (row: TableRow) => !this.canReopen() || (row['_source'] as PeriodClosureMonthDto).status !== 'CLOSED',
        onClick: (row: TableRow) => this.openReopen(row['_source'] as PeriodClosureMonthDto) },
      { id: 'date', icon: 'edit_calendar', tooltip: this.t('PAYROLL.PERIOD_CLOSURE.ACTION_DATE'),
        hidden: (row: TableRow) => !this.canClose() || (row['_source'] as PeriodClosureMonthDto).status !== 'OPEN'
          || this.isFuture((row['_source'] as PeriodClosureMonthDto).month),
        onClick: (row: TableRow) => this.openDate(row['_source'] as PeriodClosureMonthDto) },
      { id: 'history', icon: 'history', tooltip: this.t('PAYROLL.PERIOD_CLOSURE.ACTION_HISTORY'),
        onClick: (row: TableRow) => this.openHistory(row['_source'] as PeriodClosureMonthDto) },
    ],
  }));

  /** Mois postérieur au mois courant : ni clôture ni changement de date. */
  private isFuture(month: number): boolean {
    const now = new Date();
    const y = this.year();
    return y > now.getFullYear() || (y === now.getFullYear() && month > now.getMonth() + 1);
  }

  private seq = 0;
  private load(id: number | null, year: number): void {
    const s = ++this.seq;
    this.months.set([]);
    this.loadError.set(null);
    if (id == null) return;
    this.api.getPeriodClosures(id, year).subscribe({
      next: list => { if (s === this.seq) this.months.set(list); },
      error: err => { if (s === this.seq) this.loadError.set(errorText(err) ?? this.t('PAYROLL.PERIOD_CLOSURE.LOAD_ERROR')); },
    });
  }

  /** Réponse d'une action lancée pour (paysId, year) : ignorée si la page affiche autre chose. */
  private replace(paysId: number, year: number, m: PeriodClosureMonthDto): void {
    this.lookup.forget(paysId, year);
    if (paysId !== this.paysId() || year !== this.year()) return;
    this.months.update(list => list.map(x => (x.month === m.month ? m : x)));
  }

  private open(tpl: TemplateRef<unknown>, title: string, icon: string): void {
    this.modalError.set(null);
    this.actionError.set(null);
    this.modalRef = this.modal.open({ title, icon, body: tpl, size: 'md', closeOnBackdrop: false });
  }

  openClose(m: PeriodClosureMonthDto): void {
    this.selected.set(m);
    this.confirmNoResults.set(false);
    this.open(this.closeTpl(), this.t('PAYROLL.PERIOD_CLOSURE.CLOSE_TITLE', { month: this.monthLabel(m.month) }), 'lock');
  }
  openReopen(m: PeriodClosureMonthDto): void {
    this.selected.set(m);
    this.reason.set('');
    this.open(this.reopenTpl(), this.t('PAYROLL.PERIOD_CLOSURE.REOPEN_TITLE', { month: this.monthLabel(m.month) }), 'lock_open');
  }
  openDate(m: PeriodClosureMonthDto): void {
    this.selected.set(m);
    this.dateDraft.set(m.targetDateSource === 'OVERRIDE' ? m.targetDate : null);
    this.open(this.dateTpl(), this.t('PAYROLL.PERIOD_CLOSURE.DATE_TITLE', { month: this.monthLabel(m.month) }), 'edit_calendar');
  }
  private historySeq = 0;
  openHistory(m: PeriodClosureMonthDto): void {
    const id = this.paysId();
    if (id == null) return;
    const s = ++this.historySeq;
    this.history.set([]);
    this.api.getPeriodClosureEvents(id, this.year(), m.month).subscribe({
      next: list => { if (s === this.historySeq) this.history.set(list); },
      error: err => { if (s === this.historySeq) this.modalError.set(errorText(err) ?? this.t('PAYROLL.PERIOD_CLOSURE.LOAD_ERROR')); },
    });
    this.open(this.historyTpl(), this.t('PAYROLL.PERIOD_CLOSURE.HISTORY_TITLE', { month: this.monthLabel(m.month) }), 'history');
  }

  confirmClose(): void {
    const id = this.paysId(), m = this.selected();
    if (id == null || !m || this.busy()) return;
    const year = this.year();
    this.busy.set(true);
    this.api.closePeriod(id, year, m.month, this.confirmNoResults()).subscribe({
      next: v => { this.busy.set(false); this.replace(id, year, v); this.modalRef?.close(); },
      error: err => { this.busy.set(false); this.modalError.set(errorText(err) ?? this.t('PAYROLL.PERIOD_CLOSURE.LOAD_ERROR')); },
    });
  }
  confirmReopen(): void {
    const id = this.paysId(), m = this.selected();
    if (id == null || !m || this.busy()) return;
    const err = reasonError(this.reason());
    if (err) { this.modalError.set(this.t('PAYROLL.PERIOD_CLOSURE.REASON_' + err)); return; }
    const year = this.year();
    this.busy.set(true);
    this.api.reopenPeriod(id, year, m.month, this.reason().trim()).subscribe({
      next: v => { this.busy.set(false); this.replace(id, year, v); this.modalRef?.close(); },
      error: e => { this.busy.set(false); this.modalError.set(errorText(e) ?? this.t('PAYROLL.PERIOD_CLOSURE.LOAD_ERROR')); },
    });
  }
  confirmDate(): void {
    const id = this.paysId(), m = this.selected();
    if (id == null || !m || this.busy()) return;
    const year = this.year();
    this.busy.set(true);
    this.api.setPeriodClosingDate(id, year, m.month, this.dateDraft()).subscribe({
      next: v => { this.busy.set(false); this.replace(id, year, v); this.modalRef?.close(); },
      error: e => { this.busy.set(false); this.modalError.set(errorText(e) ?? this.t('PAYROLL.PERIOD_CLOSURE.LOAD_ERROR')); },
    });
  }
}

function errorText(err: unknown): string | null {
  const body = (err as { error?: { detail?: string; message?: string } } | null)?.error;
  return body?.detail ?? body?.message ?? null;
}

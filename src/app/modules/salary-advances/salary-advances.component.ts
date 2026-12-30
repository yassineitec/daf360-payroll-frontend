import { HistoryEntry, HistoryTableComponent } from '../../shared/history/history-table.component';
import { EMPTY, Observable } from 'rxjs';
import {
  ChangeDetectionStrategy, Component, OnInit, TemplateRef, ViewChild, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { rememberPageState } from '../../core/page-state';
import { Subscription, catchError, of } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, DafCellDirective, DataTableComponent, FormFieldComponent, MetricCardComponent, MetricCardOptions,
  ModalRef, ModalService, PageComponent, PageHeaderComponent, SearchToolbarComponent, SelectComponent,
  TabItem, TabsComponent, TableColumn, TableConfig, TableRow, tabParam, ButtonComponent, AccordionCardComponent, StatusBadgeComponent,
} from '@khalilrebhiitec/daf360';
import type {
  ActionMenuItem, BadgeVariant, FilterField, FilterResult, SearchToolbarFilterConfig, SelectOption, BreadcrumbItem,
} from '@khalilrebhiitec/daf360';

import { PayrollApiService, PaysDto } from '../../core/payroll-api.service';
import {
  ADVANCE_STATUSES, AdvanceHistoryEntry, AdvanceStatus, DISBURSEMENT_METHODS, DeductionRow, DisbursementMethod,
  InstallmentStatus, SalaryAdvance, SalaryAdvancesService,
} from './salary-advances.service';
import { tableTools } from '../../shared/table-tools';
import { PaysNamesService } from '../../core/pays-names.service';
import { UserStore } from '../../core/user.store';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import { ExcelExportButtonComponent } from '../../shared/excel-export-button.component';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { inHeaderPays, injectHeaderPays } from '../../core/header-pays';

type TabKey = 'payout' | 'deductions' | 'followup';

/** Guide de la page — `target` = un `data-guide` du gabarit, `tab` = l'onglet montré. */
const guideStep = (key: string, icon: string, target?: string, tab?: TabKey): GuideStep => ({
  icon, titleKey: `GUIDE.SALARY_ADVANCES.${key}_TITLE`, textKey: `GUIDE.SALARY_ADVANCES.${key}_TEXT`, target, tab,
});
const GUIDE_STEPS: GuideStep[] = [
  guideStep('WELCOME',    'payments'),
  guideStep('RULES',      'tune',            'adv-rules'),
  guideStep('KPIS',       'monitoring',      'adv-kpis'),
  guideStep('TABS',       'tab',             'adv-tabs'),
  guideStep('PAYOUT',     'account_balance', 'adv-panel', 'payout'),
  guideStep('PAY',        'send_money',      'adv-panel', 'payout'),
  guideStep('MONTH',      'calendar_month',  'adv-month', 'deductions'),
  guideStep('DEDUCTIONS', 'receipt_long',    'adv-panel', 'deductions'),
  guideStep('FOLLOWUP',   'list_alt',        'adv-panel', 'followup'),
];

const ADVANCE_VARIANT: Record<AdvanceStatus, BadgeVariant> = {
  PENDING_DIRECTOR: 'warning', PENDING_FINANCE: 'warning', APPROVED: 'info', REPAYING: 'success',
  REPAID: 'neutral', REJECTED: 'danger', CANCELLED: 'neutral',
};
const INSTALLMENT_VARIANT: Record<InstallmentStatus, BadgeVariant> = {
  PLANNED: 'warning', DEDUCTED: 'success', SKIPPED: 'neutral', WAIVED: 'info',
};
const INSTALLMENT_STATUSES: InstallmentStatus[] = ['PLANNED', 'DEDUCTED', 'SKIPPED', 'WAIVED'];

/** Schedules reach a few months out; past that there is nothing to deduct yet. */
const MAX_MONTHS_AHEAD = 3;

/**
 * `/payroll/salary-advances` — payroll owns the salary advances: they exist to be deducted
 * from the next salaries. Finance only approves or declines them (its cost approval queue);
 * the employee asks from self-service. Three tabs:
 *
 *  - **À verser**  — approved by finance: record the payout, which creates the schedule;
 *  - **Retenues**  — one payroll month: export the list for the payroll software, then mark
 *                    each line deducted once the payslip carries it (or postpone / settle it);
 *  - **Suivi**     — every advance, by status, with its schedule.
 *
 * The per-country rules (maximum repayment period, minimum seniority, open or closed) are set
 * in ONE place: /payroll/admin, card « Avances sur salaire » (advance-rules-admin). The header
 * links there for whoever may open the administration.
 */
@Component({
  selector: 'app-salary-advances',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageComponent, PageHeaderComponent, MetricCardComponent, TabsComponent, SearchToolbarComponent,
    SelectComponent, DataTableComponent, DafCellDirective, FormFieldComponent, ButtonComponent, AccordionCardComponent,
    StatusBadgeComponent, PageGuideComponent, HistoryTableComponent, ExcelExportButtonComponent,
    RowActionsMenuComponent, TranslatePipe,
  ],
  templateUrl: './salary-advances.component.html',
})
export class SalaryAdvancesComponent implements OnInit {
  private readonly svc = inject(SalaryAdvancesService);
  private readonly payrollApi = inject(PayrollApiService);
  private readonly modal = inject(ModalService);
  private readonly translate = inject(TranslateService);
  private readonly paysNames = inject(PaysNamesService);
  private readonly router = inject(Router);
  private readonly userStore = inject(UserStore);
  /** Devise d'affichage du shell, avec les taux finance du simulateur (même conversion partout). */
  private readonly fx = inject(PayrollFxDisplayService);

  @ViewChild('payoutTpl') private payoutTpl!: TemplateRef<unknown>;
  @ViewChild('noteTpl')   private noteTpl!:   TemplateRef<unknown>;
  @ViewChild('detailTpl') private detailTpl!: TemplateRef<unknown>;
  private modalRef: ModalRef | null = null;
  private deductionsSub?: Subscription;

  // ── Data ─────────────────────────────────────────────────────────────────
  /**
   * Les drapeaux de la barre (`179,53`) ; undefined = « Tous les pays ». Les trois listes
   * (et donc leurs KPI) ne gardent que les pays cochés — le champ « Pays » des panneaux est
   * retiré. payroll-service borne déjà au périmètre du rôle, sans prendre de pays.
   */
  private readonly headerPays = injectHeaderPays();
  private readonly toPayRaw      = signal<SalaryAdvance[]>([]);
  private readonly allRaw        = signal<SalaryAdvance[]>([]);
  private readonly deductionsRaw = signal<DeductionRow[]>([]);
  readonly toPay      = computed(() => this.toPayRaw().filter(a => inHeaderPays(this.headerPays(), a.paysId)));
  readonly all        = computed(() => this.allRaw().filter(a => inHeaderPays(this.headerPays(), a.paysId)));
  readonly deductions = computed(() => this.deductionsRaw().filter(r => inHeaderPays(this.headerPays(), r.paysId)));
  readonly pays       = signal<PaysDto[]>([]);

  readonly firstLoad          = signal(true);
  readonly loading            = signal(false);
  readonly deductionsLoading  = signal(false);
  readonly error              = signal<string | null>(null);

  // ── View state ───────────────────────────────────────────────────────────
  readonly activeTab    = tabParam<TabKey>(['payout', 'deductions', 'followup'], 'payout');
  readonly search       = signal('');
  readonly month        = signal(currentYearMonth());
  readonly exporting    = signal(false);
  readonly bulkBusy     = signal(false);

  // ── Modals ───────────────────────────────────────────────────────────────
  readonly selected    = signal<SalaryAdvance | null>(null);
  readonly method      = signal<DisbursementMethod>('VIREMENT');
  readonly reference   = signal('');
  readonly paidOn      = signal(todayIso());
  readonly note        = signal('');
  readonly noteRow     = signal<DeductionRow | null>(null);
  readonly noteKind    = signal<'skip' | 'waive'>('skip');
  readonly modalError  = signal<string | null>(null);

  readonly kpiPayout: MetricCardOptions      = { icon: 'account_balance', iconColor: 'text-warning', iconBg: 'bg-warning/10' };
  readonly kpiRepaying: MetricCardOptions    = { icon: 'autorenew', iconColor: 'text-primary', iconBg: 'bg-primary/10' };
  readonly kpiDue: MetricCardOptions         = { icon: 'receipt_long', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10' };
  readonly kpiOutstanding: MetricCardOptions = { icon: 'account_balance_wallet', iconColor: 'text-teal', iconBg: 'bg-teal/10' };

  // Payroll month card (Retenues tab).
  readonly kpiMonthLines: MetricCardOptions    = { icon: 'receipt_long', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10' };
  readonly kpiMonthToDeduct: MetricCardOptions = { icon: 'pending_actions', iconColor: 'text-warning', iconBg: 'bg-warning/10' };
  readonly kpiMonthDeducted: MetricCardOptions = { icon: 'task_alt', iconColor: 'text-success', iconBg: 'bg-success/10' };

  private readonly locale = computed(() => (this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'));

  constructor() {
    effect(() => {
      const m = this.month();
      untracked(() => this.loadDeductions(m));
    });
  }

  ngOnInit(): void {
    this.load();
    this.payrollApi.listPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(p => this.pays.set(p));
  }

  load(): void {
    if (!this.firstLoad()) this.loading.set(true);
    this.error.set(null);
    this.svc.toDisburse().subscribe({
      next: list => { this.toPayRaw.set(list); this.loading.set(false); this.firstLoad.set(false); },
      error: err => { this.error.set(this.message(err)); this.loading.set(false); this.firstLoad.set(false); },
    });
    this.svc.list().pipe(catchError(() => of([] as SalaryAdvance[]))).subscribe(list => this.allRaw.set(list));
  }

  /** Only the latest month's response may land: switching months fast must not show an older one. */
  private loadDeductions(month: string): void {
    this.deductionsSub?.unsubscribe();
    this.deductionsLoading.set(true);
    this.deductionsSub = this.svc.deductions(month).subscribe({
      next: rows => { this.deductionsRaw.set(rows); this.deductionsLoading.set(false); },
      error: err => { this.deductionsRaw.set([]); this.deductionsLoading.set(false); this.error.set(this.message(err)); },
    });
  }

  // ── Projections ──────────────────────────────────────────────────────────
  readonly planned = computed(() => this.deductions().filter(r => r.status === 'PLANNED'));

  /** Payroll month card: every line of the month, what is left to deduct, what already was. */
  readonly monthSummary = computed(() => {
    const rows = this.deductions();
    return {
      lines: rows.length,
      toDeduct: sumByCurrency(this.planned().map(r => this.toDisplay(r.amount, r.currency, r.month)), this.locale()),
      deducted: rows.filter(r => r.status === 'DEDUCTED').length,
    };
  });

  readonly stats = computed(() => {
    const repaying = this.all().filter(a => a.status === 'REPAYING');
    return {
      toPay: this.toPay().length,
      repaying: repaying.length,
      due: this.planned().length,
      outstanding: sumByCurrency(repaying.flatMap(a => this.outstandingParts(a)), this.locale()),
    };
  });

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'payout',     label: t('PAYROLL.SALARY_ADVANCES.TAB.PAYOUT'),     icon: 'account_balance', count: this.toPay().length || null },
      { id: 'deductions', label: t('PAYROLL.SALARY_ADVANCES.TAB.DEDUCTIONS'), icon: 'receipt_long',    count: this.planned().length || null },
      { id: 'followup',   label: t('PAYROLL.SALARY_ADVANCES.TAB.FOLLOWUP'),   icon: 'list_alt' },
    ];
  });

  /** Avances sur salaire › onglet actif. Le titre (sans lien → bouton de la lib) ramène au
   *  premier onglet via onCrumb. */
  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    const tab = this.tabs().find(t => t.id === this.activeTab());
    return [
      { label: this.translate.instant('PAYROLL.SALARY_ADVANCES.TITLE') },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link) this.activeTab.set('payout');
  }

  /** Payroll month navigator: any past month, up to {@link MAX_MONTHS_AHEAD} ahead. */
  readonly currentMonth = currentYearMonth();
  readonly isCurrentMonth = computed(() => this.month() === this.currentMonth);
  readonly canGoNext = computed(() => this.month() < addMonths(this.currentMonth, MAX_MONTHS_AHEAD));

  /** Payroll month accordion: folded on arrival, the month as its title, the summary under it. */
  readonly monthCardOpen = signal(false);
  readonly monthTitle = computed(() => {
    const name = this.monthName(this.month());
    return name.charAt(0).toUpperCase() + name.slice(1);
  });
  readonly monthSubtitle = computed(() => {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    this.translate.currentLang();
    if (this.deductionsLoading()) return t('PAYROLL.SALARY_ADVANCES.MONTH');
    const s = this.monthSummary();
    return t('PAYROLL.SALARY_ADVANCES.MONTH_SUMMARY.LINE', { lines: s.lines, amount: s.toDeduct });
  });

  shiftMonth(delta: number): void {
    const next = addMonths(this.month(), delta);
    if (delta > 0 && !this.canGoNext()) return;
    this.month.set(next);
  }

  // ── Filters ──────────────────────────────────────────────────────────────
  /**
   * One filter panel per tab, in the search toolbar. Choice lists are built from the rows the
   * tab holds, so no choice ever leads to an empty table.
   */
  readonly filterFields = computed<Record<TabKey, FilterField[]>>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const all = t('PAYROLL.SALARY_ADVANCES.FILTER.ALL');
    const currency = (codes: string[]): FilterField => ({
      name: 'currency', label: t('PAYROLL.SALARY_ADVANCES.FILTER.CURRENCY'), type: 'multiselect', placeholder: all,
      options: distinct(codes).map(c => ({ value: c, label: c })),
    });
    const status = (values: string[], prefix: string): FilterField => ({
      name: 'status', label: t('PAYROLL.SALARY_ADVANCES.COL.STATUS'), type: 'multiselect',
      placeholder: t('PAYROLL.SALARY_ADVANCES.ALL_STATUSES'),
      options: values.map(s => ({ value: s, label: t(`PAYROLL.SALARY_ADVANCES.${prefix}.${s}`) })),
    });
    const months = (name: string, label: string, values: number[]): FilterField => ({
      name, label: t(label), type: 'multiselect', placeholder: all,
      options: distinct(values).sort((a, b) => a - b)
        .map(n => ({
          value: String(n),
          label: n ? this.translate.instant('PAYROLL.SALARY_ADVANCES.N_MONTHS', { count: n }) : t('PAYROLL.SALARY_ADVANCES.RULES.NONE'),
        })),
    });
    const names = (name: string, label: string, values: (string | null)[]): FilterField => ({
      name, label: t(label), type: 'multiselect', searchable: true, placeholder: all,
      options: distinct(values.filter((v): v is string => !!v)).sort((a, b) => a.localeCompare(b))
        .map(v => ({ value: v, label: v })),
    });

    const toPay = this.toPay();
    const advances = this.all();
    const deductions = this.deductions();
    return {
      payout: [
        currency(toPay.map(a => a.currency)),
        {
          name: 'firstMonth', label: t('PAYROLL.SALARY_ADVANCES.FILTER.FIRST_MONTH'), type: 'select', placeholder: all,
          options: distinct(toPay.map(a => (a.firstDeductionMonth ?? '').slice(0, 7)).filter(m => !!m))
            .map(m => ({ value: m, label: this.monthName(m) })),
        },
        // Période de remboursement au calendrier : la colonne « Remboursement » et l'export la suivent.
        { name: 'repayPeriod', label: t('PAYROLL.SALARY_ADVANCES.FILTER.REPAY_MONTH'), type: 'daterange' },
        { name: 'approved', label: t('PAYROLL.SALARY_ADVANCES.FILTER.APPROVED'), type: 'daterange' },
        months('installments', 'PAYROLL.SALARY_ADVANCES.FILTER.INSTALLMENTS', toPay.map(a => a.installments)),
        names('decidedBy', 'PAYROLL.SALARY_ADVANCES.FILTER.DECIDED_BY', toPay.map(a => a.financeDecidedByName)),
        { name: 'requested', label: t('PAYROLL.SALARY_ADVANCES.FILTER.REQUESTED'), type: 'daterange' },
      ],
      deductions: [
        status(INSTALLMENT_STATUSES, 'INSTALLMENT'),
        currency(deductions.map(r => r.currency)),
        { name: 'noMatricule', label: t('PAYROLL.SALARY_ADVANCES.FILTER.NO_MATRICULE'), type: 'checkbox' },
        names('employee', 'PAYROLL.SALARY_ADVANCES.COL.EMPLOYEE', deductions.map(r => r.employeeName)),
        { name: 'firstInstallment', label: t('PAYROLL.SALARY_ADVANCES.FILTER.FIRST_INSTALLMENT'), type: 'checkbox' },
        { name: 'lastInstallment', label: t('PAYROLL.SALARY_ADVANCES.FILTER.LAST_INSTALLMENT'), type: 'checkbox' },
      ],
      followup: [
        status(ADVANCE_STATUSES, 'STATUS'),
        currency(advances.map(a => a.currency)),
        { name: 'disbursed', label: t('PAYROLL.SALARY_ADVANCES.FILTER.DISBURSED'), type: 'daterange' },
        {
          name: 'method', label: t('PAYROLL.SALARY_ADVANCES.PAYOUT.METHOD'), type: 'multiselect', placeholder: all,
          options: distinct(advances.map(a => a.disbursementMethod).filter((m): m is string => !!m))
            .map(m => ({ value: m, label: this.methodLabel(m) })),
        },
        { name: 'requested', label: t('PAYROLL.SALARY_ADVANCES.FILTER.REQUESTED'), type: 'daterange' },
        { name: 'outstanding', label: t('PAYROLL.SALARY_ADVANCES.FILTER.OUTSTANDING_ONLY'), type: 'checkbox' },
      ],
    };
  });

  private methodLabel(method: string): string {
    const key = `PAYROLL.SALARY_ADVANCES.METHOD.${method}`;
    const label = this.translate.instant(key);
    return label === key ? method : label;
  }

  /** Applied filter per tab, as the panel emitted it. */
  readonly filters = signal<Record<TabKey, FilterResult>>({ payout: {}, deductions: {}, followup: {} });

  /** Recherche, mois et filtres de chaque onglet gardés en changeant de page Paie (l'onglet suit l'URL). */
  private readonly memory = rememberPageState('salary-advances', {
    search: this.search, month: this.month, filters: this.filters,
  });

  onFilter(tab: TabKey, result: FilterResult): void {
    this.filters.update(f => ({ ...f, [tab]: result }));
  }

  /**
   * The panel is rebuilt each time its tab is shown and seeds itself from `initialValues`, once.
   * Feeding it the applied filter back keeps what the panel shows in step with the table.
   */
  readonly filterConfigs = computed<Record<TabKey, SearchToolbarFilterConfig>>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const fields = this.filterFields();
    const applied = this.filters();
    const config = (tab: TabKey): SearchToolbarFilterConfig => ({
      title: t('PAYROLL.SALARY_ADVANCES.FILTER.TITLE'),
      triggerLabel: t('PAYROLL.SALARY_ADVANCES.FILTER.TRIGGER'),
      applyLabel: t('PAYROLL.SALARY_ADVANCES.FILTER.APPLY'),
      cancelLabel: t('PAYROLL.SALARY_ADVANCES.FILTER.CANCEL'),
      resetLabel: t('PAYROLL.SALARY_ADVANCES.FILTER.RESET'),
      align: 'right',
      initialValues: toSeed(fields[tab], applied[tab]),
    });
    return { payout: config('payout'), deductions: config('deductions'), followup: config('followup') };
  });

  /** A select's applied value, or null when unset. */
  private pick(tab: TabKey, name: string): string | null {
    const v = this.filters()[tab][name];
    return ((Array.isArray(v) ? v[0] : v) as string | null | undefined) || null;
  }

  /** A multiselect's applied values (empty = no constraint); an older scalar memory counts as one value. */
  private picks(tab: TabKey, name: string): string[] {
    const v = this.filters()[tab][name];
    return (Array.isArray(v) ? v : v == null || v === '' ? [] : [v])
      .filter(x => x != null && x !== '').map(String);
  }

  /** A date range's applied bounds as `YYYY-MM-DD`, both inclusive. */
  private range(tab: TabKey, name: string): [string | null, string | null] {
    const v = this.filters()[tab][name];
    const days = (Array.isArray(v) ? v : [v]).filter((d): d is Date => d instanceof Date).map(isoDay).sort();
    return [days[0] ?? null, days[days.length - 1] ?? null];
  }

  readonly methodOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return DISBURSEMENT_METHODS.map(m => ({ value: m, label: this.translate.instant(`PAYROLL.SALARY_ADVANCES.METHOD.${m}`) }));
  });

  private paysName(id: number): string {
    return this.paysNames.name(id, this.pays().find(p => p.id === id)?.frenchLabel ?? `#${id}`);
  }

  private matches(name: string | null): boolean {
    const q = this.search().trim().toLowerCase();
    return !q || (name ?? '').toLowerCase().includes(q);
  }

  // ── Tables ───────────────────────────────────────────────────────────────
  /** Colonnes communes « À verser » / « Suivi » ; la dernière porte le menu ⋮ (`_menu`). */
  private advanceColumns(): TableColumn[] {
    const t = (k: string) => this.translate.instant(k);
    // Tri local : ces listes arrivent entières et ne sont pas paginées, la lib trie donc
    // bien tout le résultat — sur les valeurs brutes, pas sur les libellés formatés.
    const src = (row: TableRow) => row['_source'] as SalaryAdvance;
    return [
      { key: 'employee', label: t('PAYROLL.SALARY_ADVANCES.COL.EMPLOYEE'), type: 'avatar', sortable: true },
      { key: 'terms',    label: t('PAYROLL.SALARY_ADVANCES.COL.TERMS'), sortable: true,
        sortAccessor: row => src(row).firstDeductionMonth ?? '' },
      { key: 'status',   label: t('PAYROLL.SALARY_ADVANCES.COL.STATUS'), type: 'badge', sortable: true },
      { key: 'amount',   label: t('PAYROLL.SALARY_ADVANCES.COL.AMOUNT'), align: 'right', sortable: true,
        sortAccessor: row => src(row).amount },
      rowMenuColumn(),
    ];
  }

  private advanceRow(a: SalaryAdvance): TableRow {
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    return {
      id: a.id,
      employee: { name: a.employeeName ?? '—', initials: initials(a.employeeName), subtitle: this.paysName(a.paysId) },
      terms: t('PAYROLL.SALARY_ADVANCES.TERMS', {
        monthly: this.money(a.monthlyAmount, a.currency, a.firstDeductionMonth), count: a.installments, month: monthLabel(a.firstDeductionMonth, this.locale()) }),
      status: {
        label: t(`PAYROLL.SALARY_ADVANCES.STATUS.${a.status}`),
        options: { variant: ADVANCE_VARIANT[a.status] ?? 'neutral', size: 'sm', dot: true },
      } satisfies BadgeCell,
      amount: a.status === 'REPAYING' && a.outstandingAmount !== null
        ? `${this.money(a.amount, a.currency, this.advanceMonth(a))} · ${t('PAYROLL.SALARY_ADVANCES.LEFT', { amount: this.outstandingMoney(a) })}`
        : this.money(a.amount, a.currency, this.advanceMonth(a)),
      _source: a,
    };
  }

  readonly payoutColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const cols = this.advanceColumns();
    // « Remboursement <période> » : les échéances de la période du filtre (sinon du mois en
    // cours), juste avant le montant — les mêmes valeurs que l'export.
    const at = cols.findIndex(c => c.key === 'amount');
    cols.splice(at, 0, {
      key: 'repayment', align: 'right', sortable: true,
      label: this.translate.instant('PAYROLL.SALARY_ADVANCES.COL.MONTH_REPAYMENT', { month: this.payoutPeriodLabel() }),
      sortAccessor: row => this.repaymentIn(row['_source'] as SalaryAdvance) ?? -1,
    });
    // Dernière colonne élargie : le bouton « Verser » (action principale du flux) reste visible
    // à côté du menu ⋮. table-layout fixe (colonnes redimensionnables) : largeur réelle,
    // plus longue étiquette FR/EN comprise (« Contrat non signé »).
    const last = cols.length - 1;
    cols[last] = { ...cols[last], width: '13rem' };
    return cols;
  });
  readonly followupColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    return this.advanceColumns();
  });
  readonly payoutRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const currency = this.picks('payout', 'currency');
    const firstMonth = this.pick('payout', 'firstMonth');
    const [from, to] = this.range('payout', 'approved');
    const installments = this.picks('payout', 'installments');
    const decidedBy = this.picks('payout', 'decidedBy');
    const [reqFrom, reqTo] = this.range('payout', 'requested');
    const periodSet = this.range('payout', 'repayPeriod')[0] != null;
    return this.toPay()
      .filter(a => this.matches(a.employeeName)
        && (currency.length === 0 || currency.includes(a.currency))
        && (!firstMonth || (a.firstDeductionMonth ?? '').startsWith(firstMonth))
        && (!periodSet || this.repaymentIn(a) != null)
        && inRange(a.financeDecidedAt, from, to)
        && (installments.length === 0 || installments.includes(String(a.installments)))
        && (decidedBy.length === 0 || decidedBy.includes(a.financeDecidedByName ?? ''))
        && inRange(a.createdAt, reqFrom, reqTo))
      .map(a => ({ ...this.advanceRow(a), repayment: this.repaymentCell(a), _menu: this.payoutMenu(a) }));
  });

  /** Menu ⋮ d'une avance à verser : Détail. « Verser » reste un bouton visible à côté
   *  (gabarit), grisé « Contrat non signé » tant que le contrat de dette n'est pas signé. */
  private payoutMenu(_a: SalaryAdvance): ActionMenuItem[] {
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'view', icon: 'visibility', label: t('PAYROLL.SALARY_ADVANCES.ACTIONS.VIEW') },
    ];
  }

  onPayoutMenu(row: TableRow, item: ActionMenuItem): void {
    const a = row['_source'] as SalaryAdvance;
    switch (item.id) {
      case 'view': this.openDetail(a); break;
    }
  }

  /** Menu ⋮ d'une retenue : seulement tant qu'elle est prévue (PLANNED). */
  private deductionMenu(r: DeductionRow): ActionMenuItem[] {
    if (r.status !== 'PLANNED') return [];
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'deducted', icon: 'task_alt',  label: t('PAYROLL.SALARY_ADVANCES.ACTIONS.DEDUCTED') },
      { id: 'skip',     icon: 'redo',      label: t('PAYROLL.SALARY_ADVANCES.ACTIONS.SKIP') },
      { id: 'waive',    icon: 'money_off', label: t('PAYROLL.SALARY_ADVANCES.ACTIONS.WAIVE') },
    ];
  }

  onDeductionMenu(row: TableRow, item: ActionMenuItem): void {
    const r = row['_source'] as DeductionRow;
    switch (item.id) {
      case 'deducted': this.markDeducted([r.installmentId]); break;
      case 'skip':     this.openNote(r, 'skip'); break;
      case 'waive':    this.openNote(r, 'waive'); break;
    }
  }

  /** Menu ⋮ du suivi : Détail. */
  private followupMenu(): ActionMenuItem[] {
    return [{ id: 'view', icon: 'visibility', label: this.translate.instant('PAYROLL.SALARY_ADVANCES.ACTIONS.VIEW') }];
  }

  onFollowupMenu(row: TableRow, item: ActionMenuItem): void {
    if (item.id === 'view') this.openDetail(row['_source'] as SalaryAdvance);
  }

  /**
   * « 400 TND · 1/3 » pour une échéance dans la période, « 800 TND · 1-2/3 » pour plusieurs
   * (somme), « — » si l'échéancier n'a rien sur la période.
   */
  private repaymentCell(a: SalaryAdvance): string {
    const lines = this.linesInPeriod(a);
    if (!lines.length) return '—';
    const total = lines.reduce((s, l) => s + l.amount, 0);
    const seqs = lines.length === 1 ? `${lines[0].seq}` : `${lines[0].seq}-${lines[lines.length - 1].seq}`;
    return `${this.money(total, a.currency, lines[0].dueMonth)} · ${seqs}/${a.installments}`;
  }

  readonly followupRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const status = this.picks('followup', 'status');
    const currency = this.picks('followup', 'currency');
    const [from, to] = this.range('followup', 'disbursed');
    const method = this.picks('followup', 'method');
    const [reqFrom, reqTo] = this.range('followup', 'requested');
    const outstandingOnly = this.filters().followup['outstanding'] === true;
    return this.all()
      .filter(a => this.matches(a.employeeName)
        && (status.length === 0 || status.includes(a.status))
        && (currency.length === 0 || currency.includes(a.currency))
        && inRange(a.disbursedOn, from, to)
        && (method.length === 0 || method.includes(a.disbursementMethod ?? ''))
        && inRange(a.createdAt, reqFrom, reqTo)
        && (!outstandingOnly || (a.outstandingAmount ?? 0) > 0))
      .map(a => ({ ...this.advanceRow(a), _menu: this.followupMenu() }));
  });

  readonly deductionColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as DeductionRow;
    return [
      { key: 'employee',    label: t('PAYROLL.SALARY_ADVANCES.COL.EMPLOYEE'), type: 'avatar', sortable: true },
      { key: 'position',    label: t('PAYROLL.SALARY_ADVANCES.COL.POSITION'), sortable: true,
        sortAccessor: row => src(row).seq },
      { key: 'outstanding', label: t('PAYROLL.SALARY_ADVANCES.COL.OUTSTANDING'), sortable: true,
        sortAccessor: row => src(row).outstandingAmount },
      { key: 'status',      label: t('PAYROLL.SALARY_ADVANCES.COL.STATUS'), type: 'badge', sortable: true },
      { key: 'amount',      label: t('PAYROLL.SALARY_ADVANCES.COL.AMOUNT'), align: 'right', sortable: true,
        sortAccessor: row => src(row).amount },
      rowMenuColumn(),
    ];
  });

  readonly deductionRows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant(k, p);
    const q = this.search().trim().toLowerCase();
    const status = this.picks('deductions', 'status');
    const currency = this.picks('deductions', 'currency');
    const noMatricule = this.filters().deductions['noMatricule'] === true;
    const employee = this.picks('deductions', 'employee');
    const firstOnly = this.filters().deductions['firstInstallment'] === true;
    const lastOnly = this.filters().deductions['lastInstallment'] === true;
    return this.deductions()
      .filter(r => (!q || (r.employeeName ?? '').toLowerCase().includes(q) || (r.payrollMatricule ?? '').toLowerCase().includes(q))
        && (status.length === 0 || status.includes(r.status))
        && (currency.length === 0 || currency.includes(r.currency))
        && (!noMatricule || !r.payrollMatricule)
        && (employee.length === 0 || employee.includes(r.employeeName ?? ''))
        && (!firstOnly || r.seq === 1)
        && (!lastOnly || r.seq === r.installmentsTotal))
      .map(r => ({
        id: r.installmentId,
        employee: {
          name: r.employeeName ?? '—', initials: initials(r.employeeName),
          // The key the payroll software matches on.
          subtitle: r.payrollMatricule
            ? t('PAYROLL.SALARY_ADVANCES.MATRICULE', { value: r.payrollMatricule })
            : t('PAYROLL.SALARY_ADVANCES.NO_MATRICULE'),
        },
        position: `${r.seq}/${r.installmentsTotal}`,
        outstanding: this.money(r.outstandingAmount, r.currency, r.month),
        status: {
          label: t(`PAYROLL.SALARY_ADVANCES.INSTALLMENT.${r.status}`),
          options: { variant: INSTALLMENT_VARIANT[r.status] ?? 'neutral', size: 'sm', dot: true },
        } satisfies BadgeCell,
        amount: this.money(r.amount, r.currency, r.month),
        _source: r,
        _menu: this.deductionMenu(r),
      }));
  });

  /** Outils de tableau communs (`tableTools`), comme sur `/finance/affaires`. */
  private config(loading: boolean, emptyKey: string, header = false): TableConfig {
    this.translate.currentLang();
    return {
      showHeader: header, hoverable: false, loading, skeletonRows: 6, emptyMessage: this.translate.instant(emptyKey),
      ...tableTools(this.translate),
    };
  }

  readonly payoutConfig    = computed(() => this.config(this.loading(), 'PAYROLL.SALARY_ADVANCES.EMPTY.PAYOUT'));
  readonly followupConfig  = computed(() => this.config(this.loading(), 'PAYROLL.SALARY_ADVANCES.EMPTY.FOLLOWUP'));
  readonly deductionConfig = computed(() => this.config(this.deductionsLoading(), 'PAYROLL.SALARY_ADVANCES.EMPTY.DEDUCTIONS', true));

  // ── Actions ──────────────────────────────────────────────────────────────
  /** Lien « Règles des avances » de l'en-tête : seulement pour qui peut ouvrir l'administration
   *  (même code que la route /payroll/admin) — les règles ne se modifient plus qu'à cet endroit. */
  readonly canOpenRules = computed(() => this.userStore.hasPermission('PAYROLL_VIEW_PARAMSET'));

  // ── Guide (« Aide & guides ») ─────────────────────────────────────────────

  /** Sans le droit d'ouvrir l'administration, pas de bouton « Règles des avances » à montrer. */
  readonly guideSteps = computed(() =>
    GUIDE_STEPS.filter(s => s.target !== 'adv-rules' || this.canOpenRules()));

  /** L'onglet de l'utilisateur, rendu à la fermeture du guide (qui ouvre ceux qu'il explique). */
  private tabBeforeGuide: TabKey | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab as TabKey);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide);
    this.tabBeforeGuide = null;
  }

  openRules(): void {
    this.router.navigate(['/payroll/admin'], { queryParams: { tab: 'advance-rules' } });
  }

  /** Onglet ouvert dans la fenêtre « Consulter » : le détail de l'avance, ou l'historique du dossier. */
  readonly detailTab = signal<'detail' | 'history'>('detail');
  readonly detailTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const steps = this.selected()?.history?.length ?? 0;
    return [
      { id: 'detail',  label: this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.TAB_DETAIL'),  icon: 'info' },
      { id: 'history', label: this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.TAB_HISTORY'), icon: 'history',
        ...(steps ? { count: steps } : {}) },
    ];
  });

  openDetail(a: SalaryAdvance): void {
    this.svc.get(a.id).pipe(catchError(() => of(a))).subscribe(full => {
      this.detailTab.set('detail');
      this.selected.set(full);
      this.modal.open({
        resizable: true,
        maximizable: true,
        minWidth: '360px',
        minHeight: '260px',
        title: full.employeeName ?? `AVS-${full.id}`,
        subtitle: `AVS-${full.id} · ${this.money(full.amount, full.currency, this.advanceMonth(full))}`,
        icon: 'payments',
        body: this.detailTpl,
        size: 'md',
        buttons: [{ label: this.translate.instant('PAYROLL.SALARY_ADVANCES.CLOSE'), variant: 'secondary', action: r => r.close() }],
      });
    });
  }

  /**
   * The payout waits for the signed debt contract where the country requires it (V39) — the
   * server refuses it too; the button says why instead of failing on click.
   */
  // ── Pop-up de détail ─────────────────────────────────────────────────────
  advanceVariant(status: AdvanceStatus): BadgeVariant { return ADVANCE_VARIANT[status] ?? 'neutral'; }
  installmentVariant(status: InstallmentStatus): BadgeVariant { return INSTALLMENT_VARIANT[status] ?? 'neutral'; }

  /** Avancement de l'échéancier : lignes réglées (retenues ou abandonnées) sur le total. */
  scheduleProgress(a: SalaryAdvance): { done: number; total: number; pct: number } {
    const total = a.schedule.length;
    const done = a.schedule.filter(l => l.status === 'DEDUCTED' || l.status === 'WAIVED').length;
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  payoutBlocked(a: SalaryAdvance): boolean {
    return a.requireSignedContract && a.contractStatus !== 'SIGNED';
  }

  /** The generated contract, or the signed scan — opened in a new tab. */
  openContract(a: SalaryAdvance, signed: boolean): void {
    this.svc.contract(a.id, signed).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: err => this.error.set(this.message(err)),
    });
  }

  openPayout(a: SalaryAdvance): void {
    if (this.payoutBlocked(a)) return;
    this.selected.set(a);
    this.method.set('VIREMENT');
    this.reference.set('');
    // The DAF's date d'effet is the planned payout date; payroll records the real one.
    this.paidOn.set(a.effectiveDate ?? todayIso());
    this.note.set('');
    this.modalError.set(null);
    const t = (k: string) => this.translate.instant(k);
    this.modalRef = this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: t('PAYROLL.SALARY_ADVANCES.PAYOUT.TITLE'),
      icon: 'account_balance',
      body: this.payoutTpl,
      size: 'md',
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYROLL.SALARY_ADVANCES.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('PAYROLL.SALARY_ADVANCES.PAYOUT.CONFIRM'), variant: 'primary', action: () => this.submitPayout() },
      ],
    });
  }

  /** Guarded here too: a ModalButton has no reactive `disabled`. */
  private submitPayout(): void {
    const a = this.selected();
    if (!a) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.paidOn())) {
      this.modalError.set(this.translate.instant('PAYROLL.SALARY_ADVANCES.PAYOUT.DATE_REQUIRED'));
      return;
    }
    this.svc.disburse(a.id, {
      method: this.method(), reference: this.reference().trim() || null,
      disbursedOn: this.paidOn(), notes: this.note().trim() || null,
    }).subscribe({
      next: () => { this.modalRef?.close(); this.load(); this.loadDeductions(this.month()); },
      error: err => this.modalError.set(this.message(err)),
    });
  }

  onMethodChange(values: string[]): void {
    const v = values[0] as DisbursementMethod | undefined;
    if (v && DISBURSEMENT_METHODS.includes(v)) this.method.set(v);
  }

  // ── Export « À verser » sur une période ──────────────────────────────────
  readonly exportingPayout = signal(false);
  /**
   * Période exportée, en mois (« 2026-12 ») : celle du filtre « Période de remboursement »
   * (calendrier — décembre choisi → décembre exporté), sinon le mois en cours.
   */
  readonly payoutPeriod = computed<{ from: string; to: string }>(() => {
    const [from, to] = this.range('payout', 'repayPeriod');
    if (!from) return { from: this.currentMonth, to: this.currentMonth };
    return { from: from.slice(0, 7), to: (to ?? from).slice(0, 7) };
  });
  /** « décembre 2026 », ou « novembre 2026 – janvier 2027 » sur plusieurs mois. */
  readonly payoutPeriodLabel = computed(() => {
    const { from, to } = this.payoutPeriod();
    return from === to ? this.monthName(from) : `${this.monthName(from)} – ${this.monthName(to)}`;
  });
  /** Avances affichées (recherche + filtres) qui ont un remboursement dans la période. */
  readonly payoutExportIds = computed(() =>
    this.payoutRows()
      .map(r => r['_source'] as SalaryAdvance)
      .filter(a => this.repaymentIn(a) != null)
      .map(a => a.id));

  /** Échéances de l'avance tombant dans la période, d'après son échéancier. */
  private linesInPeriod(a: SalaryAdvance) {
    const { from, to } = this.payoutPeriod();
    return a.schedule
      .filter(l => { const m = (l.dueMonth ?? '').slice(0, 7); return !!m && m >= from && m <= to; })
      .sort((x, y) => x.seq - y.seq);
  }

  /** Total des remboursements de l'avance sur la période, `null` si aucun. */
  private repaymentIn(a: SalaryAdvance): number | null {
    const lines = this.linesInPeriod(a);
    return lines.length ? lines.reduce((s, l) => s + l.amount, 0) : null;
  }

  exportPayout(): void {
    const { from, to } = this.payoutPeriod();
    const ids = this.payoutExportIds();
    if (!ids.length) return;
    this.exportingPayout.set(true);
    this.svc.exportToDisburse(from, to, ids).subscribe({
      next: blob => {
        this.exportingPayout.set(false);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = `avances-a-verser-${from === to ? from : from + '_' + to}.xlsx`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: err => { this.exportingPayout.set(false); this.error.set(this.message(err)); },
    });
  }

  // ── Excel des onglets Retenues et Suivi (lignes affichées) ───────────────
  readonly exportingXlsx = signal<'deductions' | 'followup' | null>(null);

  /** Retenues du mois affichées : une ligne par mensualité. */
  exportDeductionsXlsx(): void {
    const t = (k: string) => this.translate.instant(k);
    const rows = this.deductionRows().map(r => r['_source'] as DeductionRow).map(r => [
      r.payrollMatricule, r.employeeName, r.month, `${r.seq}/${r.installmentsTotal}`,
      r.amount, r.currency, r.outstandingAmount,
      t(`PAYROLL.SALARY_ADVANCES.INSTALLMENT.${r.status}`), r.salaryAdvanceId,
    ]);
    this.downloadXlsx('deductions', `retenues-avances-${this.month()}`, t('PAYROLL.SALARY_ADVANCES.XLSX.SHEET_DEDUCTIONS'), [
      t('PAYROLL.SALARY_ADVANCES.XLSX.MATRICULE'), t('PAYROLL.SALARY_ADVANCES.COL.EMPLOYEE'), t('PAYROLL.SALARY_ADVANCES.XLSX.MONTH'),
      t('PAYROLL.SALARY_ADVANCES.COL.POSITION'), t('PAYROLL.SALARY_ADVANCES.COL.AMOUNT'), t('PAYROLL.SALARY_ADVANCES.XLSX.CURRENCY'),
      t('PAYROLL.SALARY_ADVANCES.COL.OUTSTANDING'), t('PAYROLL.SALARY_ADVANCES.COL.STATUS'), t('PAYROLL.SALARY_ADVANCES.XLSX.ADVANCE'),
    ], rows, [4, 6]);
  }

  /** Avances du suivi affichées : une ligne par avance. */
  exportFollowupXlsx(): void {
    const t = (k: string) => this.translate.instant(k);
    const day = (iso: string | null) => (iso ?? '').slice(0, 10) || null;
    const rows = this.followupRows().map(r => r['_source'] as SalaryAdvance).map(a => [
      a.employeeName, this.paysName(a.paysId), t(`PAYROLL.SALARY_ADVANCES.STATUS.${a.status}`),
      a.amount, a.currency, a.monthlyAmount, a.installments, a.firstDeductionMonth, a.lastDeductionMonth,
      a.outstandingAmount, day(a.disbursedOn),
      a.disbursementMethod ? t(`PAYROLL.SALARY_ADVANCES.METHOD.${a.disbursementMethod}`) : null,
      a.disbursementReference, day(a.createdAt), a.id,
    ]);
    this.downloadXlsx('followup', `suivi-avances-${new Date().toISOString().slice(0, 10)}`, t('PAYROLL.SALARY_ADVANCES.XLSX.SHEET_FOLLOWUP'), [
      t('PAYROLL.SALARY_ADVANCES.COL.EMPLOYEE'), t('PAYROLL.SALARY_ADVANCES.XLSX.COUNTRY'), t('PAYROLL.SALARY_ADVANCES.COL.STATUS'),
      t('PAYROLL.SALARY_ADVANCES.COL.AMOUNT'), t('PAYROLL.SALARY_ADVANCES.XLSX.CURRENCY'), t('PAYROLL.SALARY_ADVANCES.XLSX.MONTHLY'),
      t('PAYROLL.SALARY_ADVANCES.XLSX.INSTALLMENTS'), t('PAYROLL.SALARY_ADVANCES.XLSX.FIRST'), t('PAYROLL.SALARY_ADVANCES.XLSX.LAST'),
      t('PAYROLL.SALARY_ADVANCES.COL.OUTSTANDING'), t('PAYROLL.SALARY_ADVANCES.XLSX.DISBURSED_ON'), t('PAYROLL.SALARY_ADVANCES.XLSX.METHOD'),
      t('PAYROLL.SALARY_ADVANCES.XLSX.REFERENCE'), t('PAYROLL.SALARY_ADVANCES.XLSX.REQUESTED_ON'), t('PAYROLL.SALARY_ADVANCES.XLSX.ADVANCE'),
    ], rows, [3, 5, 9]);
  }

  private downloadXlsx(kind: 'deductions' | 'followup', fileName: string, sheetName: string,
                       headers: string[], rows: (string | number | null)[][], decimalColumns: number[]): void {
    if (!rows.length || this.exportingXlsx()) return;
    this.exportingXlsx.set(kind);
    this.svc.exportTable({ fileName, sheetName, headers, rows, decimalColumns }).subscribe({
      next: blob => {
        this.exportingXlsx.set(null);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = `${fileName}.xlsx`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: err => { this.exportingXlsx.set(null); this.error.set(this.message(err)); },
    });
  }

  exportCsv(): void {
    this.exporting.set(true);
    const month = this.month();
    this.svc.exportDeductions(month).subscribe({
      next: blob => {
        this.exporting.set(false);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = `retenues-avances-${month}.csv`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: err => { this.exporting.set(false); this.error.set(this.message(err)); },
    });
  }

  markDeducted(ids: number[], bulk = false): void {
    if (!ids.length) return;
    if (bulk) this.bulkBusy.set(true);
    this.svc.markDeducted(ids).subscribe({
      next: () => { this.bulkBusy.set(false); this.loadDeductions(this.month()); this.load(); },
      error: err => { this.bulkBusy.set(false); this.error.set(this.message(err)); },
    });
  }

  markAllDeducted(): void {
    this.markDeducted(this.planned().map(r => r.installmentId), true);
  }

  openNote(row: DeductionRow, kind: 'skip' | 'waive'): void {
    this.noteRow.set(row);
    this.noteKind.set(kind);
    this.note.set('');
    this.modalError.set(null);
    const t = (k: string) => this.translate.instant(k);
    this.modalRef = this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: t(kind === 'skip' ? 'PAYROLL.SALARY_ADVANCES.ACTIONS.SKIP' : 'PAYROLL.SALARY_ADVANCES.ACTIONS.WAIVE'),
      body: this.noteTpl,
      size: 'md',
      closeOnBackdrop: false,
      buttons: [
        { label: t('PAYROLL.SALARY_ADVANCES.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('PAYROLL.SALARY_ADVANCES.CONFIRM'), variant: 'primary', action: () => this.submitNote() },
      ],
    });
  }

  private submitNote(): void {
    const row = this.noteRow();
    if (!row) return;
    const note = this.note().trim();
    if (!note) { this.modalError.set(this.translate.instant('PAYROLL.SALARY_ADVANCES.REASON_REQUIRED')); return; }
    const call$ = this.noteKind() === 'skip' ? this.svc.skip([row.installmentId], note) : this.svc.waive([row.installmentId], note);
    call$.subscribe({
      next: () => { this.modalRef?.close(); this.loadDeductions(this.month()); this.load(); },
      error: err => this.modalError.set(this.message(err)),
    });
  }

  // ── Display ──────────────────────────────────────────────────────────────
  /** Montant dans la devise choisie dans le shell — taux mensuel de la finance du mois `month`
   *  (« 2026-03 » : mois de paie de l'échéance, comme le serveur qui convertit chaque retenue à
   *  son mois de paie ; absent = mois en cours), « ≈ » si ce taux est provisoire ; dans sa
   *  propre devise quand rien n'est choisi ou qu'un taux manque. */
  money(value: number | null | undefined, currency: string | null, month?: string | null): string {
    if (value === null || value === undefined) return '—';
    return this.fx.approxPrefix(currency, month)
      + this.rawMoney(this.fx.convert(value, currency, month), this.fx.target(currency, month));
  }

  /** Un montant ramené dans la devise d'affichage au taux de `month`, pour les totaux
   *  (`sumByCurrency`) : une seule ligne quand toutes les devises se convertissent. */
  private toDisplay(amount: number, currency: string, month?: string | null): DisplayAmount {
    return {
      amount: this.fx.convert(amount, currency, month),
      currency: this.fx.target(currency, month) ?? currency,
      approximate: this.fx.isApproximate(currency, month),
    };
  }

  /** L'encours d'une avance découpé par échéance restante (PLANNED), chaque morceau converti au
   *  mois où il sera retenu. Si l'échéancier ne retombe pas sur l'encours (liste incomplète),
   *  l'encours entier part au mois en cours. */
  private outstandingParts(a: SalaryAdvance): DisplayAmount[] {
    const outstanding = a.outstandingAmount ?? 0;
    const remaining = (a.schedule ?? []).filter(l => l.status === 'PLANNED');
    const sum = remaining.reduce((acc, l) => acc + l.amount, 0);
    return remaining.length && Math.abs(sum - outstanding) < 0.01
      ? remaining.map(l => this.toDisplay(l.amount, a.currency, l.dueMonth))
      : [this.toDisplay(outstanding, a.currency)];
  }

  /** Mois du montant accordé : date d'effet (versement), à défaut date de disponibilité demandée ; sinon mois en cours. */
  advanceMonth(a: SalaryAdvance): string | null {
    return (a.effectiveDate ?? a.requestedAvailabilityDate)?.slice(0, 7) ?? null;
  }

  /** L'encours d'une avance tel qu'affiché : somme des échéances restantes, chacune à son mois. */
  outstandingMoney(a: SalaryAdvance): string {
    if (a.outstandingAmount === null || a.outstandingAmount === undefined) return '—';
    return sumByCurrency(this.outstandingParts(a), this.locale());
  }

  /** Montant tel quel, dans la devise réelle de l'avance — pour les fenêtres qui déclenchent
   *  un mouvement d'argent (verser, reporter ou abandonner une retenue). */
  rawMoney(value: number | null | undefined, currency: string | null): string {
    if (value === null || value === undefined) return '—';
    const formatted = new Intl.NumberFormat(this.locale(), { minimumFractionDigits: 0, maximumFractionDigits: 3 }).format(value);
    return currency ? `${formatted} ${currency}` : formatted;
  }

  monthName(ym: string | null): string {
    return monthLabel(ym, this.locale());
  }

  // ── Activité du dossier (détail « Consulter ») ─────────────────────────

  readonly advanceBadges = { DEMANDE: 'primary', DECISION: 'info', REMBOURSEMENT: 'teal', SUIVI: 'neutral', ANNULATION: 'danger' } as const;
  readonly advanceOrder  = ['DEMANDE', 'DECISION', 'REMBOURSEMENT', 'SUIVI', 'ANNULATION'];
  readonly noExport = (): Observable<Blob> => EMPTY;

  /** Les étapes du dossier au format du fil : qui, quand, le passage de statut, la note. */
  readonly advanceFeed = computed<HistoryEntry[]>(() => {
    this.translate.currentLang();
    return (this.selected()?.history ?? []).map((h, i) => {
      const area = !h.fromStatus ? 'DEMANDE'
        : h.fromStatus === h.toStatus ? 'SUIVI'
        : /CANCEL/.test(h.toStatus) ? 'ANNULATION'
        : /REPAY|REPAID/.test(h.toStatus) ? 'REMBOURSEMENT' : 'DECISION';
      return {
        id: 'H-' + i,
        category: area,
        eventType: h.fromStatus === h.toStatus ? 'UPDATED' : h.toStatus,
        eventLabel: this.historyTitle(h),
        performedAt: h.createdAt,
        userId: null,
        userName: h.actorName || this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.SYSTEM'),
        reference: null,
        comment: h.notes,
        changes: [],
      };
    });
  });

  /** Titre d'une étape : la demande, un changement de statut, ou une action dans un statut. */
  historyTitle(h: AdvanceHistoryEntry): string {
    const status = (code: string) => this.translate.instant('PAYROLL.SALARY_ADVANCES.STATUS.' + code);
    if (!h.fromStatus) {
      return this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.CREATED', { status: status(h.toStatus) });
    }
    if (h.fromStatus !== h.toStatus) {
      return this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.MOVED',
        { from: status(h.fromStatus), to: status(h.toStatus) });
    }
    return this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.UPDATED');
  }

  /** « Auteur · date heure » — sans auteur, l'étape vient d'un traitement automatique. */
  historyMeta(h: AdvanceHistoryEntry): string {
    const who = h.actorName || this.translate.instant('PAYROLL.SALARY_ADVANCES.HISTORY.SYSTEM');
    const when = h.createdAt
      ? new Date(h.createdAt).toLocaleString(this.locale(),
          { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '—';
    return `${who} · ${when}`;
  }

  /** Statuts qui ferment ou refusent le dossier : point rouge dans la frise. */
  historyIsEnd(h: AdvanceHistoryEntry): boolean {
    return h.fromStatus !== h.toStatus && /REJECT|CANCEL/.test(h.toStatus);
  }

  private message(err: unknown): string {
    const body = (err as { error?: { detail?: string; message?: string } } | null)?.error;
    return body?.detail || body?.message || this.translate.instant('PAYROLL.SALARY_ADVANCES.ERROR');
  }
}

function currentYearMonth(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(ym: string | null, locale: string): string {
  if (!ym) return '—';
  const [y, m] = ym.slice(0, 7).split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

function todayIso(): string {
  return isoDay(new Date());
}

function distinct<T>(values: T[]): T[] {
  return [...new Set(values)].sort();
}

/**
 * An applied filter back in the panel's own shape: a select holds a `string[]` (it emits a
 * scalar), a multiselect a `string[]` (an older scalar memory becomes one value), anything
 * else is stored as emitted.
 */
function toSeed(fields: FilterField[], applied: FilterResult): FilterResult {
  const seed: FilterResult = {};
  for (const f of fields) {
    const v = applied[f.name];
    if (v === undefined) continue;
    const type = f.type ?? 'select';
    seed[f.name] = type === 'select' ? (v ? [String(Array.isArray(v) ? v[0] : v)] : [])
      : type === 'multiselect' ? (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).filter(x => x != null && x !== '').map(String)
      : v;
  }
  return seed;
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whether an ISO timestamp's day falls in [from, to]. No bound → no constraint; no date → out once bounded. */
function inRange(iso: string | null, from: string | null, to: string | null): boolean {
  if (!from && !to) return true;
  if (!iso) return false;
  const day = iso.slice(0, 10);
  return (!from || day >= from) && (!to || day <= to);
}

function initials(name: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/);
  const from = (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
  return from ? from.toUpperCase() : '—';
}

/** Montant converti pour l'affichage ; `approximate` = taux provisoire de son mois (« ≈ »). */
interface DisplayAmount { amount: number; currency: string; approximate?: boolean; }

/** Totaux par devise ; « ≈ » devant une devise dès qu'un de ses montants est au taux provisoire. */
function sumByCurrency(items: DisplayAmount[], locale: string): string {
  if (!items.length) return '0';
  const totals = new Map<string, { value: number; approx: boolean }>();
  items.forEach(i => {
    const cur = totals.get(i.currency) ?? { value: 0, approx: false };
    totals.set(i.currency, { value: cur.value + i.amount, approx: cur.approx || !!i.approximate });
  });
  return [...totals.entries()]
    .map(([c, t]) => `${t.approx ? '≈ ' : ''}${new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(t.value)} ${c}`)
    .join(' · ');
}

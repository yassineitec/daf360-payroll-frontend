import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { rememberPageState } from '../../core/page-state';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent,
  DafCellDirective,
  DataTableComponent,
  EntityCardComponent,
  MetricCardComponent,
  ModalService,
  PageComponent,
  PageHeaderComponent,
  SearchToolbarComponent,
  type BadgeCell,
  type EntityCardAction,
  type EntityCardOptions,
  type FilterField,
  type FilterResult,
  type MetricCardOptions,
  type MetricDelta,
  type SearchToolbarFilterConfig,
  type TableAction,
  type TableColumn,
  type TableConfig,
  type TableRow,
  type ToolbarToggleOption,
} from '@khalilrebhiitec/daf360';
import { PaysNamesService } from '../../core/pays-names.service';
import { PayrollApiService, PaysDto } from '../../core/payroll-api.service';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { monthKey } from '../../core/currency.service';
import { dayRange, distinctSorted, inDayRange, pickValue, rangeSeed } from '../../shared/filter-utils';
import { searchTableRows, tableTools } from '../../shared/table-tools';
import { MONTH_KEYS, PayslipHistoryEntry, PayslipHistoryStore, canDeleteBatch, isCurrent, isDeleted, isReplaced, batchAmounts, batchCounts, formatPayslipAmount, periodKey } from './payslip-history';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { inHeaderPays, injectHeaderPays } from '../../core/header-pays';
import { NotificationService } from '../../core/notification.service';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const guideStep = (page: string, key: string, icon: string, target?: string): GuideStep => ({
  icon, titleKey: `GUIDE.${page}.${key}_TITLE`, textKey: `GUIDE.${page}.${key}_TEXT`, target,
});
const GUIDE_STEPS: GuideStep[] = [
  guideStep('PAYSLIPS', 'WELCOME', 'folder_shared', 'ps-list-header'),
  guideStep('PAYSLIPS', 'NEW',     'add',           'ps-list-new'),
  guideStep('PAYSLIPS', 'KPIS',    'monitoring',    'ps-list-kpis'),
  guideStep('PAYSLIPS', 'TOOLBAR', 'filter_list',   'ps-list-toolbar'),
  guideStep('PAYSLIPS', 'RESULTS', 'table_rows',    'ps-list-results'),
];

type StatusFilter = 'ALL' | 'SUCCESS' | 'PARTIAL';
/** Versions de lot cochées (multi-sélection) ; aucune = lots en cours (défaut). */
type VersionFilter = 'CURRENT' | 'REPLACED' | 'DELETED';
const VERSIONS: VersionFilter[] = ['CURRENT', 'REPLACED', 'DELETED'];
/** Versions cochées ; accepte aussi l'ancienne mémoire scalaire (`'CURRENT'` = défaut, `'ALL'` = toutes). */
function versionsOf(v: unknown): VersionFilter[] {
  if (v === 'ALL') return [...VERSIONS];
  if (v === 'CURRENT' || v == null || v === '') return [];
  return (Array.isArray(v) ? v : [v]).filter((x): x is VersionFilter => VERSIONS.includes(x as VersionFilter));
}

/**
 * `/payroll/payslips` — historique des lots de fiches de paie distribués, même squelette
 * que la liste du simulateur : en-tête avec l'action « Distribuer des fiches de paie »
 * (teal), 4 KPI, barre de recherche + filtres + bascule cartes / tableau, puis les lots.
 * Un clic sur un lot rouvre son rapport (`/payroll/payslips/:id`).
 *
 * Les lots viennent de {@link PayslipHistoryStore} (base payroll, 500 derniers) : tout est
 * filtré et trié localement — pas de pagination.
 */
@Component({
  selector: 'app-payslip-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet, TranslatePipe,
    ButtonComponent, DafCellDirective, DataTableComponent, EntityCardComponent, MetricCardComponent,
    PageComponent, PageHeaderComponent, SearchToolbarComponent, PageGuideComponent, RowActionsMenuComponent,
  ],
  templateUrl: './payslip-list.component.html',
  styleUrl: './payslip-batch.component.scss',
})
export class PayslipListComponent implements OnInit {
  readonly guideSteps = GUIDE_STEPS;
  /** Liste sans daf-page ni titre (pour l'insérer dans une autre page) ; non utilisé aujourd'hui. */
  readonly embedded = input(false);
  private readonly router    = inject(Router);
  private readonly store     = inject(PayslipHistoryStore);
  private readonly paysNames = inject(PaysNamesService);
  private readonly modalService = inject(ModalService);
  private readonly notification = inject(NotificationService);
  protected readonly translate = inject(TranslateService);

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  private numberLocale(): string {
    return this.translate.currentLang() === 'en' ? 'en-US' : 'fr-FR';
  }

  readonly history = this.store.entries;
  /** Lots en cours : un par pays et par mois (les lots remplacés ou supprimés n'entrent pas dans les KPI). */
  private readonly current = computed(() => this.history().filter(isCurrent));
  /** Squelette seulement au premier chargement : un retour sur la liste garde les lots affichés. */
  readonly loading = computed(() => this.store.loading() && !this.history().length);

  ngOnInit(): void {
    this.store.load().subscribe();
    this.payrollApi.listPays().subscribe({ next: list => this.paysList.set(list), error: () => {} });
  }

  // ── Devise d'affichage : sélecteur « Devise » du shell, comme le détail d'un lot ──
  // Chaque lot est converti au taux mensuel finance de SON mois de paie ; sans taux, ses
  // montants restent dans la devise de ses fiches.
  private readonly payrollApi = inject(PayrollApiService);
  private readonly fx         = inject(PayrollFxDisplayService);
  private readonly paysList   = signal<PaysDto[]>([]);

  /** Devise réelle des fiches d'un lot (Tunisie → TND, Égypte → EGP, sinon devise du pays). */
  private sourceCurrency(h: PayslipHistoryEntry): string | null {
    const devise = this.paysList().find(p => p.id === h.paysId)?.devise?.trim().toUpperCase();
    return this.fx.realCurrency(h.paysId, devise && /^[A-Z]{3}$/.test(devise) ? devise : null);
  }

  private periodLabel(year: number, month: number): string {
    return `${this.t(`PAYROLL.PAYSLIPS.MONTHS.${MONTH_KEYS[month - 1]}`)} ${year}`;
  }

  private paysName(h: PayslipHistoryEntry): string {
    return this.paysNames.name(h.paysId, h.paysLabel || h.paysIso);
  }

  /** Dernier lot de chaque pays + mois — l'historique est déjà du plus récent au plus
   *  ancien. Les KPI « à corriger » ne comptent que lui : relancer un mois corrigé ne
   *  doit pas laisser traîner les anomalies du lot précédent. */
  private readonly latestPerPeriod = computed(() => {
    const seen = new Set<string>();
    return this.current().filter(h => {
      const key = `${h.paysId}|${periodKey(h.periodYear, h.periodMonth)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

  // ── KPI ────────────────────────────────────────────────────────────────────
  readonly kpiBatches = computed(() => String(this.current().length));
  readonly kpiBatchesOptions = computed((): MetricCardOptions => ({
    icon: 'inventory_2', iconBg: 'bg-primary/10', iconColor: 'text-primary',
    help: this.t('PAYROLL.PAYSLIPS.LIST.KPI.BATCHES_HELP'),
    // Dernière tuile de la rangée : l'aide s'ouvre vers le haut (pas de débordement).
    helpPlacement: 'top',
  }));

  private readonly filedTotals = computed(() => this.latestPerPeriod().reduce(
    (acc, h) => { const c = batchCounts(h.result); return { filed: acc.filed + c.filed, toFix: acc.toFix + c.toFix, total: acc.total + c.total }; },
    { filed: 0, toFix: 0, total: 0 }));

  readonly kpiFiled = computed(() => String(this.filedTotals().filed));
  /** « sur 41 pages · 66 % » — la proportion distribuée, sans calcul à faire. */
  readonly kpiFiledDelta = computed((): MetricDelta | null => {
    const { filed, total } = this.filedTotals();
    if (!total) return null;
    const pct = new Intl.NumberFormat(this.numberLocale(), { maximumFractionDigits: 0 }).format(filed / total * 100);
    return { value: this.t('PAYROLL.PAYSLIPS.LIST.KPI.FILED_DELTA', { total, pct }), direction: 'neutral' };
  });
  readonly kpiFiledOptions = computed((): MetricCardOptions => ({
    icon: 'cloud_done', iconBg: 'bg-secondary/10', iconColor: 'text-secondary', valueColor: 'text-secondary',
    help: this.t('PAYROLL.PAYSLIPS.LIST.KPI.FILED_HELP'),
  }));

  readonly kpiToFix = computed(() => String(this.filedTotals().toFix));
  readonly kpiToFixDelta = computed((): MetricDelta | null => {
    const n = this.latestPerPeriod().filter(h => batchCounts(h.result).toFix > 0).length;
    return n ? { value: this.t('PAYROLL.PAYSLIPS.LIST.KPI.TO_FIX_DELTA', { count: n }), direction: 'neutral' } : null;
  });
  readonly kpiToFixOptions = computed((): MetricCardOptions => {
    const n = this.filedTotals().toFix;
    return {
      icon: n ? 'warning' : 'task_alt',
      iconColor: n ? 'text-warning' : 'text-success',
      iconBg: n ? 'bg-warning/10' : 'bg-success/10',
      valueColor: n ? 'text-warning' : undefined,
      help: this.t('PAYROLL.PAYSLIPS.LIST.KPI.TO_FIX_HELP'),
    };
  });

  private readonly lastPeriod = computed(() => {
    const sorted = [...this.current()].sort((a, b) =>
      periodKey(b.periodYear, b.periodMonth).localeCompare(periodKey(a.periodYear, a.periodMonth)));
    return sorted[0] ?? null;
  });
  readonly kpiLastPeriod = computed(() => {
    const h = this.lastPeriod();
    return h ? this.periodLabel(h.periodYear, h.periodMonth) : '—';
  });
  readonly kpiLastPeriodDelta = computed((): MetricDelta | null => {
    const h = this.lastPeriod();
    return h ? { value: this.paysName(h), direction: 'neutral' } : null;
  });
  readonly kpiLastPeriodOptions = computed((): MetricCardOptions => ({
    icon: 'event', iconBg: 'bg-tertiary/10', iconColor: 'text-tertiary',
    help: this.t('PAYROLL.PAYSLIPS.LIST.KPI.LAST_PERIOD_HELP'),
  }));

  // ── Recherche, filtres, vue ────────────────────────────────────────────────
  readonly search          = signal('');
  readonly statusFilter    = signal<StatusFilter>('ALL');
  /**
   * Les drapeaux de la barre (`179,53`) ; undefined = « Tous les pays ». Le champ « Pays »
   * du panneau est retiré : les lots sont filtrés ici, sur tous les pays cochés.
   */
  readonly paysFilter      = injectHeaderPays();
  /** Période au format `YYYY-MM`. */
  readonly periodFilter    = signal<string | null>(null);
  /** Plage « Date de traitement » telle qu'émise par le panneau (`Date[]`). */
  readonly processedFilter = signal<Date[] | null>(null);
  /** Multi-sélection : CURRENT = lots en cours ; REPLACED = lots remplacés ; DELETED = lots
   *  supprimés (les deux restaurables). Rien de coché = lots en cours (défaut). */
  readonly versionFilter   = signal<VersionFilter[]>([]);

  /** Cartes (par défaut, comme le simulateur) ou tableau. */
  readonly viewMode = signal<'list' | 'grid'>('grid');

  /** Recherche, filtres et vue gardés en changeant de page Paie. */
  private readonly memory = rememberPageState('payslips.list', {
    search: this.search, statusFilter: this.statusFilter, periodFilter: this.periodFilter,
    processedFilter: this.processedFilter, viewMode: this.viewMode,
    versionFilter: this.versionFilter,
  });
  /** Mémoire d'avant la multi-sélection (une seule valeur) : remise en tableau. */
  private readonly multiFiltersRestored = (this.versionFilter.set(versionsOf(this.versionFilter())), true);
  readonly viewOptions = computed((): ToolbarToggleOption[] => [
    { id: 'grid', icon: 'grid_view',  tooltip: this.t('PAYROLL.SIMULATOR.LIST.VIEW_GRID') },
    { id: 'list', icon: 'table_rows', tooltip: this.t('PAYROLL.SIMULATOR.LIST.VIEW_LIST') },
  ]);
  setViewMode(id: string): void {
    this.viewMode.set(id === 'grid' ? 'grid' : 'list');
  }

  readonly filterFields = computed<FilterField[]>(() => {
    const history = this.history();
    const periods = distinctSorted(history.map(h => periodKey(h.periodYear, h.periodMonth))).reverse();
    return [{
      name: 'status',
      label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_STATUS'),
      type: 'select',
      placeholder: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_ALL'),
      options: [
        { value: 'SUCCESS', label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_SUCCESS') },
        { value: 'PARTIAL', label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_PARTIAL') },
      ],
    }, {
      name: 'period',
      label: this.t('PAYROLL.PAYSLIPS.HISTORY.PERIOD'),
      type: 'select',
      placeholder: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_ALL_PERIODS'),
      options: periods.map(p => {
        const [y, m] = p.split('-').map(Number);
        return { value: p, label: this.periodLabel(y, m) };
      }),
    }, {
      name: 'version',
      label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_VERSION'),
      type: 'multiselect',
      // Rien de coché = lots en cours seulement (défaut) ; tout coché = tous les lots.
      placeholder: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_CURRENT'),
      options: [
        { value: 'CURRENT',  label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_CURRENT') },
        { value: 'REPLACED', label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_REPLACED') },
        { value: 'DELETED',  label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_DELETED') },
      ],
    }, {
      name: 'processedAt',
      label: this.t('PAYROLL.PAYSLIPS.HISTORY.DATE'),
      type: 'daterange',
    }];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => ({
    title:        this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_TITLE'),
    triggerLabel: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_TRIGGER'),
    applyLabel:   this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_APPLY'),
    cancelLabel:  this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_CANCEL'),
    resetLabel:   this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_RESET'),
    align:        'right',
    initialValues: {
      status:      this.statusFilter() === 'ALL' ? [] : [this.statusFilter()],
      period:      this.periodFilter() ? [this.periodFilter()!] : [],
      processedAt: this.processedFilter(),
      version:     this.versionFilter(),
    },
  }));

  applyFilters(result: FilterResult): void {
    this.statusFilter.set(((result['status'] as string | null) || 'ALL') as StatusFilter);
    this.periodFilter.set(pickValue(result, 'period'));
    this.processedFilter.set(rangeSeed(result['processedAt']));
    this.versionFilter.set(versionsOf(result['version']));
  }

  resetFilters(): void {
    this.statusFilter.set('ALL');
    this.periodFilter.set(null);
    this.processedFilter.set(null);
    this.versionFilter.set([]);
  }

  /** Lots retenus par les filtres et la recherche — même liste pour les cartes et le tableau. */
  private readonly filtered = computed(() => {
    const status = this.statusFilter();
    const pays = this.paysFilter();
    const period = this.periodFilter();
    const processed = dayRange(this.processedFilter());
    const version = this.versionFilter().length ? this.versionFilter() : ['CURRENT'];
    return this.history().filter(h => {
      const versionOk = (version.includes('CURRENT') && isCurrent(h))
        || (version.includes('REPLACED') && isReplaced(h))
        || (version.includes('DELETED') && isDeleted(h));
      if (!versionOk) return false;
      const ok = batchCounts(h.result).toFix === 0;
      return (status === 'ALL' || (status === 'SUCCESS') === ok)
        && inHeaderPays(pays, h.paysId)
        && (!period || periodKey(h.periodYear, h.periodMonth) === period)
        && inDayRange(h.processedAt, processed);
    });
  });

  private statusBadge(h: PayslipHistoryEntry): BadgeCell {
    if (isDeleted(h)) return { label: this.t('PAYROLL.PAYSLIPS.LIST.STATUS_DELETED'), options: { variant: 'danger', size: 'sm', dot: true } };
    if (isReplaced(h)) return { label: this.t('PAYROLL.PAYSLIPS.LIST.STATUS_REPLACED'), options: { variant: 'neutral', size: 'sm', dot: true } };
    const c = batchCounts(h.result);
    return c.toFix === 0
      ? { label: this.t('PAYROLL.PAYSLIPS.LIST.STATUS_COMPLETE'), options: { variant: 'success', size: 'sm', dot: true } }
      : { label: this.t('PAYROLL.PAYSLIPS.LIST.STATUS_TO_CHECK', { count: c.toFix }), options: { variant: 'warning', size: 'sm', dot: true } };
  }

  // ── Tableau ────────────────────────────────────────────────────────────────
  readonly columns = computed((): TableColumn[] => [
    { key: 'processedAt', label: this.t('PAYROLL.PAYSLIPS.HISTORY.DATE'), type: 'date', sortable: true,
      format: { locale: this.numberLocale(), dateStyle: 'short', timeStyle: 'short' } },
    { key: 'pays',        label: this.t('PAYROLL.PAYSLIPS.HISTORY.PAYS'), sortable: true },
    // Mois écrit en toutes lettres : trié sur AAAA-MM, pas sur le libellé.
    { key: 'period',      label: this.t('PAYROLL.PAYSLIPS.HISTORY.PERIOD'), sortable: true,
      sortAccessor: row => row['_periodKey'] as string },
    { key: 'fileName',    label: this.t('PAYROLL.PAYSLIPS.HISTORY.FILE'), type: 'custom', sortable: true },
    { key: 'total',       label: this.t('PAYROLL.PAYSLIPS.SUMMARY.TOTAL'), type: 'number', align: 'right', sortable: true },
    { key: 'filed',       label: this.t('PAYROLL.PAYSLIPS.SUMMARY.FILED'), type: 'number', align: 'right', sortable: true },
    // « À corriger », troisième chiffre des cartes : une colonne à part, triable comme nombre.
    { key: 'toFix',       label: this.t('PAYROLL.PAYSLIPS.SUMMARY.TO_FIX'), type: 'number', align: 'right', sortable: true },
    // Montants lus sur les fiches, additionnés (doublons exclus) — texte formaté, trié sur le nombre.
    { key: 'gross',         label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.GROSS'), align: 'right', sortable: true,
      sortAccessor: row => row['_gross'] as number },
    { key: 'contributions', label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.CONTRIBUTIONS'), align: 'right', sortable: true,
      sortAccessor: row => row['_contributions'] as number },
    { key: 'net',           label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.NET'), align: 'right', sortable: true,
      sortAccessor: row => row['_net'] as number },
    // Trié sur le nombre à corriger (complet = 0), pas sur le texte de la pastille.
    { key: 'status',      label: this.t('PAYROLL.PAYSLIPS.HISTORY.STATUS'), type: 'badge', sortable: true,
      sortAccessor: row => row['toFix'] as number },
    // Menu ⋮ des actions de ligne (`rowActions`).
    rowMenuColumn(),
  ]);

  private readonly rows = computed((): TableRow[] => this.filtered().map(h => {
    const c = batchCounts(h.result);
    const a = this.amounts(h);
    return {
      id:          h.id,
      processedAt: h.processedAt,
      pays:        this.paysName(h),
      period:      this.periodLabel(h.periodYear, h.periodMonth),
      _periodKey:  periodKey(h.periodYear, h.periodMonth),
      fileName:    h.fileName,
      total:       c.total,
      filed:       c.filed,
      toFix:       c.toFix,
      gross:          a.gross,
      contributions:  a.contributions,
      net:            a.net,
      _gross:         a.raw.gross,
      _contributions: a.raw.contributions,
      _net:           a.raw.net,
      status:      this.statusBadge(h),
    };
  }));

  /** Recherche sur le texte affiché : date formatée (pas l'ISO), période en toutes lettres. */
  readonly filteredRows = computed<TableRow[]>(() => {
    const dateFmt = new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' });
    return searchTableRows(this.rows(), this.columns().map(c =>
      c.key === 'processedAt' ? { ...c, sortAccessor: (row: TableRow) => dateFmt.format(new Date(row['processedAt'] as string)) } : c),
      this.search());
  });

  readonly tableConfig = computed((): TableConfig => ({
    showHeader: false,
    hoverable: true,
    emptyMessage: this.t(this.history().length ? 'PAYROLL.PAYSLIPS.LIST.EMPTY_FILTERED' : 'PAYROLL.PAYSLIPS.HISTORY.EMPTY'),
    ...tableTools(this.translate),
    defaultSort: { key: 'processedAt', dir: 'desc' as const },
  }));

  /** Actions d'une ligne, dans le menu ⋮ : ouvrir le rapport, supprimer le lot. */
  readonly rowActions = computed<TableAction[]>(() => [{
    id: 'view',
    icon: 'visibility',
    tooltip: this.t('PAYROLL.PAYSLIPS.LIST.OPEN'),
    onClick: (row: TableRow) => this.open(String(row['id'])),
  }, {
    id: 'delete',
    icon: 'delete',
    tooltip: this.t('PAYROLL.PAYSLIPS.DELETE.BTN'),
    variant: 'danger',
    hidden: (row: TableRow) => !this.canDelete(String(row['id'])),
    disabled: () => this.deleting(),
    onClick: (row: TableRow) => this.confirmDelete(String(row['id'])),
  }]);

  // ── Vue cartes ─────────────────────────────────────────────────────────────
  readonly cards = computed(() => {
    const ids = new Set(this.filteredRows().map(r => String(r['id'])));
    const dateFmt = new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' });
    return this.filtered().filter(h => ids.has(h.id)).map(h => {
      const c = batchCounts(h.result);
      const a = this.amounts(h);
      // Pendant une suppression, comme l'entrée grisée du menu ⋮ du tableau : EntityCardAction
      // n'a pas d'état désactivé, l'icône devient un sablier et le clic est ignoré.
      const deleting = this.deleting();
      const actions: EntityCardAction[] = canDeleteBatch(h)
        ? [{ id: 'delete', icon: deleting ? 'hourglass_top' : 'delete', variant: 'danger',
             tooltip: this.t('PAYROLL.PAYSLIPS.DELETE.BTN'),
             callback: () => { if (!this.deleting()) this.confirmDelete(h.id); } }]
        : [];
      return {
        id: h.id,
        options: {
          variant: 'glass',
          actions,
          clickable: true,
          metadata: {
            title: `${this.periodLabel(h.periodYear, h.periodMonth)} · ${this.paysName(h)}`,
            subtitle: `${h.fileName} · ${dateFmt.format(new Date(h.processedAt))}`,
            status: !isCurrent(h) ? 'inactive' : c.toFix === 0 ? 'active' : 'pending',
            // Sans nombre : la métrique « À corriger » de la carte le donne déjà.
            statusLabel: this.t(isDeleted(h) ? 'PAYROLL.PAYSLIPS.LIST.STATUS_DELETED'
              : isReplaced(h) ? 'PAYROLL.PAYSLIPS.LIST.STATUS_REPLACED'
              : c.toFix === 0 ? 'PAYROLL.PAYSLIPS.LIST.STATUS_COMPLETE' : 'PAYROLL.PAYSLIPS.LIST.STATUS_TO_CHECK_SHORT'),
          },
          metricsColumns: 3,
          metrics: [
            { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.TOTAL'), value: String(c.total) },
            { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.FILED'), value: String(c.filed) },
            { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.TO_FIX'), value: String(c.toFix) },
            { label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.GROSS'), value: a.gross },
            { label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.CONTRIBUTIONS'), value: a.contributions },
            { label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.NET'), value: a.net },
          ],
          viewLabel: this.t('PAYROLL.PAYSLIPS.LIST.OPEN'),
        } satisfies EntityCardOptions,
      };
    });
  });

  /** Totaux d'un lot dans la devise d'affichage (taux mensuel du mois du lot, « ≈ » si
   *  provisoire), avec leur code ; « — » pour un lot traité avant la lecture des montants
   *  (trié en dernier : -1). Le tri suit les montants convertis. */
  private amounts(h: PayslipHistoryEntry) {
    const a = batchAmounts(h.result);
    const from = this.sourceCurrency(h), month = monthKey(h.periodYear, h.periodMonth);
    const to = this.fx.target(from, month), approx = this.fx.approxPrefix(from, month);
    const conv = (v: number) => this.fx.convert(v, from, month);
    const fmt = (v: number) => {
      if (!a.read) return '—';
      const text = formatPayslipAmount(conv(v), this.numberLocale());
      return to ? `${approx}${text} ${to}` : text;
    };
    return {
      gross: fmt(a.gross), contributions: fmt(a.contributions), net: fmt(a.net),
      raw: { gross: a.read ? conv(a.gross) : -1, contributions: a.read ? conv(a.contributions) : -1, net: a.read ? conv(a.net) : -1 },
    };
  }

  // ── Actions ────────────────────────────────────────────────────────────────
  // Chemins absolus : la liste peut aussi être insérée dans une autre page (`embedded`).
  newBatch(): void {
    this.router.navigate(['/payroll/payslips', 'new']);
  }

  open(id: string): void {
    this.router.navigate(['/payroll/payslips', id]);
  }

  // ── Suppression logique (même pop-up que le rapport d'un lot) ──────────────
  readonly deleting = signal(false);

  private canDelete(id: string): boolean {
    const h = this.store.find(id);
    return !!h && canDeleteBatch(h);
  }

  /** Le lot reste dans l'audit payroll et peut être restauré (filtre « Lots supprimés »). */
  confirmDelete(id: string): void {
    const h = this.store.find(id);
    if (!h || !canDeleteBatch(h) || this.deleting()) return;
    const D = 'PAYROLL.PAYSLIPS.DELETE.';
    const dateFmt = new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' });
    const params = {
      period: `${this.periodLabel(h.periodYear, h.periodMonth)} – ${this.paysName(h)}`,
      file: h.fileName,
      date: dateFmt.format(new Date(h.processedAt)),
    };
    this.modalService.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: this.t(`${D}TITLE`),
      icon: 'delete',
      size: 'sm',
      body: [this.t(isReplaced(h) ? `${D}BODY_REPLACED` : `${D}BODY`, params), this.t(`${D}SHAREPOINT`)].join(' '),
      buttons: [
        { label: this.t('PAYROLL.PAYSLIPS.CONFIRM.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: this.t(`${D}OK`), variant: 'primary', icon: 'delete',
          action: ref => { ref.close(); this.remove(h.id); } },
      ],
    });
  }

  private remove(id: string): void {
    this.deleting.set(true);
    this.store.delete(id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.notification.success(this.t('PAYROLL.PAYSLIPS.DELETE.DONE'));
      },
      error: (err: { error?: { message?: string } }) => {
        this.deleting.set(false);
        this.notification.error(err?.error?.message ?? this.t('PAYROLL.PAYSLIPS.NOTIFY.ERROR'));
      },
    });
  }
}

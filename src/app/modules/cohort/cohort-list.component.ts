import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { rememberPageState } from '../../core/page-state';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent,
  DafCellDirective,
  DataTableComponent,
  EntityCardComponent,
  MetricCardComponent,
  PageComponent,
  PageHeaderComponent,
  PaginationComponent,
  SearchToolbarComponent,
  TabsComponent,
  type TabItem,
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
  type BreadcrumbItem,
} from '@khalilrebhiitec/daf360';
import { UserStore } from '../../core/user.store';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { monthOfDate } from '../../core/currency.service';
import { flagEntity, injectHeaderPays } from '../../core/header-pays';
import { type TableSort, delegatedSort, sortTableRows, tableTools, toTableSort } from '../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';
import { SimulationHistoryTabsComponent } from '../../shared/simulation-history/simulation-history-tabs.component';
import { NewSimulationChooserService } from '../../shared/simulation-history/new-simulation-chooser.service';
import { NewSimulationHostComponent } from '../../shared/simulation-history/new-simulation-host.component';
import { NotificationService } from '../../core/notification.service';
import { CohortHistoryService, type CohortEntryFigures, type CohortHistoryEntry } from './cohort-history.service';

/** Une simulation : sa version la plus récente (`e`), son numéro (1re version) et son nombre de versions. */
interface Row { e: CohortHistoryEntry; f: CohortEntryFigures; simId: number; versions: number; }

/** Une tuile de synthèse, rendue par `daf-metric-card` (comme /payroll/simulator). */
interface SummaryCard {
  key: string;
  label: string;
  value: string;
  delta: MetricDelta | null;
  options: MetricCardOptions;
}

/**
 * `/payroll/cohort` — liste des simulations cohorte, même squelette que `/payroll/simulator` :
 * en-tête avec « Nouvelle simulation » (teal), 4 KPI, barre de recherche + filtres + bascule
 * cartes / tableau, résultats, pagination. Un clic ouvre `/payroll/cohort/:id` ; « Dupliquer »
 * ouvre `/payroll/cohort/new?from=:id`.
 *
 * Différence avec le simulateur : le serveur n'enregistre pas les simulations cohorte. La liste
 * vient de l'historique de CE navigateur (`CohortHistoryService`) ; recherche, filtres, tri et
 * pages sont donc faits ici. Une seule entité : le pays des drapeaux de la barre.
 */
@Component({
  selector: 'app-cohort-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe,
    ButtonComponent, DafCellDirective, DataTableComponent, EntityCardComponent, MetricCardComponent,
    PageComponent, PageHeaderComponent, PaginationComponent, SearchToolbarComponent, TabsComponent,
    RowActionsMenuComponent, SimulationHistoryTabsComponent, NewSimulationHostComponent,
  ],
  templateUrl: './cohort-list.component.html',
  providers: [NewSimulationChooserService],
})
export class CohortListComponent implements OnInit {
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly translate = inject(TranslateService);
  protected readonly toTableSort = toTableSort;
  private readonly userStore = inject(UserStore);
  /** Devise d'affichage du shell, avec les taux finance du simulateur (même conversion partout). */
  private readonly fx        = inject(PayrollFxDisplayService);
  private readonly history   = inject(CohortHistoryService);
  private readonly notify    = inject(NotificationService);
  private readonly chooser   = inject(NewSimulationChooserService);

  readonly table = viewChild(DataTableComponent);

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }
  private readonly numberLocale = computed(() => this.translate.currentLang() === 'en' ? 'en-US' : 'fr-FR');

  readonly canSeeIndividuals = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('PAYROLL_VIEW_INDIVIDUAL');
  });

  // ── État ───────────────────────────────────────────────────────────────────
  private readonly headerPays = injectHeaderPays();
  readonly paysFilter = computed<number | null>(() =>
    flagEntity(this.headerPays(), this.userStore.currentUser()?.paysId ?? null));

  // ── Onglets « Par groupe » / « Par employé » ───────────────────────────────
  /** Onglet demandé (`?tab=employee`). L'onglet employé exige `PAYROLL_VIEW_INDIVIDUAL`. */
  private readonly requestedTab = signal<'GROUP' | 'EMPLOYEE'>(
    this.route.snapshot.queryParamMap.get('tab') === 'employee' ? 'EMPLOYEE' : 'GROUP');
  readonly scope = computed<'GROUP' | 'EMPLOYEE'>(() =>
    this.requestedTab() === 'EMPLOYEE' && this.canSeeIndividuals() ? 'EMPLOYEE' : 'GROUP');

  readonly tabs = computed((): TabItem[] => {
    const all = this.ofPays();
    const n = (m: 'GROUP' | 'EMPLOYEE') => all.filter(r => r.e.scopeMode === m).length;
    return [
      { id: 'GROUP',    label: this.t('PAYROLL.COHORT.LIST.TAB.GROUP'),    icon: 'groups', count: n('GROUP') },
      { id: 'EMPLOYEE', label: this.t('PAYROLL.COHORT.LIST.TAB.EMPLOYEE'), icon: 'person', count: n('EMPLOYEE') },
    ];
  });

  /** Cohortes › onglet actif — seulement quand la barre d'onglets s'affiche (droit
   *  PAYROLL_VIEW_INDIVIDUAL). Le titre (sans lien → bouton de la lib) ramène à « Par groupe ». */
  readonly breadcrumbs = computed((): BreadcrumbItem[] => {
    if (!this.canSeeIndividuals()) return [];
    const tab = this.tabs().find(t => t.id === this.scope());
    return [
      { label: this.t('PAYROLL.COHORT.TITLE') },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link) this.setTab('GROUP');
  }

  setTab(id: string): void {
    const tab = id === 'EMPLOYEE' ? 'EMPLOYEE' : 'GROUP';
    if (tab === this.scope()) return;
    this.requestedTab.set(tab);
    this.page.set(0);
    // L'onglet est gardé dans l'URL : le retour depuis une fiche ramène au bon onglet.
    this.router.navigate([], {
      relativeTo: this.route, replaceUrl: true,
      queryParams: { tab: tab === 'EMPLOYEE' ? 'employee' : null }, queryParamsHandling: 'merge',
    });
  }

  readonly searchText   = signal('');
  readonly typeFilter   = signal<string | null>(null);
  readonly baseFilter   = signal<string | null>(null);
  readonly partialOnly  = signal(false);
  readonly page     = signal(0);
  readonly pageSize = signal(20);
  readonly viewMode = signal<'list' | 'grid'>('grid');

  readonly viewOptions = computed((): ToolbarToggleOption[] => [
    { id: 'grid', icon: 'grid_view',  tooltip: this.t('PAYROLL.SIMULATOR.LIST.VIEW_GRID') },
    { id: 'list', icon: 'table_rows', tooltip: this.t('PAYROLL.SIMULATOR.LIST.VIEW_LIST') },
  ]);
  setViewMode(id: string): void { this.viewMode.set(id === 'grid' ? 'grid' : 'list'); }

  ngOnInit(): void {
    this.history.refresh();
  }

  /**
   * Simulations du pays courant, plus récente d'abord : UNE ligne par simulation (même
   * périmètre), avec sa dernière version — « Modifier » ajoute une version, pas une carte.
   */
  private readonly ofPays = computed((): Row[] => {
    const pays = this.paysFilter();
    const groups = new Map<string, CohortHistoryEntry[]>();
    for (const e of this.history.savedEntries()) {     // plus récente d'abord ; brouillons exclus
      if (pays != null && e.paysId !== pays) continue;
      const k = CohortHistoryService.scopeKey(e);
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    return [...groups.values()].map(list => ({
      e: list[0], f: CohortHistoryService.figures(list[0]),
      simId: list.reduce((m, x) => x.createdAt < m.createdAt ? x : m).id,
      versions: list.length,
    }));
  });

  /** Onglet courant, après recherche et filtres — base des KPI, du tableau et des cartes. */
  readonly filtered = computed((): Row[] => {
    const q = this.searchText().trim().toLowerCase();
    const scope = this.scope();
    return this.ofPays().filter(({ e, f }) =>
      e.scopeMode === scope
      && (!q || e.scopeLabel.toLowerCase().includes(q))
      && (!this.typeFilter() || e.changeType === this.typeFilter())
      && (!this.baseFilter() || e.salaryBase === this.baseFilter())
      && (!this.partialOnly() || f.partial));
  });

  readonly totalElements = computed(() => this.filtered().length);
  readonly totalPages    = computed(() => Math.max(1, Math.ceil(this.totalElements() / this.pageSize())));
  /**
   * Tri d'en-tête du tableau, appliqué à TOUT l'onglet filtré avant la pagination — la lib
   * ne triait que les 20 lignes de la page affichée. Les cartes suivent le même ordre.
   */
  readonly tableSort = signal<TableSort | null>(null);

  /** Recherche, filtres, tri, page et vue gardés en changeant de page Paie (l'onglet suit l'URL). */
  private readonly memory = rememberPageState('cohort.list', {
    searchText: this.searchText, typeFilter: this.typeFilter, baseFilter: this.baseFilter,
    partialOnly: this.partialOnly, page: this.page, pageSize: this.pageSize,
    viewMode: this.viewMode, tableSort: this.tableSort,
  });

  private readonly sorted = computed((): Row[] => {
    const sort = this.tableSort();
    if (!sort) return this.filtered();
    const rows = this.filtered().map(r => ({ ...this.toTableRow(r), _ef: r }));
    return sortTableRows(rows, this.columns(), sort).map(r => r._ef);
  });

  onTableSort(sort: TableSort | null): void {
    this.tableSort.set(sort);
    this.page.set(0);
  }

  private readonly pageRows = computed(() => {
    const start = this.page() * this.pageSize();
    return this.sorted().slice(start, start + this.pageSize());
  });

  // ── Recherche, filtres, pages ──────────────────────────────────────────────
  onSearchTextChange(value: string): void { this.searchText.set(value ?? ''); this.page.set(0); }

  // Plus de filtre « Périmètre » : ce sont les onglets.
  readonly filterFields = computed((): FilterField[] => [
    {
      name: 'type', label: this.t('PAYROLL.COHORT.LIST.FILTER.CHANGE_TYPE'), type: 'select',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: [
        { value: 'PERCENT', label: this.t('PAYROLL.COHORT.CHANGE_PERCENT') },
        { value: 'AMOUNT',  label: this.t('PAYROLL.COHORT.CHANGE_AMOUNT') },
      ],
    },
    {
      name: 'base', label: this.t('PAYROLL.COHORT.LIST.FILTER.BASE'), type: 'select',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: [
        { value: 'NET',   label: this.t('PAYROLL.COHORT.BASE_NET') },
        { value: 'GROSS', label: this.t('PAYROLL.COHORT.BASE_GROSS') },
      ],
    },
    {
      name: 'reliability', label: this.t('PAYROLL.COHORT.LIST.FILTER.RELIABILITY'), type: 'select',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: [{ value: 'PARTIAL', label: this.t('PAYROLL.COHORT.LIST.FILTER.PARTIAL') }],
    },
  ]);

  readonly filterConfig = computed((): SearchToolbarFilterConfig => ({
    title:        this.t('PAYROLL.SIMULATOR.LIST.FILTER.TITLE'),
    applyLabel:   this.t('PAYROLL.SIMULATOR.LIST.FILTER.APPLY'),
    cancelLabel:  this.t('PAYROLL.SIMULATOR.LIST.FILTER.CANCEL'),
    resetLabel:   this.t('PAYROLL.SIMULATOR.LIST.FILTER.RESET'),
    triggerLabel: this.t('PAYROLL.SIMULATOR.LIST.FILTER.TRIGGER'),
    initialValues: {
      type:  this.typeFilter() ? [this.typeFilter()!] : [],
      base:  this.baseFilter() ? [this.baseFilter()!] : [],
      reliability: this.partialOnly() ? ['PARTIAL'] : [],
    },
  }));

  applyFilters(result: FilterResult): void {
    this.typeFilter.set((result['type'] as string | null) || null);
    this.baseFilter.set((result['base'] as string | null) || null);
    this.partialOnly.set(result['reliability'] === 'PARTIAL');
    this.page.set(0);
  }

  goToPage(page: number): void { this.page.set(page); }
  onPageSize(size: number): void { this.pageSize.set(size); this.page.set(0); }

  // ── Cartes de synthèse — la simulation la plus récente parmi celles affichées ──
  /** Plus récente d'abord (ordre de l'historique) : la première ligne filtrée. */
  private readonly latest = computed((): Row | null => this.filtered()[0] ?? null);

  /**
   * Masse nette, cotisations & fiscalité et coût employeur, avant → après. Avec le détail par
   * employé (vue individuelle) : sommes exactes. Sans : moyennes × effectif, et cotisations =
   * coût chargé − net. Un employé seul : ses propres chiffres.
   */
  private readonly totals = computed(() => {
    const row = this.latest();
    if (!row) return null;
    const { e } = row;
    type T = { net: number; charges: number; cost: number };
    const of = (x: { netInHand: number; irppAmount: number; employeeCharges: number; employerCharges: number; loadedCost: number }): T =>
      ({ net: x.netInHand, charges: x.irppAmount + x.employeeCharges + x.employerCharges, cost: x.loadedCost });
    const add = (a: T, b: T): T => ({ net: a.net + b.net, charges: a.charges + b.charges, cost: a.cost + b.cost });
    const zero: T = { net: 0, charges: 0, cost: 0 };

    if (e.employeeResult) {
      return { before: of(e.employeeResult.employee.current), after: of(e.employeeResult.employee.projected) };
    }
    const r = e.result;
    if (!r || r.currentMonthlyCost == null || r.projectedMonthlyCost == null) return null;
    if (r.employees?.length) {
      const ok = r.employees.filter(x => !x.nonConverged);
      return {
        before: ok.reduce((s, x) => add(s, of(x.current)), zero),
        after:  ok.reduce((s, x) => add(s, of(x.projected)), zero),
      };
    }
    const n = r.headcount;
    const netB = (r.avgNetBefore ?? 0) * n, netA = (r.avgNetAfter ?? 0) * n;
    return {
      before: { net: netB, charges: r.currentMonthlyCost - netB, cost: r.currentMonthlyCost },
      after:  { net: netA, charges: r.projectedMonthlyCost - netA, cost: r.projectedMonthlyCost },
    };
  });

  readonly summaryCards = computed((): SummaryCard[] => {
    const row = this.latest();
    // Totaux convertis dans la devise choisie dans le shell ; `cur` = devise affichée. Cohorte
    // enregistrée : taux mensuel de son mois de création (ses montants serveur ont été calculés
    // à ce mois), « ≈ » si provisoire.
    const src = row?.f.currency ?? null;
    const month = monthOfDate(row?.e.createdAt);
    const ap = this.fx.approxPrefix(src, month);
    const raw = this.totals();
    const conv = (x: { net: number; charges: number; cost: number }) => ({
      net: this.fx.convert(x.net, src, month), charges: this.fx.convert(x.charges, src, month),
      cost: this.fx.convert(x.cost, src, month) });
    const tot = raw ? { before: conv(raw.before), after: conv(raw.after) } : null;
    const cur = this.fx.target(src, month) ?? '';
    const dec = this.currencyDigits(cur);
    const dash = '—';
    const delta = (a: number, b: number) => `${ap}${this.signed(b - a, cur, dec)} (${this.pct(a ? (b - a) / a * 100 : null, 1)})`;
    const dir = (a: number, b: number): 'up' | 'down' | 'neutral' => b > a ? 'up' : b < a ? 'down' : 'neutral';

    const r = row?.e.result;
    const matched = row?.f.matched ?? 0, included = row?.f.headcount ?? 0;
    const failed = (r?.failed ?? 0) + (r?.nonConverged ?? 0) + (row?.e.employeeResult?.employee.nonConverged ? 1 : 0);

    const money = (n: number) => `${ap}${this.num(n, dec)} ${cur}`.trim();
    // Pied de la maquette → info-bulle de la tuile (daf-metric-card n'a qu'une ligne sous la valeur).
    // Sans simulation : la tuile explique d'où viendront les chiffres.
    const latestHelp = this.t('PAYROLL.COHORT.LIST.KPI.LATEST_HELP');

    // Onglet « Par employé » : la 1re tuile montre l'employé et la révision appliquée
    // (« 1 / 1 · 100 % de la cohorte » n'aurait pas de sens pour une seule personne).
    const first: SummaryCard = this.scope() === 'EMPLOYEE'
      ? {
        key: 'employee', label: this.t('PAYROLL.COHORT.LIST.KPI.EMPLOYEE'),
        value: row ? row.e.scopeLabel : dash,
        delta: row ? { value: this.changeLabel(row.e, row.f.currency), direction: 'neutral' } : null,
        options: { icon: 'person', iconColor: 'text-primary', iconBg: 'bg-primary/10',
          help: row ? this.t('PAYROLL.COHORT.LIST.KPI.EMPLOYEE_HELP') : latestHelp },
      }
      : {
        key: 'employees', label: this.t('PAYROLL.COHORT.LIST.KPI.EMPLOYEES'),
        value: row ? `${included} / ${matched}` : dash,
        delta: row ? { value: this.t('PAYROLL.COHORT.LIST.KPI.EMPLOYEES_COVERAGE', {
          pct: matched ? Math.round(included / matched * 100) : 0, label: row.e.scopeLabel }), direction: 'neutral' } : null,
        options: { icon: 'groups', iconColor: 'text-primary', iconBg: 'bg-primary/10',
          help: row ? this.t('PAYROLL.COHORT.LIST.KPI.EMPLOYEES_FOOT', { excluded: r?.excludedNoSalary ?? 0, failed }) : latestHelp },
      };

    return [
      first,
      {
        key: 'net', label: this.t(this.scope() === 'EMPLOYEE' ? 'PAYROLL.COHORT.LIST.KPI.NET_EMPLOYEE' : 'PAYROLL.COHORT.LIST.KPI.NET'),
        value: tot ? money(tot.after.net) : dash,
        delta: tot ? { value: delta(tot.before.net, tot.after.net), direction: dir(tot.before.net, tot.after.net) } : null,
        options: { icon: 'payments', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10',
          help: tot ? this.t('PAYROLL.COHORT.LIST.KPI.NET_FOOT', { amount: money(tot.before.net) }) : latestHelp },
      },
      {
        key: 'charges', label: this.t('PAYROLL.COHORT.LIST.KPI.CHARGES'),
        value: tot ? money(tot.after.charges) : dash,
        delta: tot ? { value: delta(tot.before.charges, tot.after.charges), direction: dir(tot.before.charges, tot.after.charges) } : null,
        options: { icon: 'account_balance', iconColor: 'text-warning', iconBg: 'bg-warning/10', deltaColor: 'text-warning',
          help: tot ? this.t('PAYROLL.COHORT.LIST.KPI.CHARGES_FOOT') : latestHelp },
      },
      {
        // Tuile mise en avant : icône et valeur teal. Dernière de la rangée → info-bulle vers le haut.
        key: 'cost', label: this.t('PAYROLL.COHORT.LIST.KPI.COST'),
        value: tot ? money(tot.after.cost) : dash,
        delta: tot ? { value: this.t('PAYROLL.COHORT.LIST.KPI.COST_DELTA', { amount: ap + this.signed(tot.after.cost - tot.before.cost, cur, dec) }),
          direction: dir(tot.before.cost, tot.after.cost) } : null,
        options: { icon: 'request_quote', iconColor: 'text-teal', iconBg: 'bg-teal/10', valueColor: 'text-teal',
          help: tot ? this.t('PAYROLL.COHORT.LIST.KPI.COST_FOOT', {
            amount: ap + this.signed((tot.after.cost - tot.before.cost) * 12, cur, dec) }) : latestHelp,
          helpPlacement: 'top' },
      },
    ];
  });

  /** Décimales de la devise (TND : 3, EUR : 2…), 2 par défaut. */
  private currencyDigits(cur: string): number {
    if (!cur) return 2;
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch { return 2; }
  }

  // ── Tableau ────────────────────────────────────────────────────────────────
  readonly columns = computed((): TableColumn[] => {
    const employee = this.scope() === 'EMPLOYEE';
    const fig = (row: TableRow) => (row['_f'] as CohortEntryFigures);
    // Colonnes propres à l'onglet : effectif pour un groupe, rien de plus pour un employé.
    return [
      { key: 'createdAt', label: this.t('PAYROLL.COHORT.LIST.COL.DATE'), type: 'date',
        format: { locale: this.numberLocale(), dateStyle: 'short', timeStyle: 'short' }, sortable: true },
      { key: 'scope',     label: this.t(employee ? 'PAYROLL.COHORT.LIST.COL.EMPLOYEE' : 'PAYROLL.COHORT.LIST.COL.SCOPE'), sortable: true },
      { key: 'change',    label: this.t('PAYROLL.COHORT.LIST.COL.CHANGE') },
      ...(employee ? [] : [{ key: 'headcount', label: this.t('PAYROLL.COHORT.LIST.COL.HEADCOUNT'), align: 'right' } as TableColumn]),
      // Montants suivis de leur devise et écart signé, comme sur les cartes. Le tri porte sur
      // le nombre (`sortAccessor`), pas sur le texte affiché.
      { key: 'current',   label: this.t('PAYROLL.COHORT.LIST.COL.CURRENT'), align: 'right', sortable: true,
        sortAccessor: row => fig(row).current ?? null },
      { key: 'projected', label: this.t('PAYROLL.COHORT.LIST.COL.PROJECTED'), align: 'right', sortable: true,
        sortAccessor: row => fig(row).projected ?? null },
      { key: 'delta',     label: this.t('PAYROLL.COHORT.LIST.COL.DELTA'), align: 'right', sortable: true,
        sortAccessor: row => fig(row).deltaMonthly ?? null },
      { key: 'deltaPct',  label: this.t('PAYROLL.COHORT.LIST.COL.DELTA_PCT'), align: 'right', sortable: true,
        sortAccessor: row => fig(row).deltaPct ?? null },
      // Fiabilité : la carte la signale par sa couleur (« pending » quand le résultat est partiel).
      { key: 'reliability', label: this.t('PAYROLL.COHORT.LIST.FILTER.RELIABILITY'), type: 'badge', sortable: true,
        sortAccessor: row => (fig(row).partial ? 1 : 0) },
      rowMenuColumn(),
    ];
  });

  readonly rows = computed((): TableRow[] => this.pageRows().map(r => this.toTableRow(r)));

  /** Une ligne du tableau — partagée par l'affichage et par le tri de tout l'onglet (`sorted`). */
  private toTableRow({ e, f, simId, versions }: Row): TableRow {
    // Taux mensuel du mois de création de la cohorte enregistrée, « ≈ » si provisoire.
    const month = monthOfDate(e.createdAt);
    const src = f.currency ?? null, cur = this.fx.target(src, month) ?? '';
    const ap = this.fx.approxPrefix(src, month);
    const money = (v: number | null | undefined) => v == null ? '—' : `${ap}${this.num(this.fx.convert(v, src, month), 0)}${cur ? ' ' + cur : ''}`;
    return {
      id: e.id,
      _sim: simId,
      createdAt: e.createdAt,
      scope: e.scopeLabel,
      change: this.changeLabel(e, f.currency, month) + (versions > 1 ? ` · ${this.t('PAYROLL.COHORT.LIST.VERSIONS', { n: versions })}` : ''),
      headcount: `${f.headcount} / ${f.matched}`,
      current: money(f.current),
      projected: money(f.projected),
      delta: f.deltaMonthly == null ? '—' : ap + this.signed(this.fx.convertOrNull(f.deltaMonthly, src, month), cur, 0),
      deltaPct: this.pct(f.deltaPct),
      reliability: {
        label: this.t(f.partial
          ? 'PAYROLL.SIMULATOR.LIST.COL.CONVERGENCE_PARTIAL'
          : 'PAYROLL.SIMULATOR.LIST.COL.CONVERGENCE_OK'),
        options: { variant: f.partial ? 'warning' : 'success', size: 'sm', dot: true },
      } satisfies BadgeCell,
      _f: f,
    };
  }

  readonly tableConfig = computed((): TableConfig => ({
    showHeader: false,
    hoverable: true,
    emptyMessage: this.t('PAYROLL.COHORT.LIST.EMPTY'),
    ...tableTools(this.translate),
    // Tri fait par la page sur tout l'onglet (`sorted`) ; la flèche est reposée au retour.
    ...delegatedSort(untracked(this.tableSort)),
  }));

  /** Actions de ligne, dans le menu ⋮ de la colonne `_actions` — ouvrir le menu ne
   *  déclenche pas `rowClick`. */
  readonly rowActions = computed((): TableAction[] => [
    { id: 'open', icon: 'visibility', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.OPEN'),
      onClick: row => this.open(row['_sim'] as number) },
    { id: 'duplicate', icon: 'content_copy', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.DUPLICATE'),
      onClick: row => this.duplicate(row['id'] as number) },
    { id: 'delete', icon: 'delete', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.DELETE'),
      onClick: row => this.remove(row['_sim'] as number) },
  ]);

  // ── Vue cartes ─────────────────────────────────────────────────────────────
  readonly cards = computed(() => {
    const dateFmt = new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' });
    return this.pageRows().map(({ e, f, simId, versions }) => {
      const actions: EntityCardAction[] = [
        { id: 'duplicate', icon: 'content_copy', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.DUPLICATE'),
          callback: () => this.duplicate(e.id) },
        { id: 'delete', icon: 'delete', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.DELETE'),
          callback: () => this.remove(simId) },
      ];
      // Taux mensuel du mois de création de la cohorte enregistrée, « ≈ » si provisoire.
      const month = monthOfDate(e.createdAt);
      const src = f.currency ?? null, unit = this.fx.target(src, month) ?? '';
      const ap = this.fx.approxPrefix(src, month);
      const cv = (v: number | null | undefined) => this.fx.convertOrNull(v, src, month);
      const withAp = (s: string) => s === '—' ? s : ap + s;
      return {
        id: simId,
        options: {
          variant: 'glass',
          clickable: true,
          metadata: {
            title: e.scopeLabel,
            // Dernière modification · sa date · « 3 versions » quand la simulation a été modifiée.
            subtitle: [this.changeLabel(e, f.currency, month), dateFmt.format(new Date(e.createdAt)),
              ...(versions > 1 ? [this.t('PAYROLL.COHORT.LIST.VERSIONS', { n: versions })] : [])].join(' · '),
            status: f.partial ? 'pending' : 'active',
            statusLabel: this.t(e.scopeMode === 'EMPLOYEE' ? 'PAYROLL.COHORT.SCOPE_EMPLOYEE' : 'PAYROLL.COHORT.SCOPE_GROUP'),
          },
          metricsColumns: 2,
          metrics: [
            { label: this.t('PAYROLL.COHORT.LIST.COL.CURRENT'), value: withAp(this.num(cv(f.current), 0)), unit },
            { label: this.t('PAYROLL.COHORT.LIST.COL.PROJECTED'), value: withAp(this.num(cv(f.projected), 0)), unit },
            { label: this.t('PAYROLL.COHORT.LIST.COL.DELTA'), value: withAp(this.signed(cv(f.deltaMonthly), '', 0)), unit },
            // Groupe : effectif inclus / sélectionné. Employé : écart en %.
            e.scopeMode === 'EMPLOYEE'
              ? { label: this.t('PAYROLL.COHORT.LIST.COL.DELTA_PCT'), value: this.pct(f.deltaPct) }
              : { label: this.t('PAYROLL.COHORT.LIST.COL.HEADCOUNT'), value: `${f.headcount} / ${f.matched}` },
          ],
          actions,
          viewLabel: this.t('PAYROLL.COHORT.LIST.ACTION.OPEN'),
        } satisfies EntityCardOptions,
      };
    });
  });

  // ── Actions ────────────────────────────────────────────────────────────────
  /** Depuis l'onglet « Par employé », le formulaire s'ouvre déjà en mode employé. */
  /** « Nouvelle simulation » : pop-up Individuelle / Cohorte, puis le formulaire choisi. */
  newSimulation(): void {
    this.chooser.open();
  }
  open(id: number): void { this.router.navigate([id], { relativeTo: this.route }); }
  duplicate(id: number): void { this.router.navigate(['new'], { relativeTo: this.route, queryParams: { from: id } }); }
  /** Supprime la simulation avec toutes ses versions. */
  remove(id: number): void {
    this.history.removeSimulation(id).subscribe({
      next: () => {
        if (this.page() > 0 && this.page() >= this.totalPages()) this.page.set(this.totalPages() - 1);
      },
      error: () => this.notify.error(this.t('PAYROLL.SIMULATION_SAVE.DELETE_ERROR')),
    });
  }

  // ── Formatage ──────────────────────────────────────────────────────────────
  private num(v: number | null | undefined, dec = 2): string {
    if (v == null || Number.isNaN(v)) return '—';
    return new Intl.NumberFormat(this.numberLocale(), { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
  }
  private signed(v: number | null | undefined, cur = '', dec = 2): string {
    if (v == null) return '—';
    return `${v > 0 ? '+' : ''}${this.num(v, dec)}${cur ? ' ' + cur : ''}`;
  }
  private pct(v: number | null | undefined, dec = 2): string {
    return v == null ? '—' : `${v > 0 ? '+' : ''}${this.num(v, dec)} %`;
  }
  /** `month` : mois de création de la cohorte — taux mensuel auquel convertir un montant fixe. */
  private changeLabel(e: CohortHistoryEntry, cur: string | null, month = monthOfDate(e.createdAt)): string {
    const amount = e.changeType === 'PERCENT' ? this.pct(e.changeValue)
      : e.changeValue == null ? '—'
      : this.fx.approxPrefix(cur, month) + this.signed(this.fx.convertOrNull(e.changeValue, cur, month), this.fx.target(cur, month) ?? '');
    return `${amount} ${this.t(e.salaryBase === 'GROSS' ? 'PAYROLL.COHORT.BASE_GROSS_OF' : 'PAYROLL.COHORT.BASE_NET_OF')}`;
  }
}

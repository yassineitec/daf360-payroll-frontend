import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, of } from 'rxjs';
import {
  ButtonComponent,
  DafCellDirective,
  DataTableComponent,
  EntityCardComponent,
  FieldMessageComponent,
  MetricCardComponent,
  PageComponent,
  PageHeaderComponent,
  PaginationComponent,
  PermissionService,
  SearchToolbarComponent,
  SkeletonComponent,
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
import {
  PayrollApiService,
  type PaysDto,
  type SimulationListItemDto,
  type SimulationPageDto,
} from '../../core/payroll-api.service';
import { HrProfileService, type HrContractType } from '../../core/hr-profile.service';
import { PaysNamesService } from '../../core/pays-names.service';
import { UserStore } from '../../core/user.store';
import { CurrencyService, monthOfDate } from '../../core/currency.service';
import { NotificationService } from '../../core/notification.service';
import { readBlobError, saveBlob } from '../../shared/blob-download';
import { TableSort, delegatedSort, tableTools, toTableSort } from '../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';
import { SimulationHistoryTabsComponent } from '../../shared/simulation-history/simulation-history-tabs.component';
import { NewSimulationChooserService } from '../../shared/simulation-history/new-simulation-chooser.service';
import { NewSimulationHostComponent } from '../../shared/simulation-history/new-simulation-host.component';
import { PAYROLL_SIMULATOR_PERMISSIONS } from '../../core/payroll-nav';
import { SimulatorListStateService } from './simulator-list-state.service';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { flagEntity, injectHeaderPays } from '../../core/header-pays';

/** Valeurs d'un filtre multi-sélection (accepte aussi l'ancienne forme scalaire). */
const many = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).filter(x => x != null && x !== '').map(String);

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const guideStep = (key: string, icon: string, target?: string): GuideStep => ({
  icon, titleKey: `GUIDE.SIMULATOR.${key}_TITLE`, textKey: `GUIDE.SIMULATOR.${key}_TEXT`, target,
});
const GUIDE_STEPS: GuideStep[] = [
  guideStep('WELCOME',    'calculate'),
  guideStep('NEW',        'add',          'sim-list-new'),
  guideStep('KPIS',       'monitoring',   'sim-list-kpis'),
  guideStep('TOOLBAR',    'filter_list',  'sim-list-toolbar'),
  guideStep('RESULTS',    'table_rows',   'sim-list-results'),
  guideStep('PAGINATION', 'last_page',    'sim-list-pagination'),
];

/**
 * `/payroll/simulator` — liste des simulations individuelles, même squelette que les listes
 * de la facturation (`/finance/clients`) : en-tête avec « Nouvelle simulation », bandeau de
 * KPI, barre de recherche + filtres, tableau, pagination. Un clic ouvre la fiche
 * `/payroll/simulator/:id` ; « Dupliquer » ouvre le formulaire pré-rempli
 * (`/payroll/simulator/new?from=:id`).
 *
 * Tout est côté serveur (`GET /simulations/individual`) : recherche, filtres, tri, pages et
 * chiffres du bandeau. L'historique est cloisonné par pays : la liste en affiche UN, celui
 * de l'utilisateur au départ, à changer dans les filtres.
 */
@Component({
  selector: 'app-simulator-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe,
    ButtonComponent, DafCellDirective, DataTableComponent, EntityCardComponent, FieldMessageComponent, MetricCardComponent,
    PageComponent, PageHeaderComponent, PaginationComponent, SearchToolbarComponent, SkeletonComponent,
    PageGuideComponent, RowActionsMenuComponent, SimulationHistoryTabsComponent, NewSimulationHostComponent,
  ],
  templateUrl: './simulator-list.component.html',
  providers: [NewSimulationChooserService],
})
export class SimulatorListComponent implements OnInit {
  private readonly api        = inject(PayrollApiService);
  private readonly hr         = inject(HrProfileService);
  private readonly router     = inject(Router);
  private readonly currencySvc = inject(CurrencyService);
  private readonly route      = inject(ActivatedRoute);
  private readonly translate  = inject(TranslateService);
  private readonly paysNames  = inject(PaysNamesService);
  private readonly userStore  = inject(UserStore);
  private readonly notify     = inject(NotificationService);
  private readonly perms      = inject(PermissionService);
  private readonly listState  = inject(SimulatorListStateService);

  /** Présent seulement quand le tableau est rendu — passé à `[table]` de la barre. */
  readonly table = viewChild(DataTableComponent);

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  private readonly numberLocale = computed(() =>
    this.translate.currentLang() === 'en' ? 'en-US' : 'fr-FR');

  readonly canCreate = computed(() => this.perms.hasAny(PAYROLL_SIMULATOR_PERMISSIONS));
  private readonly chooser = inject(NewSimulationChooserService);

  readonly guideSteps = GUIDE_STEPS;

  // ── État ───────────────────────────────────────────────────────────────────
  /** Premier chargement seulement : squelette de page de la lib (`daf-page [loading]`). */
  readonly firstLoad = signal(true);
  readonly loading   = signal(false);
  readonly error     = signal<string | null>(null);
  readonly pageData  = signal<SimulationPageDto | null>(null);
  readonly rowsData  = computed(() => this.pageData()?.content ?? []);
  /** Répartition candidats / collaborateurs, sous « Simulations ce mois-ci » : nombre de
   *  simulations de chaque sujet, avec les mêmes filtres que la liste SAUF le sujet (les deux
   *  comptes restent visibles quand on filtre sur l'un). Deux requêtes d'une ligne : seul
   *  `totalElements` sert. */
  readonly candidateCount = signal<number | null>(null);
  readonly employeeCount  = signal<number | null>(null);

  readonly searchText     = signal('');
  /**
   * L'entité de la liste — UNE seule : l'historique est cloisonné par pays côté serveur, et
   * les tuiles font des moyennes de coût dans la devise de ce pays. Tirée des drapeaux de la
   * barre (`flagEntity` : un drapeau → ce pays ; aucun → le pays de l'utilisateur ;
   * plusieurs → le sien s'il est coché, sinon le premier coché). Le champ « Pays » du panneau
   * est retiré. null = pas encore connu.
   */
  private readonly headerPays = injectHeaderPays();
  readonly paysFilter     = computed<number | null>(() => flagEntity(
    this.headerPays(),
    this.userStore.currentUser()?.paysId ?? this.paysList()[0]?.id ?? null));
  private loadedPays: number | null | undefined = undefined;
  /** Changement de drapeaux : types de contrat et liste du nouveau pays (page 0). */
  private readonly followPays = effect(() => {
    const pays = this.paysFilter();
    untracked(() => {
      if (this.loadedPays === undefined || pays === this.loadedPays) return;
      this.loadedPays = pays;
      this.page.set(0);
      this.loadContractTypes();
      this.load();
    });
  });
  /** Contrats cochés (multi-sélection, filtrés côté serveur) ; vide = tous. */
  readonly contractFilter = signal<string[]>([]);
  readonly subjectFilter  = signal<string | null>(null);
  readonly modeFilter     = signal<string | null>(null);
  /** Seulement les résultats estimés (convergence partielle) — filtre et carte « À vérifier ». */
  readonly partialOnly    = signal(false);
  readonly sort           = signal<TableSort | null>(null);
  /** 0-indexé, comme `daf-pagination`. */
  readonly page     = signal(0);
  readonly pageSize = signal(20);
  /** Cartes (`grid`, par défaut — comme /finance/affaires) ou tableau (`list`) — bascule de
   *  la barre de recherche. Mêmes lignes, mêmes actions, autre présentation. */
  readonly viewMode = signal<'list' | 'grid'>('grid');

  /** Cartes puis tableau — même ordre que toutes les listes de la facturation. */
  readonly viewOptions = computed((): ToolbarToggleOption[] => [
    { id: 'grid', icon: 'grid_view',  tooltip: this.t('PAYROLL.SIMULATOR.LIST.VIEW_GRID') },
    { id: 'list', icon: 'table_rows', tooltip: this.t('PAYROLL.SIMULATOR.LIST.VIEW_LIST') },
  ]);

  setViewMode(id: string): void {
    this.viewMode.set(id === 'grid' ? 'grid' : 'list');
  }

  private readonly paysList      = signal<PaysDto[]>([]);
  private readonly contractTypes = signal<HrContractType[]>([]);
  readonly exportingId = signal<number | null>(null);

  readonly totalElements = computed(() => this.pageData()?.totalElements ?? 0);
  readonly totalPages    = computed(() => this.pageData()?.totalPages ?? 1);

  private readonly persistState = effect(() => {
    this.listState.save({
      searchText:     this.searchText(),
      paysFilter:     this.paysFilter(),
      contractFilter: this.contractFilter(),
      subjectFilter:  this.subjectFilter(),
      modeFilter:     this.modeFilter(),
      partialOnly:    this.partialOnly(),
      sort:           this.sort(),
      page:           this.page(),
      pageSize:       this.pageSize(),
      viewMode:       this.viewMode(),
    });
  });

  ngOnInit(): void {
    const s = this.listState.restore();
    if (s) {
      this.searchText.set(s.searchText);
      this.contractFilter.set(many(s.contractFilter));
      this.subjectFilter.set(s.subjectFilter);
      this.modeFilter.set(s.modeFilter);
      this.partialOnly.set(s.partialOnly ?? false);
      this.sort.set(s.sort);
      this.page.set(s.page);
      this.pageSize.set(s.pageSize);
      this.viewMode.set(s.viewMode ?? 'grid');
    }

    this.api.listPayrollPays()
      .pipe(catchError(() => of([] as PaysDto[])))
      .subscribe(list => {
        this.paysList.set(list);
        // Sans pays connu jusque-là, `paysFilter` retombe maintenant sur le premier de la liste.
        if (this.loadedPays == null && this.paysFilter() != null) {
          this.loadedPays = this.paysFilter();
          this.loadContractTypes();
          this.load();
        } else if (this.paysFilter() == null) {
          // Aucun pays lisible : pas de requête à attendre, la page s'affiche vide.
          this.firstLoad.set(false);
        }
      });
    this.loadedPays = this.paysFilter();
    this.loadContractTypes();
    this.load();
  }

  // ── Chargement ─────────────────────────────────────────────────────────────

  /** Les réponses d'une requête dépassée sont ignorées (`seq`). */
  private seq = 0;
  load(): void {
    const paysId = this.paysFilter();
    if (paysId == null) {
      // Pays pas encore connu : `listPayrollPays()` relance le chargement dès qu'il en choisit un.
      this.pageData.set(null);
      return;
    }
    const current = ++this.seq;
    this.loading.set(true);
    this.error.set(null);
    this.loadSubjectCounts(paysId, current);
    this.api.listSimulations({
      paysId,
      page: this.page(),
      size: this.pageSize(),
      contractType: this.contractFilter(),
      mode: this.modeFilter(),
      subject: this.subjectFilter(),
      search: this.searchText(),
      partialOnly: this.partialOnly(),
      sort: this.sortParam(),
    }).subscribe({
      next: p => {
        if (current !== this.seq) return;
        // Page restaurée devenue hors limites : retour à la première.
        if (!p.content.length && this.page() > 0) {
          this.page.set(0);
          this.load();
          return;
        }
        this.pageData.set(p);
        this.loading.set(false);
        this.firstLoad.set(false);
      },
      error: e => {
        if (current !== this.seq) return;
        this.pageData.set(null);
        this.error.set(e?.error?.detail ?? e?.error?.error ?? this.t('PAYROLL.SIMULATOR.LIST.ERROR'));
        this.loading.set(false);
        this.firstLoad.set(false);
      },
    });
  }

  private loadSubjectCounts(paysId: number, current: number): void {
    const base = {
      paysId, page: 0, size: 1,
      contractType: this.contractFilter(), mode: this.modeFilter(),
      search: this.searchText(), partialOnly: this.partialOnly(), sort: null,
    };
    for (const [subject, target] of [['CANDIDATE', this.candidateCount], ['EMPLOYEE', this.employeeCount]] as const) {
      this.api.listSimulations({ ...base, subject }).pipe(catchError(() => of(null))).subscribe(p => {
        if (current === this.seq) target.set(p?.totalElements ?? null);
      });
    }
  }

  private loadContractTypes(): void {
    this.hr.getContractTypes(this.paysFilter()).subscribe(types => this.contractTypes.set(types));
  }

  // ── Recherche, filtres, tri, pages ─────────────────────────────────────────

  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.page.set(0);
    this.load();
  }

  readonly filterFields = computed((): FilterField[] => [
    {
      name: 'contract',
      label: this.t('PAYROLL.SIMULATOR.LIST.FILTER.CONTRACT'),
      type: 'multiselect',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: this.contractTypes().map(c => ({ value: c.code, label: c.code })),
    },
    {
      name: 'subject',
      label: this.t('PAYROLL.SIMULATOR.LIST.FILTER.SUBJECT'),
      type: 'select',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: [
        { value: 'CANDIDATE', label: this.t('PAYROLL.SIMULATOR.LIST.SUBJECT.CANDIDATE') },
        { value: 'EMPLOYEE',  label: this.t('PAYROLL.SIMULATOR.LIST.SUBJECT.EMPLOYEE') },
      ],
    },
    {
      name: 'mode',
      label: this.t('PAYROLL.SIMULATOR.LIST.FILTER.MODE'),
      type: 'select',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: [
        { value: 'NET_TO_BRUT', label: this.t('PAYROLL.SIMULATOR.MODE.NET_TO_BRUT') },
        { value: 'BRUT_TO_NET', label: this.t('PAYROLL.SIMULATOR.MODE.BRUT_TO_NET') },
      ],
    },
    {
      name: 'convergence',
      label: this.t('PAYROLL.SIMULATOR.LIST.FILTER.CONVERGENCE'),
      type: 'select',
      placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
      options: [
        { value: 'PARTIAL', label: this.t('PAYROLL.SIMULATOR.LIST.FILTER.CONVERGENCE_PARTIAL') },
      ],
    },
  ]);

  readonly filterConfig = computed((): SearchToolbarFilterConfig => ({
    title:        this.t('PAYROLL.SIMULATOR.LIST.FILTER.TITLE'),
    applyLabel:   this.t('PAYROLL.SIMULATOR.LIST.FILTER.APPLY'),
    cancelLabel:  this.t('PAYROLL.SIMULATOR.LIST.FILTER.CANCEL'),
    resetLabel:   this.t('PAYROLL.SIMULATOR.LIST.FILTER.RESET'),
    triggerLabel: this.t('PAYROLL.SIMULATOR.LIST.FILTER.TRIGGER'),
    initialValues: {
      contract: this.contractFilter(),
      subject:  this.subjectFilter() ? [this.subjectFilter()!] : [],
      mode:     this.modeFilter() ? [this.modeFilter()!] : [],
      convergence: this.partialOnly() ? ['PARTIAL'] : [],
    },
  }));

  applyFilters(result: FilterResult): void {
    this.contractFilter.set(many(result['contract']));
    this.subjectFilter.set((result['subject'] as string | null) || null);
    this.modeFilter.set((result['mode'] as string | null) || null);
    this.partialOnly.set(result['convergence'] === 'PARTIAL');
    this.page.set(0);
    this.load();
  }

  onSort(event: Parameters<typeof toTableSort>[0]): void {
    this.sort.set(toTableSort(event));
    this.page.set(0);
    this.load();
  }

  private sortParam(): string | null {
    const s = this.sort();
    return s ? `${s.key},${s.dir}` : null;
  }

  goToPage(page: number): void {
    this.page.set(page);
    this.load();
  }

  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
    this.load();
  }

  // ── KPI ────────────────────────────────────────────────────────────────────

  /** Mirrors the backend's FxEntryConversionService.NATIVE_CURRENCY_BY_PAYS_ID (and the same
   *  override already applied in simulator.component.ts/employee-config.component.ts): Tunisia's
   *  platform "working currency" is stored as the accounting label "EUR", Egypt's as "USD" —
   *  neither is the REAL currency these figures are actually in (TND/EGP). Without this override,
   *  this list fell back to `localCurrency`/`pays.devise`, which still carries that fake label,
   *  and every card showed "EUR" for Tunisia regardless of what currency the amount is truly in. */
  private static readonly NATIVE_CURRENCY_BY_PAYS_ID: Record<number, string> = {
    179: 'TND', // Tunisie
    53: 'EGP',  // Egypte
  };

  readonly currency = computed(() => {
    const raw = this.rowsData().find(r => r.localCurrency)?.localCurrency
      ?? this.paysList().find(p => p.id === this.paysFilter())?.devise
      ?? '';
    const paysId = this.paysFilter() ?? this.rowsData().find(r => r.paysId != null)?.paysId;
    return (paysId != null ? SimulatorListComponent.NATIVE_CURRENCY_BY_PAYS_ID[paysId] : undefined) ?? raw;
  });

  /** Global display-currency pick (shell's `daf-radial-menu`, same `CurrencyService` as
   *  `/payroll/engine-results` and `simulator.component.ts`) -- this list never read it at all
   *  before, so switching currency in the shell's FAB had zero effect here while every other
   *  payroll screen reacted to it. `null` = show figures in their real native currency (today's
   *  behaviour). Only amounts passed through `money()` with an explicit currency convert -- the
   *  underlying data is never touched, only how it's displayed. */
  readonly displayCurrency = computed(() => this.currencySvc.display());

  /** Devise des montants affichés : le choix du shell s'il a un taux mensuel (finance, via
   *  `CurrencyService`) pour `month`, sinon la devise réelle. `month` (« 2026-03 ») = mois de
   *  création de la simulation enregistrée ; absent = mois en cours (tuiles de synthèse, qui
   *  mélangent plusieurs simulations). */
  effectiveCurrency(month?: string | null): string {
    const display = this.displayCurrency();
    const trueCurrency = this.currency();
    if (!display || display === trueCurrency) return trueCurrency;
    return this.currencySvc.canConvert(trueCurrency, display, month) ? display : trueCurrency;
  }

  /** « ≈ » quand la conversion de `month` repose sur un taux provisoire. */
  private approxPrefix(month?: string | null): string {
    const from = this.currency(), to = this.effectiveCurrency(month);
    return from && to !== from && this.currencySvc.isApproximate(from, to, month) ? '≈ ' : '';
  }

  private readonly summary = computed(() => this.pageData()?.summary ?? null);

  // Quatre tuiles de RÉSULTAT, aucune cliquable : le filtrage passe par le panneau Filtres
  // (Sujet, Fiabilité…). Ordre de lecture d'un financier : ce que coûte 1 de net, l'enveloppe
  // de coût des profils simulés, le volume, la fiabilité.

  // 1 · Coefficient de charge moyen — comparé au mois précédent. Un ratio qui monte veut dire
  //     que les charges pèsent plus : la flèche monte, mais rien n'est peint en « bien ».
  readonly kpiAvgRatio = computed(() => {
    const r = this.summary()?.avgRatio;
    return r == null ? '—' : `× ${this.money(r, 2)}`;
  });
  readonly kpiRatioDelta = computed((): MetricDelta | null => {
    const s = this.summary();
    if (!s) return null;
    if (s.prevMonthAvgRatio == null) {
      return { value: this.t('PAYROLL.SIMULATOR.LIST.KPI.RATIO_NO_PREV'), direction: 'neutral' };
    }
    const cur = s.avgRatio ?? s.prevMonthAvgRatio;
    return {
      value: this.t('PAYROLL.SIMULATOR.LIST.KPI.RATIO_PREV', { ratio: this.money(s.prevMonthAvgRatio, 2) }),
      direction: cur > s.prevMonthAvgRatio ? 'up' : cur < s.prevMonthAvgRatio ? 'down' : 'neutral',
    };
  });

  // 2 · Coût employeur mensuel — la FOURCHETTE des profils simulés (l'enveloppe), la moyenne
  //     en second : une moyenne seule de profils sans rapport ne parle pas.
  readonly kpiCostRange = computed(() => {
    const s = this.summary();
    if (!s || s.minLoadedCost == null || s.maxLoadedCost == null) return '—';
    const cur = this.currency();
    return s.minLoadedCost === s.maxLoadedCost
      ? this.money(s.minLoadedCost, 0, cur)
      // Le minimum est converti comme le maximum ; unité et « ≈ » une seule fois pour la fourchette.
      : `${this.money(s.maxLoadedCost, 0, cur).startsWith('≈ ') ? '≈ ' : ''}${
          this.money(s.minLoadedCost, 0, cur, false).replace(/^≈ /, '')} – ${
          this.money(s.maxLoadedCost, 0, cur).replace(/^≈ /, '')}`;
  });
  readonly kpiCostAvg = computed((): MetricDelta | null => {
    const avg = this.summary()?.avgLoadedCost;
    return avg == null ? null : {
      value: this.t('PAYROLL.SIMULATOR.LIST.KPI.COST_AVG', { amount: this.money(avg, 0, this.currency()) }),
      direction: 'neutral',
    };
  });

  // 3 · Simulations ce mois-ci — tendance vs le mois précédent, puis la répartition
  //     candidats / collaborateurs (comptes `loadSubjectCounts`, hors filtre Sujet).
  readonly kpiMonth = computed(() => String(this.summary()?.monthCount ?? 0));
  readonly kpiMonthDelta = computed((): MetricDelta | null => {
    const s = this.summary();
    if (!s) return null;
    const diff = s.monthCount - s.prevMonthCount;
    const c = this.candidateCount(), e = this.employeeCount();
    const trend = this.t('PAYROLL.SIMULATOR.LIST.KPI.MONTH_DELTA', { diff: (diff > 0 ? '+' : '') + diff });
    return {
      value: c == null || e == null
        ? trend
        : `${trend} · ${this.t('PAYROLL.SIMULATOR.LIST.KPI.SUBJECTS_SPLIT', { candidates: c, employees: e })}`,
      direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'neutral',
    };
  });

  // 4 · Résultats approximatifs — « 3 sur 45 » (convergence partielle) : la fiabilité des
  //     chiffres. Information seule ; le filtre est « Fiabilité » du panneau.
  readonly kpiPartial = computed(() => {
    const s = this.summary();
    return s ? this.t('PAYROLL.SIMULATOR.LIST.KPI.PARTIAL_VALUE', { count: s.partialCount, total: s.total }) : '—';
  });
  readonly kpiPartialDelta = computed((): MetricDelta | null => {
    const s = this.summary();
    if (!s) return null;
    return {
      value: this.t(s.partialCount ? 'PAYROLL.SIMULATOR.LIST.KPI.PARTIAL_SUB' : 'PAYROLL.SIMULATOR.LIST.KPI.PARTIAL_NONE'),
      direction: 'neutral',
    };
  });

  // Options des tuiles : `help` = description affichée au survol de la tuile (même usage que
  // /finance/treasury et /payroll/engine-results). En `computed` pour se retraduire au
  // changement de langue.
  readonly kpiRatioOptions = computed((): MetricCardOptions => ({
    icon: 'balance', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10',
    help: this.t('PAYROLL.SIMULATOR.LIST.KPI.AVG_RATIO_HELP'),
  }));
  readonly kpiCostOptions = computed((): MetricCardOptions => ({
    icon: 'account_balance_wallet', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
    help: this.t('PAYROLL.SIMULATOR.LIST.KPI.COST_HELP'),
  }));
  readonly kpiMonthOptions = computed((): MetricCardOptions => ({
    icon: 'calendar_month', iconColor: 'text-primary', iconBg: 'bg-primary/10',
    help: this.t('PAYROLL.SIMULATOR.LIST.KPI.MONTH_HELP'),
  }));
  readonly kpiPartialOptions = computed((): MetricCardOptions => {
    const n = this.summary()?.partialCount ?? 0;
    return {
      icon: n ? 'warning' : 'task_alt',
      iconColor: n ? 'text-warning' : 'text-success',
      iconBg: n ? 'bg-warning/10' : 'bg-success/10',
      valueColor: n ? 'text-warning' : undefined,
      help: this.t('PAYROLL.SIMULATOR.LIST.KPI.PARTIAL_HELP'),
      // Dernière tuile de la rangée : l'info-bulle s'ouvre vers le haut pour ne pas
      // déborder à droite (comme la dernière tuile de /finance/treasury).
      helpPlacement: 'top',
    };
  });

  // ── Tableau ────────────────────────────────────────────────────────────────

  readonly columns = computed((): TableColumn[] => {
    return [
      { key: 'simulatedAt',  label: this.t('PAYROLL.SIMULATOR.LIST.COL.DATE'), type: 'date',
        format: { locale: this.numberLocale(), dateStyle: 'short', timeStyle: 'short' }, sortable: true },
      { key: 'subject',      label: this.t('PAYROLL.SIMULATOR.LIST.COL.SUBJECT'), sortable: true },
      { key: 'poste',        label: this.t('PAYROLL.SIMULATOR.LIST.COL.POSTE'), sortable: true },
      { key: 'contractType', label: this.t('PAYROLL.SIMULATOR.LIST.COL.CONTRACT'), sortable: true },
      { key: 'mode',         label: this.t('PAYROLL.SIMULATOR.LIST.COL.MODE'), type: 'badge', sortable: true },
      // Montants convertis dans la devise d'affichage et suivis de leur devise, comme sur les
      // cartes (`money()`) — le tableau montrait les montants bruts, sans conversion ni unité.
      // Le tri reste serveur, sur le montant d'origine (`?sort=gross,…`).
      { key: 'gross',        label: this.t('PAYROLL.SIMULATOR.LIST.COL.GROSS'), align: 'right', sortable: true },
      { key: 'net',          label: this.t('PAYROLL.SIMULATOR.LIST.COL.NET'), align: 'right' },
      { key: 'loadedCost',   label: this.t('PAYROLL.SIMULATOR.LIST.COL.LOADED_COST'), align: 'right', sortable: true },
      { key: 'costNetRatio', label: this.t('PAYROLL.SIMULATOR.LIST.COL.RATIO'), type: 'number', align: 'right',
        format: { locale: this.numberLocale(), minimumFractionDigits: 2, maximumFractionDigits: 2, prefix: '× ' }, sortable: true },
      // Convergence du calcul — la carte la signale par sa couleur (« pending » si partielle).
      // Pas de clé de tri serveur pour ce champ.
      { key: 'convergence',  label: this.t('PAYROLL.SIMULATOR.LIST.COL.CONVERGENCE'), type: 'badge' },
      { key: 'author',       label: this.t('PAYROLL.SIMULATOR.LIST.COL.AUTHOR') },
      rowMenuColumn(),
    ];
  });

  readonly rows = computed((): TableRow[] => {
    const currency = this.currency();
    return this.rowsData().map(r => {
      // Simulation enregistrée : taux mensuel de son mois de création.
      const month = monthOfDate(r.simulatedAt);
      return {
      id:           r.id,
      simulatedAt:  r.simulatedAt,
      subject:      this.subjectLabel(r),
      poste:        r.poste || '—',
      contractType: r.contractType || '—',
      mode: {
        label: this.t(`PAYROLL.SIMULATOR.MODE.${r.mode === 'BRUT_TO_NET' ? 'BRUT_TO_NET' : 'NET_TO_BRUT'}`),
        options: { variant: r.mode === 'BRUT_TO_NET' ? 'secondary' : 'primary', size: 'sm' },
      } satisfies BadgeCell,
      gross:        this.money(r.gross, 0, currency, true, month),
      net:          this.money(r.netPaid, 0, currency, true, month),
      loadedCost:   this.money(r.loadedCost, 0, currency, true, month),
      costNetRatio: r.costNetRatio,
      convergence: {
        label: this.t(r.convergenceOk === false
          ? 'PAYROLL.SIMULATOR.LIST.COL.CONVERGENCE_PARTIAL'
          : 'PAYROLL.SIMULATOR.LIST.COL.CONVERGENCE_OK'),
        options: { variant: r.convergenceOk === false ? 'warning' : 'success', size: 'sm', dot: true },
      } satisfies BadgeCell,
      author:       r.simulatedByName || '—',
      };
    });
  });

  readonly tableConfig = computed((): TableConfig => ({
    showHeader: false,
    hoverable: true,
    emptyMessage: this.paysFilter() == null
      ? this.t('PAYROLL.SIMULATOR.LIST.EMPTY_NO_PAYS')
      : this.t('PAYROLL.SIMULATOR.LIST.EMPTY'),
    loading: this.loading() && !this.rowsData().length,
    skeletonRows: 5,
    ...tableTools(this.translate),
    ...delegatedSort(untracked(this.sort)),
  }));

  /** Actions de ligne, dans le menu ⋮ de la colonne `_actions` — ouvrir le menu ne
   *  déclenche pas `rowClick`. Lit `exportingId` : l'entrée Excel se grise pendant l'export. */
  readonly rowActions = computed((): TableAction[] => {
    this.exportingId();
    return [
      { id: 'open', icon: 'visibility', tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.OPEN'),
        onClick: row => this.open(row['id'] as number) },
      { id: 'duplicate', icon: 'content_copy', tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.DUPLICATE'),
        hidden: () => !this.canCreate(),
        onClick: row => this.duplicate(row['id'] as number) },
      { id: 'xlsx', icon: 'description', tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.EXPORT_XLSX'),
        disabled: row => this.exportingId() === row['id'],
        onClick: row => this.exportXlsx(row['id'] as number) },
    ];
  });

  // ── Vue cartes ─────────────────────────────────────────────────────────────

  readonly cards = computed(() => {
    const currency = this.currency();
    const dateFmt = new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' });
    return this.rowsData().map(r => {
      // Simulation enregistrée : taux mensuel de son mois de création.
      const month = monthOfDate(r.simulatedAt);
      const unit = this.effectiveCurrency(month);
      const subject = this.subjectLabel(r);
      const actions: EntityCardAction[] = [];
      if (this.canCreate()) {
        actions.push({ id: 'duplicate', icon: 'content_copy',
          tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.DUPLICATE'),
          callback: () => this.duplicate(r.id) });
      }
      actions.push({ id: 'xlsx', icon: 'description',
        tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.EXPORT_XLSX'),
        callback: () => this.exportXlsx(r.id) });
      return {
        id: r.id,
        options: {
          // Comme /finance/affaires : carte vitrée, sans `image` — la lib ne dessine alors
          // pas de pastille d'avatar et le titre prend toute la largeur de la carte.
          variant: 'glass',
          clickable: true,
          metadata: {
            title: subject,
            subtitle: [r.poste, r.contractType, dateFmt.format(new Date(r.simulatedAt))]
              .filter(Boolean).join(' · '),
            // Convergence partielle = résultat estimé : la carte le signale en « pending ».
            status: r.convergenceOk === false ? 'pending' : 'active',
            statusLabel: this.t(`PAYROLL.SIMULATOR.MODE.${r.mode === 'BRUT_TO_NET' ? 'BRUT_TO_NET' : 'NET_TO_BRUT'}`),
          },
          metricsColumns: 2,
          metrics: [
            { label: this.t('PAYROLL.SIMULATOR.LIST.COL.GROSS'), value: this.money(r.gross, 0, currency, false, month), unit },
            { label: this.t('PAYROLL.SIMULATOR.LIST.COL.NET'), value: this.money(r.netPaid, 0, currency, false, month), unit },
            { label: this.t('PAYROLL.SIMULATOR.LIST.COL.LOADED_COST'), value: this.money(r.loadedCost, 0, currency, false, month), unit },
            { label: this.t('PAYROLL.SIMULATOR.LIST.COL.RATIO'),
              value: r.costNetRatio == null ? '—' : `× ${this.money(r.costNetRatio, 2)}` },
          ],
          actions,
          viewLabel: this.t('PAYROLL.SIMULATOR.LIST.ACTION.OPEN'),
        } satisfies EntityCardOptions,
      };
    });
  });

  /** Emplacements de squelette pendant le chargement de la vue cartes — une page pleine,
   *  bornée à 9 (trois rangées) pour ne pas dessiner 100 blocs. */
  readonly skeletonSlots = computed(() =>
    Array.from({ length: Math.min(9, Math.max(3, this.pageSize())) }, (_, i) => i));

  private subjectLabel(r: SimulationListItemDto): string {
    if (r.profileUserId != null) {
      return r.subjectLabel || this.t('PAYROLL.SIMULATOR.LIST.SUBJECT.EMPLOYEE_ID', { id: r.profileUserId });
    }
    return r.subjectLabel || this.t('PAYROLL.SIMULATOR.LIST.SUBJECT.UNNAMED_CANDIDATE');
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  /** « Nouvelle simulation » : pop-up Individuelle / Cohorte, puis le formulaire choisi. */
  newSimulation(): void {
    this.chooser.open();
  }

  open(id: number): void {
    this.router.navigate([id], { relativeTo: this.route });
  }

  duplicate(id: number): void {
    this.router.navigate(['new'], { relativeTo: this.route, queryParams: { from: id } });
  }

  exportXlsx(id: number): void {
    if (this.exportingId() != null) return;
    this.exportingId.set(id);
    this.api.downloadSimulationXlsx(id, this.translate.currentLang() || 'fr').subscribe({
      next: blob => {
        this.exportingId.set(null);
        saveBlob(blob, `simulation-${id}.xlsx`);
      },
      error: err => {
        this.exportingId.set(null);
        readBlobError(err, this.t('PAYROLL.SIMULATOR.RESULT.EXPORT_ERROR'))
          .then(msg => this.notify.error(msg));
      },
    });
  }

  /** `currency` must be the amount's REAL currency (`this.currency()`) for conversion to kick
   *  in -- passing '' (ratios, coefficients) always skips conversion, same convention as
   *  `simulator.component.ts`'s own `money()`. `embedUnit=false` returns the converted number
   *  alone (for card metrics, which show the unit in their own separate `unit:` slot and would
   *  otherwise display it twice). */
  private money(value: number | null | undefined, decimals: number, currency = '', embedUnit = true,
                month?: string | null): string {
    if (value == null || Number.isNaN(value)) return '—';
    let amount = value;
    let shown = currency;
    let prefix = '';
    if (currency && currency === this.currency()) {
      // Taux mensuel finance de `month` (mois de création de la simulation ; absent = mois en
      // cours), « ≈ » si ce taux est provisoire.
      shown = this.effectiveCurrency(month);
      if (shown !== currency) {
        amount = this.currencySvc.convert(value, currency, shown, month);
        prefix = this.approxPrefix(month);
      }
    }
    const s = new Intl.NumberFormat(this.numberLocale(), {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    }).format(amount);
    return prefix + (embedUnit && shown ? `${s} ${shown}` : s);
  }
}

import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, of } from 'rxjs';
import { fetchAllPages } from '../fetch-all-pages.util';
import { dayRange, distinctSorted, inDayRange, rangeSeed } from '../filter-utils';
import {
  ButtonComponent,
  EntityCardComponent,
  PageComponent,
  PageHeaderComponent,
  PaginationComponent,
  PermissionService,
  SearchToolbarComponent,
  SkeletonComponent,
  type EntityCardAction,
  type EntityCardOptions,
  type FilterField,
  type FilterResult,
  type SearchToolbarFilterConfig,
} from '@khalilrebhiitec/daf360';
import {
  PayrollApiService,
  type PaysDto,
  type SimulationListItemDto,
} from '../../core/payroll-api.service';
import { CandidateSimulationService, type CandidateSimulationSummaryDto } from '../../core/candidate-simulation.service';
import { CohortHistoryService, type CohortHistoryEntry } from '../../modules/cohort/cohort-history.service';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { monthOfDate } from '../../core/currency.service';
import { flagEntity, injectHeaderPays } from '../../core/header-pays';
import { UserStore } from '../../core/user.store';
import { NotificationService } from '../../core/notification.service';
import { PAYROLL_SIMULATOR_PERMISSIONS } from '../../core/payroll-nav';
import { readBlobError, saveBlob } from '../blob-download';
import { NewSimulationChooserService } from './new-simulation-chooser.service';
import { NewSimulationHostComponent } from './new-simulation-host.component';

type Kind = 'individual' | 'cohort' | 'offers';

/** Filtres en multi-sélection calculés sur les cartes chargées (en plus du type et de la période). */
const FACETS = ['poste', 'contract', 'grade', 'discipline', 'mode', 'status', 'author'] as const;
type Facet = typeof FACETS[number];

function many(v: unknown): string[] {
  return (Array.isArray(v) ? v : v == null ? [] : [v]).map(x => String(x ?? '').trim()).filter(Boolean);
}

interface HistoryCard {
  key: string;
  kind: Kind;
  /** Date de tri (ISO) : la plus récente en tête, tous types confondus. */
  at: string;
  search: string;
  /** Valeurs filtrables de la carte (absentes pour un type qui n'a pas ce champ). */
  facets: Partial<Record<Facet, string>>;
  options: EntityCardOptions;
  open: () => void;
}

/** Codes de `GET /simulations/individual` (liste des simulations individuelles). */
const INDIVIDUAL_LIST_PERMISSIONS = ['PAYROLL_VIEW_INDIVIDUAL', 'PAYROLL_VIEW_AGGREGATE'];

/**
 * `/payroll/simulations` — « Historique » des simulations (2026-12-28) : UNE seule liste de
 * cartes, simulations individuelles, cohortes et offres candidats mêlées, la plus récente en
 * tête. Le type est la pastille en haut à droite de chaque carte (Individuelle / Cohorte /
 * Offre) ; le détail de la carte reste celui de l'ancienne liste de son type, et un clic
 * ouvre sa fiche (/payroll/simulator/:id, /payroll/cohort/:id, /payroll/candidate-simulation/:id).
 */
@Component({
  selector: 'app-simulation-history-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, ButtonComponent, EntityCardComponent, PageComponent, PageHeaderComponent,
            PaginationComponent, SearchToolbarComponent, SkeletonComponent, NewSimulationHostComponent],
  providers: [NewSimulationChooserService],
  template: `
<daf-page>
  <daf-page-header
    [title]="'PAYROLL.SIM_HISTORY.TITLE' | translate"
    [subtitle]="'PAYROLL.SIM_HISTORY.SUBTITLE' | translate">
    @if (chooser.canCreate()) {
      <daf-button pageActions
        [options]="{ variant: 'teal', label: ('PAYROLL.SIM_HISTORY.NEW_BTN' | translate), iconStart: 'add' }"
        (onClick)="chooser.open()" />
    }
  </daf-page-header>

  <daf-search-toolbar
    [placeholder]="'PAYROLL.SIM_HISTORY.SEARCH' | translate"
    [value]="searchText()"
    [debounce]="300"
    (valueChange)="onSearch($event)"
    [filterFields]="filterFields()"
    [filterConfig]="filterConfig()"
    (filterApply)="applyFilters($event)" />

  <div class="grid grid-cols-3 gap-5 transition-opacity" [class.opacity-60]="loading() && pageCards().length > 0">
    @if (loading() && !pageCards().length) {
      @for (i of [0, 1, 2, 3, 4, 5]; track i) {
        <daf-skeleton variant="block" radius="xl" width="100%" height="248px" />
      }
    } @else {
      @for (card of pageCards(); track card.key) {
        <daf-entity-card [options]="card.options" (cardClick)="card.open()" (viewClick)="card.open()" />
      } @empty {
        <div class="col-span-full flex flex-col items-center gap-2 rounded-xl
                    border border-dashed border-outline-variant/50 px-6 py-14
                    text-center text-on-surface-variant">
          <span class="material-symbols-outlined text-[40px] text-outline-variant">search_off</span>
          <p class="text-body-md">{{ 'PAYROLL.SIM_HISTORY.EMPTY' | translate }}</p>
        </div>
      }
    }
  </div>

  <daf-pagination
    [currentPage]="page()"
    [totalPages]="totalPages()"
    [totalElements]="filtered().length"
    [pageSize]="pageSize()"
    [pageSizeOptions]="[12, 24, 48, 96]"
    [perPageLabel]="'PAYROLL.COMMON.PAGINATION.PER_PAGE' | translate"
    [summaryLabel]="'PAYROLL.COMMON.PAGINATION.SUMMARY' | translate"
    [firstPageLabel]="'PAYROLL.COMMON.PAGINATION.FIRST' | translate"
    [lastPageLabel]="'PAYROLL.COMMON.PAGINATION.LAST' | translate"
    [config]="{ showFirstLast: true }"
    (pageChange)="page.set($event)"
    (pageSizeChange)="pageSize.set($event); page.set(0)" />
</daf-page>

<!-- Calculatrices « Nouvelle simulation » (pop-up) : la liste se recharge après un enregistrement. -->
<app-new-simulation-host (saved)="reload()" />
  `,
})
export class SimulationHistoryPageComponent {
  readonly chooser = inject(NewSimulationChooserService);
  private readonly api        = inject(PayrollApiService);
  private readonly candSvc    = inject(CandidateSimulationService);
  private readonly history    = inject(CohortHistoryService);
  private readonly fx         = inject(PayrollFxDisplayService);
  private readonly perms      = inject(PermissionService);
  private readonly userStore  = inject(UserStore);
  private readonly notify     = inject(NotificationService);
  private readonly translate  = inject(TranslateService);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly headerPays = injectHeaderPays();

  readonly canCreate    = computed(() => this.perms.hasAny(PAYROLL_SIMULATOR_PERMISSIONS));
  private readonly canIndividual = computed(() => this.perms.hasAny(INDIVIDUAL_LIST_PERMISSIONS));
  private readonly canCohort     = computed(() => this.perms.hasAny(['PAYROLL_RUN_SIMULATION']));
  private readonly canOffers     = computed(() => this.perms.hasAny(['PAYROLL_VIEW_RESULTS']));

  // ── Données ───────────────────────────────────────────────────────────────
  private readonly paysList    = signal<PaysDto[]>([]);
  private readonly individuals = signal<SimulationListItemDto[]>([]);
  private readonly candidates  = signal<CandidateSimulationSummaryDto[]>([]);
  private readonly pendingLoads = signal(0);
  readonly loading = computed(() => this.pendingLoads() > 0);
  private readonly exportingId = signal<number | null>(null);

  /** Pays des drapeaux de la barre (un seul : le sien s'il est coché, sinon le premier). */
  private readonly paysFilter = computed<number | null>(() => flagEntity(
    this.headerPays(), this.userStore.currentUser()?.paysId ?? this.paysList()[0]?.id ?? null));

  // ── Recherche, filtre, pages ──────────────────────────────────────────────
  readonly searchText = signal('');
  /** Types cochés (multi-sélection) ; vide = tous. */
  readonly kindFilter = signal<Kind[]>([]);
  /** Période (date de la simulation / de la dernière offre), bornes incluses. */
  readonly periodFilter = signal<Date[] | null>(null);
  /** Valeurs cochées par filtre ; un filtre posé écarte les cartes qui n'ont pas ce champ. */
  readonly facetFilter = signal<Partial<Record<Facet, string[]>>>({});
  readonly page       = signal(0);
  readonly pageSize   = signal(12);

  constructor() {
    this.api.listPayrollPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(l => this.paysList.set(l));
    if (untracked(this.canCohort)) this.history.refresh();
    // Changement de drapeaux : tout se recharge pour le nouveau pays.
    effect(() => {
      const pays = this.paysFilter();
      const header = this.headerPays();
      untracked(() => this.load(pays, header ?? null));
    });
  }

  reload(): void {
    this.load(this.paysFilter(), this.headerPays() ?? null);
    if (this.canCohort()) this.history.refresh();
  }

  private load(pays: number | null, header: string | null): void {
    this.page.set(0);
    if (this.canIndividual() && pays != null) {
      this.pendingLoads.update(n => n + 1);
      // TOUTES les pages (100 au plus par page côté serveur) : recherche, filtre « Type » et
      // pagination se font ici, sur les cartes des trois sources mêlées — avec la seule
      // première page, les simulations au-delà des 100 dernières étaient introuvables.
      fetchAllPages<SimulationListItemDto>((page, size) =>
        this.api.listSimulations({ paysId: pays, page, size }), 100)
        .pipe(catchError(() => of([] as SimulationListItemDto[])))
        .subscribe(list => { this.individuals.set(list); this.pendingLoads.update(n => n - 1); });
    } else {
      this.individuals.set([]);
    }
    if (this.canOffers()) {
      this.pendingLoads.update(n => n + 1);
      this.candSvc.getCandidatesWithHistory(header)
        .pipe(catchError(() => of([] as CandidateSimulationSummaryDto[])))
        .subscribe(l => { this.candidates.set(l); this.pendingLoads.update(n => n - 1); });
    } else {
      this.candidates.set([]);
    }
  }

  // ── Cartes ────────────────────────────────────────────────────────────────
  private readonly allCards = computed((): HistoryCard[] => {
    this.translate.currentLang();
    const cards = [
      ...this.individuals().map(r => this.individualCard(r)),
      ...(this.canCohort() ? this.cohortRows().map(r => this.cohortCard(r.e, r.simId, r.versions)) : []),
      ...this.candidates().map(c => this.offerCard(c)),
    ];
    return cards.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  });

  /** Cohortes du pays : une carte par simulation (même périmètre), avec sa dernière version. */
  private readonly cohortRows = computed(() => {
    const pays = this.paysFilter();
    const groups = new Map<string, CohortHistoryEntry[]>();
    for (const e of this.history.savedEntries()) {
      if (pays != null && e.paysId !== pays) continue;
      const k = CohortHistoryService.scopeKey(e);
      groups.set(k, [...(groups.get(k) ?? []), e]);
    }
    return [...groups.values()].map(list => ({
      e: list[0],
      simId: list.reduce((m, x) => x.createdAt < m.createdAt ? x : m).id,
      versions: list.length,
    }));
  });

  readonly filtered = computed(() => {
    const q = this.searchText().trim().toLowerCase();
    const kind = this.kindFilter();
    const period = dayRange(this.periodFilter());
    const facets = Object.entries(this.facetFilter()).filter(([, v]) => v?.length) as [Facet, string[]][];
    return this.allCards().filter(c => (kind.length === 0 || kind.includes(c.kind))
      && (!q || c.search.includes(q))
      && inDayRange(c.at, period)
      && facets.every(([k, vals]) => c.facets[k] != null && vals.includes(c.facets[k]!)));
  });
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  readonly pageCards = computed(() => {
    const start = this.page() * this.pageSize();
    return this.filtered().slice(start, start + this.pageSize());
  });

  /** Options d'un filtre : valeurs présentes sur les cartes (libellé = valeur, sauf mode/statut). */
  private facetOptions(k: Facet): { value: string; label: string }[] {
    return distinctSorted(this.allCards().map(c => c.facets[k])).map(v => ({ value: v, label: this.facetLabel(k, v) }));
  }
  private facetLabel(k: Facet, v: string): string {
    if (k === 'mode')   return this.t(`PAYROLL.SIMULATOR.MODE.${v}`);
    if (k === 'status') return this.t(`PAYROLL.CANDIDATE_SIMULATION.STATUS.${v}`);
    return v;
  }

  readonly filterFields = computed((): FilterField[] => [{
    name: 'kind', label: this.t('PAYROLL.SIM_HISTORY.FILTER_KIND'), type: 'multiselect',
    placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
    options: [
      ...(this.canIndividual() ? [{ value: 'individual', label: this.t('PAYROLL.SIM_HISTORY.KIND.INDIVIDUAL') }] : []),
      ...(this.canCohort()     ? [{ value: 'cohort',     label: this.t('PAYROLL.SIM_HISTORY.KIND.COHORT') }] : []),
      ...(this.canOffers()     ? [{ value: 'offers',     label: this.t('PAYROLL.SIM_HISTORY.KIND.OFFER') }] : []),
    ],
  }, {
    name: 'period', label: this.t('PAYROLL.SIM_HISTORY.FILTER.PERIOD'), type: 'daterange',
  },
  ...FACETS.map((k): FilterField => ({
    name: k, label: this.t(`PAYROLL.SIM_HISTORY.FILTER.${k.toUpperCase()}`), type: 'multiselect',
    searchable: k !== 'mode' && k !== 'status',
    placeholder: this.t('PAYROLL.SIMULATOR.LIST.FILTER.ALL'),
    options: this.facetOptions(k),
  })).filter(f => (f as { options: unknown[] }).options.length > 0)]);
  readonly filterConfig = computed((): SearchToolbarFilterConfig => ({
    title:        this.t('PAYROLL.SIMULATOR.LIST.FILTER.TITLE'),
    applyLabel:   this.t('PAYROLL.SIMULATOR.LIST.FILTER.APPLY'),
    cancelLabel:  this.t('PAYROLL.SIMULATOR.LIST.FILTER.CANCEL'),
    resetLabel:   this.t('PAYROLL.SIMULATOR.LIST.FILTER.RESET'),
    triggerLabel: this.t('PAYROLL.SIMULATOR.LIST.FILTER.TRIGGER'),
    initialValues: {
      kind: this.kindFilter(),
      period: this.periodFilter(),
      ...Object.fromEntries(FACETS.map(k => [k, this.facetFilter()[k] ?? []])),
    },
  }));

  onSearch(v: string): void { this.searchText.set(v ?? ''); this.page.set(0); }
  applyFilters(r: FilterResult): void {
    const v = r['kind'];
    this.kindFilter.set(many(v) as Kind[]);
    this.periodFilter.set(rangeSeed(r['period']));
    this.facetFilter.set(Object.fromEntries(FACETS.map(k => [k, many(r[k])])));
    this.page.set(0);
  }

  // ── Une carte par type ────────────────────────────────────────────────────
  private individualCard(r: SimulationListItemDto): HistoryCard {
    const month = monthOfDate(r.simulatedAt);
    const src = r.localCurrency, unit = this.fx.target(src, month) ?? src ?? '';
    const money = (v: number | null | undefined) => v == null ? '—'
      : this.fx.approxPrefix(src, month) + this.num(this.fx.convert(v, src, month), 0);
    const title = r.subjectLabel || (r.profileUserId != null
      ? this.t('PAYROLL.SIMULATOR.LIST.SUBJECT.EMPLOYEE_ID', { id: r.profileUserId })
      : this.t('PAYROLL.SIMULATOR.LIST.SUBJECT.UNNAMED_CANDIDATE'));
    const subtitle = [this.t(`PAYROLL.SIMULATOR.MODE.${r.mode === 'BRUT_TO_NET' ? 'BRUT_TO_NET' : 'NET_TO_BRUT'}`),
      r.poste, r.contractType, this.dateTime(r.simulatedAt)].filter(Boolean).join(' · ');
    const actions: EntityCardAction[] = [];
    if (this.canCreate()) {
      actions.push({ id: 'duplicate', icon: 'content_copy', tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.DUPLICATE'),
        callback: () => this.go(['simulator', 'new'], { from: r.id }) });
    }
    actions.push({ id: 'xlsx', icon: 'description', tooltip: this.t('PAYROLL.SIMULATOR.LIST.ACTION.EXPORT_XLSX'),
      callback: () => this.exportXlsx(r.id) });
    return {
      key: 'i' + r.id, kind: 'individual', at: r.simulatedAt,
      facets: { poste: r.poste ?? undefined, contract: r.contractType ?? undefined, grade: r.grade ?? undefined,
                discipline: r.discipline ?? undefined, mode: r.mode ?? undefined, author: r.simulatedByName ?? undefined },
      search: `${title} ${subtitle}`.toLowerCase(),
      open: () => this.go(['simulator', r.id]),
      options: {
        variant: 'glass', clickable: true,
        metadata: { title, subtitle, status: 'active', statusLabel: this.t('PAYROLL.SIM_HISTORY.KIND.INDIVIDUAL') },
        metricsColumns: 2,
        metrics: [
          { label: this.t('PAYROLL.SIMULATOR.LIST.COL.GROSS'), value: money(r.gross), unit },
          { label: this.t('PAYROLL.SIMULATOR.LIST.COL.NET'), value: money(r.netPaid), unit },
          { label: this.t('PAYROLL.SIMULATOR.LIST.COL.LOADED_COST'), value: money(r.loadedCost), unit },
          { label: this.t('PAYROLL.SIMULATOR.LIST.COL.RATIO'),
            value: r.costNetRatio == null ? '—' : `× ${this.num(r.costNetRatio, 2)}` },
        ],
        actions,
        viewLabel: this.t('PAYROLL.SIMULATOR.LIST.ACTION.OPEN'),
      },
    };
  }

  private cohortCard(e: CohortHistoryEntry, simId: number, versions: number): HistoryCard {
    const f = CohortHistoryService.figures(e);
    const month = monthOfDate(e.createdAt);
    const src = f.currency ?? null, unit = this.fx.target(src, month) ?? '';
    const ap = this.fx.approxPrefix(src, month);
    const cv = (v: number | null | undefined) => this.fx.convertOrNull(v, src, month);
    const withAp = (s: string) => s === '—' ? s : ap + s;
    const change = e.changeType === 'PERCENT' ? this.pct(e.changeValue)
      : e.changeValue == null ? '—' : ap + this.signed(cv(e.changeValue), unit);
    const subtitle = [
      this.t(e.scopeMode === 'EMPLOYEE' ? 'PAYROLL.COHORT.SCOPE_EMPLOYEE' : 'PAYROLL.COHORT.SCOPE_GROUP'),
      `${change} ${this.t(e.salaryBase === 'GROSS' ? 'PAYROLL.COHORT.BASE_GROSS_OF' : 'PAYROLL.COHORT.BASE_NET_OF')}`,
      this.dateTime(e.createdAt),
      ...(versions > 1 ? [this.t('PAYROLL.COHORT.LIST.VERSIONS', { n: versions })] : []),
    ].join(' · ');
    return {
      key: 'c' + simId, kind: 'cohort', at: e.createdAt,
      facets: { contract: e.contractType || undefined, grade: e.grade || undefined, discipline: e.discipline || undefined },
      search: `${e.scopeLabel} ${subtitle}`.toLowerCase(),
      open: () => this.go(['cohort', simId]),
      options: {
        variant: 'glass', clickable: true,
        metadata: { title: e.scopeLabel, subtitle, status: 'pending', statusLabel: this.t('PAYROLL.SIM_HISTORY.KIND.COHORT') },
        metricsColumns: 2,
        metrics: [
          { label: this.t('PAYROLL.COHORT.LIST.COL.CURRENT'), value: withAp(this.num(cv(f.current), 0)), unit },
          { label: this.t('PAYROLL.COHORT.LIST.COL.PROJECTED'), value: withAp(this.num(cv(f.projected), 0)), unit },
          { label: this.t('PAYROLL.COHORT.LIST.COL.DELTA'), value: withAp(this.signed(cv(f.deltaMonthly), '', 0)), unit },
          e.scopeMode === 'EMPLOYEE'
            ? { label: this.t('PAYROLL.COHORT.LIST.COL.DELTA_PCT'), value: this.pct(f.deltaPct) }
            : { label: this.t('PAYROLL.COHORT.LIST.COL.HEADCOUNT'), value: `${f.headcount} / ${f.matched}` },
        ],
        actions: [
          { id: 'duplicate', icon: 'content_copy', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.DUPLICATE'),
            callback: () => this.go(['cohort', 'new'], { from: e.id }) },
          { id: 'delete', icon: 'delete', tooltip: this.t('PAYROLL.COHORT.LIST.ACTION.DELETE'),
            callback: () => this.history.removeSimulation(simId).subscribe({
              error: () => this.notify.error(this.t('PAYROLL.SIMULATION_SAVE.DELETE_ERROR')),
            }) },
        ],
        viewLabel: this.t('PAYROLL.COHORT.LIST.ACTION.OPEN'),
      },
    };
  }

  private offerCard(c: CandidateSimulationSummaryDto): HistoryCard {
    const month = monthOfDate(c.latestSubmittedAt);
    const title = `${c.firstName} ${c.lastName}`;
    const subtitle = [this.t(`PAYROLL.CANDIDATE_SIMULATION.STATUS.${c.latestStatus}`),
      c.appliedPosition, c.candidateLocation, this.dateTime(c.latestSubmittedAt)].filter(Boolean).join(' · ');
    return {
      key: 'o' + c.candidateId, kind: 'offers', at: c.latestSubmittedAt,
      facets: { poste: c.appliedPosition || undefined, status: c.latestStatus },
      search: `${title} ${subtitle}`.toLowerCase(),
      open: () => this.go(['candidate-simulation', c.candidateId]),
      options: {
        variant: 'glass', clickable: true,
        metadata: { title, subtitle, status: 'inactive', statusLabel: this.t('PAYROLL.SIM_HISTORY.KIND.OFFER') },
        metricsColumns: 3,
        metrics: [
          { label: this.t('PAYROLL.CANDIDATE_SIMULATION.CARD_NET_RH'),    value: this.offerAmount(c.salaireNetRh, c.paysId, month) },
          { label: this.t('PAYROLL.CANDIDATE_SIMULATION.CARD_NET_ASKED'), value: this.offerAmount(c.salaireNetCandidat, c.paysId, month) },
          { label: this.t('PAYROLL.CANDIDATE_SIMULATION.CARD_GAP'),       value: this.gap(c.salaireNetRh, c.salaireNetCandidat) },
        ],
        viewLabel: this.t('PAYROLL.CANDIDATE_SIMULATION.DETAIL_LINK'),
      },
    };
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  /** Chemin frère de /simulations (fédéré : /payroll/…, autonome : /…). */
  private go(path: (string | number)[], queryParams?: Record<string, unknown>): void {
    this.router.navigate(['..', ...path], { relativeTo: this.route, queryParams });
  }

  private exportXlsx(id: number): void {
    if (this.exportingId() != null) return;
    this.exportingId.set(id);
    this.api.downloadSimulationXlsx(id, this.translate.currentLang() || 'fr').subscribe({
      next: blob => { this.exportingId.set(null); saveBlob(blob, `simulation-${id}.xlsx`); },
      error: err => {
        this.exportingId.set(null);
        readBlobError(err, this.t('PAYROLL.SIMULATOR.RESULT.EXPORT_ERROR')).then(msg => this.notify.error(msg));
      },
    });
  }

  // ── Formatage ─────────────────────────────────────────────────────────────
  private locale(): string { return (this.translate.currentLang() ?? '').startsWith('en') ? 'en-US' : 'fr-FR'; }

  private num(v: number | null | undefined, dec = 2): string {
    if (v == null || Number.isNaN(v)) return '—';
    return new Intl.NumberFormat(this.locale(), { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
  }
  private signed(v: number | null | undefined, cur = '', dec = 2): string {
    if (v == null) return '—';
    return `${v > 0 ? '+' : ''}${this.num(v, dec)}${cur ? ' ' + cur : ''}`;
  }
  private pct(v: number | null | undefined, dec = 2): string {
    return v == null ? '—' : `${v > 0 ? '+' : ''}${this.num(v, dec)} %`;
  }
  private dateTime(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(this.locale(), { dateStyle: 'short', timeStyle: 'short' }).format(d);
  }
  private offerAmount(v: number | null | undefined, paysId: number, month?: string | null): string {
    if (v == null) return '—';
    const from = this.fx.realCurrency(paysId, this.paysList().find(p => p.id === paysId)?.devise);
    const to = this.fx.target(from, month);
    const n = new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 0 }).format(this.fx.convert(v, from, month));
    return to && to !== from ? `${this.fx.approxPrefix(from, month)}${n} ${to}` : n;
  }
  private gap(netRh: number | null | undefined, asked: number | null | undefined): string {
    if (!netRh || asked == null) return '—';
    const pct = (asked - netRh) / netRh * 100;
    const fmt = new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 1 }).format(Math.abs(pct));
    return this.t('PAYROLL.CANDIDATE_SIMULATION.GAP_TEXT', { sign: pct > 0 ? '+' : pct < 0 ? '−' : '', pct: fmt });
  }

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }
}

import { DrawerComponent, type DrawerConfig } from '@khalilrebhiitec/daf360';
import { BodyPortalDirective } from '../../shared/body-portal.directive';
import { HistoryEntry, HistoryTableComponent } from '../../shared/history/history-table.component';
import { EMPTY, Observable, forkJoin } from 'rxjs';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, TemplateRef, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { UserStore } from '../../core/user.store';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of } from 'rxjs';
import { NotificationService } from '../../core/notification.service';
import { readBlobError, saveBlob } from '../../shared/blob-download';
import { PaysNamesService } from '../../core/pays-names.service';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PayrollEngineService, RunPayrollResponse } from '../../core/payroll-engine.service';
import { PayrollApiService, PaysDto, type PeriodClosureMonthDto } from '../../core/payroll-api.service';
import { CurrencyService, monthKey } from '../../core/currency.service';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { EmployeeProfileDetail, HrProfileService, contractTypeLabel } from '../../core/hr-profile.service';
import { PeriodClosureLookupService } from '../../core/period-closure-lookup.service';
import { closedText } from '../period-closure/closed-text';
import { recallEmployee } from './engine-results-employee';
import { EmployeeConfigService } from '../employee-config/employee-config.service';
import { EngineResultDetailComponent } from './engine-result-detail.component';
import { ExcelExportButtonComponent } from '../../shared/excel-export-button.component';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import { VariableInputsCardComponent } from '../../shared/variable-inputs/variable-inputs-card.component';
import { LeaveBalanceCardsComponent } from '../../shared/variable-inputs/leave-balance-cards.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import {
  ButtonComponent,
  CardComponent,
  FormFieldComponent,
  ModalService,
  type ModalRef,
  SelectComponent,
  type SelectOption,
  DafCellDirective,
  DataTableComponent,
  EntityCardComponent,
  MetricCardComponent,
  PageComponent,
  PageHeaderComponent,
  PaginationComponent,
  SearchToolbarComponent,
  SectionCardComponent,
  type BreadcrumbItem,
  type BadgeVariant,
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
import { dayRange, distinctSorted, inDayRange, monthName, pickValue, rangeSeed } from '../../shared/filter-utils';
import { TableSort, delegatedSort, sortTableRows, tableTools, toTableSort } from '../../shared/table-tools';
import { EmployeeDetailsCardComponent } from '../../shared/employee-details/employee-details-card.component';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';

/** Net à payer d'un résultat : `aggregateNet` (brut − cotisations salariales − impôts). Plus
 *  `strate5` : depuis le 2026-11-06 la strate 5 porte les impôts, plus le net — un pays sans
 *  rubrique d'impôt affichait 0. Repli sur `strate5` seulement si `aggregateNet` manque
 *  (avant, le serveur y recopiait déjà la strate 5, alors le net). */
function netOf(r: RunPayrollResponse): number | null {
  return r.aggregateNet ?? r.strate5 ?? null;
}

/** Une ligne libellé / valeur de la carte « Détails ». */

/** Codes de la liste RH `MARITAL_STATUS` (configurable en base) → clé de traduction ;
 *  un code inconnu s'affiche tel quel. */
/**
 * `/payroll/engine-results/:employeeId` — historique des résultats de paie réels d'un
 * collaborateur (résultats calculés par le moteur, détail par rubrique — tout via les
 * vraies API). On y arrive depuis l'annuaire `/payroll/engine-results`
 * (`EngineResultsListComponent`), qui a remplacé l'ancien sélecteur employé du header.
 * Jusqu'au 2026-09-23 cette page portait aussi un second onglet "Simulations candidats",
 * déplacé vers `/payroll/candidate-simulation` : les deux volets sont désormais deux pages
 * distinctes de la sidebar plutôt que deux onglets d'un même écran (celle-ci en entrée
 * directe « Résultats de paie », l'autre dans le groupe « Simulation »).
 *
 * Le détail d'une période s'affiche dans la page, à la place de la liste
 * (`EngineResultDetailComponent`, `?result=<id>`) depuis le 2026-10-21 — plus de pop-up.
 */
/** Guide de la page — `target` = un `data-guide` du gabarit. */
const guideStep = (key: string, icon: string, target?: string): GuideStep => ({
  icon, titleKey: `GUIDE.ENGINE_RESULTS_DETAIL.${key}_TITLE`, textKey: `GUIDE.ENGINE_RESULTS_DETAIL.${key}_TEXT`, target,
});
const GUIDE_WELCOME = guideStep('WELCOME', 'badge',        'res-detail-header');
const GUIDE_CARD    = guideStep('CARD',    'contact_page', 'res-detail-card');
const GUIDE_ACTIONS = guideStep('ACTIONS', 'bolt',         'res-detail-actions');
const GUIDE_KPIS    = guideStep('KPIS',    'monitoring',   'res-detail-kpis');
const GUIDE_TOOLBAR = guideStep('TOOLBAR', 'filter_list',  'res-detail-toolbar');
const GUIDE_PERIODS = guideStep('PERIODS', 'calendar_month', 'res-detail-periods');
const GUIDE_PAYSLIP = guideStep('PAYSLIP', 'receipt_long', 'res-detail-payslip');

@Component({
  selector: 'app-engine-results',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, TranslatePipe,
    EmployeeDetailsCardComponent, ButtonComponent, CardComponent, DafCellDirective, DataTableComponent, EntityCardComponent,
    FormFieldComponent, SelectComponent,
    MetricCardComponent, PageComponent, PageHeaderComponent, PaginationComponent,
    SearchToolbarComponent, SectionCardComponent,
    EngineResultDetailComponent, PageGuideComponent, VariableInputsCardComponent, LeaveBalanceCardsComponent,
    DrawerComponent, BodyPortalDirective, HistoryTableComponent, RowActionsMenuComponent,
    ExcelExportButtonComponent,
  ],
  templateUrl: './engine-results.component.html',
  // calculator.scss : la pop-up « Calculer la paie » a la mise en page des calculatrices
  // « Nouvelle simulation » (paramètres à gauche, aperçu sombre à droite).
  styleUrls: ['./engine-results.component.scss', '../../shared/simulation-history/calculator.scss'],
})
export class EngineResultsComponent {
  /** Vue tableau uniquement (undefined en vue cartes) — passé au `[table]` de la barre pour placer réinitialiser + choix des
   *  colonnes à droite de Filtres, au lieu d'au-dessus du tableau. */
  readonly table = viewChild(DataTableComponent);

  private readonly engineApi  = inject(PayrollEngineService);
  private readonly payrollApi = inject(PayrollApiService);
  private readonly translate  = inject(TranslateService);

  /** Panneau « Activité » : chaque calcul et recalcul de la paie du collaborateur. */
  readonly activityLogOpen = signal(false);
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('PAYROLL.ENGINE_RESULTS.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('PAYROLL.ENGINE_RESULTS.ACTIVITY'),
      showToggle: false,
    };
  });
  readonly activityBadges = { CALCUL: 'primary', RECALCUL: 'warning' } as const;
  readonly activityOrder  = ['CALCUL', 'RECALCUL'];
  readonly noExport = (): Observable<Blob> => EMPTY;
  /** Noms de ceux qui ont lancé les calculs (`triggeredBy` = id utilisateur). */
  private readonly runnerNames = signal<Record<string, string>>({});

  openActivity(): void {
    this.activityLogOpen.set(true);
    const ids = [...new Set(this.results()
      .map(r => (r as RunPayrollResponse & { triggeredBy?: string | null }).triggeredBy)
      .filter((x): x is string => !!x && /^\d+$/.test(x) && !(x in this.runnerNames())))];
    if (!ids.length) return;
    forkJoin(ids.map(id => this.payrollApi.getUser(Number(id)).pipe(catchError(() => of(null))))).subscribe(users => {
      const next = { ...this.runnerNames() };
      users.forEach((u, i) => { if (u) next[ids[i]] = u.fullName; });
      this.runnerNames.set(next);
    });
  }

  /**
   * Chaque calcul enregistré, du plus récent au plus ancien : le mois calculé, qui l'a lancé,
   * et pour un recalcul du même mois, le net, le brut, l'IRPP et le coût avant → après.
   */
  readonly activityFeed = computed<HistoryEntry[]>(() => {
    this.translate.currentLang();
    const names = this.runnerNames();
    const asc = [...this.results()].sort((a, b) => (a.calculatedAt ?? '').localeCompare(b.calculatedAt ?? ''));
    const lastByPeriod = new Map<string, RunPayrollResponse>();
    const out: HistoryEntry[] = [];
    for (const r of asc) {
      const key = r.periodYear + '-' + r.periodMonth;
      const prev = lastByPeriod.get(key);
      const figures = (x: RunPayrollResponse) => ({
        netPay: this.money(netOf(x)), gross: this.money(x.aggregateGross),
        irpp: this.money(x.aggregateIrpp), loadedCost: this.money(x.loadedCost),
      } as Record<string, string>);
      const after = figures(r);
      const before = prev ? figures(prev) : null;
      const changes = Object.keys(after)
        .filter(k => before ? before[k] !== after[k] : after[k] !== '—')
        .map(k => ({ field: k, before: before ? before[k] : null, after: after[k] }));
      const by = (r as RunPayrollResponse & { triggeredBy?: string | null }).triggeredBy ?? null;
      out.push({
        id: 'R-' + (r.resultId ?? out.length),
        category: prev ? 'RECALCUL' : 'CALCUL',
        eventType: prev ? 'PAYROLL_RECALCULATED' : 'PAYROLL_CALCULATED',
        performedAt: r.calculatedAt,
        userId: by && /^\d+$/.test(by) ? Number(by) : null,
        userName: by ? (names[by] ?? (/^\d+$/.test(by) ? null : by)) : null,
        reference: this.t('PAYROLL.ENGINE_RESULTS.ACTIVITY_PERIOD', {
          period: String(r.periodMonth).padStart(2, '0') + '/' + r.periodYear }),
        comment: r.convergenceOk === false ? this.t('PAYROLL.ENGINE_RESULTS.ACTIVITY_NO_CONVERGENCE') : null,
        changes,
      });
      lastByPeriod.set(key, r);
    }
    return out.reverse();
  });
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  /** `userId` RH du collaborateur, pris dans l'URL — la même clé que `getResults`. */
  /** Onglet « Paie calculée » de la fiche Rémunérations : seulement la colonne de droite
   *  (+ exports et activité) — la fiche hôte porte le titre, la carte Détails et le calcul. */
  readonly embedded = input(false);

  // Fiche « Rémunérations » (/payroll/remunerations/:userId) : même id que l'ancienne adresse.
  readonly employeeId = Number(this.route.snapshot.paramMap.get('employeeId') ?? this.route.snapshot.paramMap.get('userId'));
  /** Fiche transmise par la liste ; `null` si la page est ouverte directement par lien. */
  readonly employee = signal(recallEmployee(this.employeeId));
  readonly employeeName = computed(() =>
    this.employee()?.fullName ?? this.t('PAYROLL.ENGINE_RESULTS.EMPLOYEE_FALLBACK', { id: this.employeeId }));

  /** Bulletin ouvert (`?result=`) : le nom du collaborateur devient un lien vers la même
   *  page SANS `?result` — c'est le retour à la liste des périodes — et la période ouverte
   *  s'ajoute en dernier élément. */
  readonly breadcrumbs = computed((): BreadcrumbItem[] => {
    const id = this.selectedResultId();
    const open = id != null ? this.results().find(r => r.resultId === id) : undefined;
    return [
      { label: this.t('PAYROLL.COMMON.BREADCRUMB_ROOT'), link: '/payroll' },
      { label: this.t('PAYROLL.layout.NAV.REMUNERATIONS'), link: '/payroll/remunerations' },
      open
        // Sans lien (le lien ne peut pas porter ?section=charge) : onCrumb referme le bulletin.
        ? { label: this.employeeName() }
        : { label: this.employeeName() },
      ...(open
        ? [{ label: `${monthName(open.periodMonth, this.translate.currentLang() ?? 'fr')} ${open.periodYear}` }]
        : []),
    ];
  });

  constructor() {
    if (Number.isFinite(this.employeeId) && this.employeeId > 0) {
      this.loadEmployeeResults();
      this.loadProfile();
      this.payrollApi.listPays().subscribe({ next: list => this.paysList.set(list), error: () => {} });
    } else {
      this.backToList();
    }
  }

  // ── Carte « Détails » (colonne gauche, comme /finance/affaires/:id) ──────
  // Fiche RH complète, lue par `profileId`. Celui-ci vient de la liste (sessionStorage) :
  // une page ouverte directement par lien n'en a pas, la carte se limite alors au nom.
  private readonly hrApi = inject(HrProfileService);
  readonly profile = signal<EmployeeProfileDetail | null>(null);
  readonly profileLoading = signal(false);

  private loadProfile(): void {
    const profileId = this.employee()?.profileId;
    if (!profileId) return;
    this.profileLoading.set(true);
    this.hrApi.getProfile(profileId).subscribe({
      next: p  => { this.profile.set(p); this.profileLoading.set(false); },
      // Carte en mode dégradé (données de la liste) — l'historique de paie reste utilisable.
      error: () => this.profileLoading.set(false),
    });
  }

  /** Fil d'Ariane : le nom du collaborateur (sans lien) referme le bulletin ouvert. */
  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link && this.selectedResultId() != null && crumb.label === this.employeeName()) this.closeDetail();
  }

  backToList(): void {
    this.router.navigate(['..'], { relativeTo: this.route });
  }

  // ── résultats du collaborateur ───────────────────────────────────────
  readonly empLoading  = signal(false);
  readonly empError    = signal<string | null>(null);
  readonly empSearched = signal(false);
  readonly results     = signal<RunPayrollResponse[]>([]);

  // ── Devise de l'historique — celle du pays des résultats (repli : pays du collaborateur) ──
  private readonly paysList = signal<PaysDto[]>([]);

  /** Devise RÉELLE des montants (Tunisie → TND, Égypte → EGP), comme les autres pages paie :
   *  `pays_ref.devise` peut porter un libellé comptable (« IHE » pour la Tunisie). */
  private readonly fxDisplay = inject(PayrollFxDisplayService);
  readonly currencyCode = computed<string | null>(() => {
    const paysId = this.results().find(r => r.paysId != null)?.paysId ?? this.employee()?.paysId ?? null;
    const devise = this.paysList().find(p => p.id === paysId)?.devise?.trim().toUpperCase();
    const real = this.fxDisplay.realCurrency(paysId, devise && /^[A-Z]{3}$/.test(devise) ? devise : null);
    return real && /^[A-Z]{3}$/.test(real) ? real : null;
  });

  // ── Devise d'affichage : sélecteur rond du shell, comme la liste /payroll/engine-results ──
  // Sans choix, la devise du pays. Les montants enregistrés restent dans la devise du pays :
  // seule cette copie d'affichage (`shownResults`) est convertie — chaque résultat au taux
  // mensuel de la finance de SON mois de paie (2026-12-08), comme les pages finance.
  private readonly fx = inject(CurrencyService);

  /** Devise affichée : le choix du sélecteur si chaque mois affiché a un taux, sinon celle du pays
   *  (jamais un taux deviné). */
  readonly displayCurrency = computed<string | null>(() => {
    const from = this.currencyCode(), pick = this.fx.display();
    if (!pick) return from;
    if (!from || pick === from) return pick;
    return this.results().every(r => this.fx.canConvert(from, pick, monthKey(r.periodYear, r.periodMonth))) ? pick : from;
  });

  /** Au moins un mois converti au taux provisoire : les montants portent « ≈ ». */
  readonly fxApproximate = computed(() => {
    const from = this.currencyCode(), to = this.displayCurrency();
    return !!from && !!to && from !== to
      && this.results().some(r => this.fx.isApproximate(from, to, monthKey(r.periodYear, r.periodMonth)));
  });

  /** 1 unité de la devise du pays exprimée dans la devise d'affichage, au mois du résultat. */
  private fxRateFor(r: RunPayrollResponse): number {
    const from = this.currencyCode(), to = this.displayCurrency();
    return from && to && from !== to ? this.fx.convert(1, from, to, monthKey(r.periodYear, r.periodMonth)) : 1;
  }

  /** Résultats tels qu'affichés : tous les montants convertis dans `displayCurrency()`. Les
   *  indicateurs, le tableau, les cartes et le bulletin les lisent ; les exports serveur et la
   *  logique (dernier calcul, filtres) restent sur `results()`. */
  readonly shownResults = computed<RunPayrollResponse[]>(() => {
    const from = this.currencyCode(), to = this.displayCurrency();
    if (!from || !to || from === to) return this.results();
    return this.results().map(r => {
      const k = this.fxRateFor(r);
      const m = (v: number | null | undefined) => (v == null ? (v as null) : v * k);
      return {
      ...r,
      strate1: m(r.strate1), strate2: m(r.strate2), strate3: m(r.strate3),
      strate4: m(r.strate4), strate5: m(r.strate5),
      aggregateGross: m(r.aggregateGross), aggregateEmployerCharges: m(r.aggregateEmployerCharges),
      aggregateNet: m(r.aggregateNet), aggregateIrpp: m(r.aggregateIrpp), loadedCost: m(r.loadedCost),
      rubriqueDetails: (r.rubriqueDetails ?? []).map(d => ({ ...d, amount: d.amount * k, assiette: m(d.assiette) })),
      };
    });
  });

  /** Montant formaté, dans la devise quand on la connaît (« 959,840 TND »). */
  money(v: number | null | undefined): string {
    if (v == null) return '—';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const currency = this.displayCurrency();
    // « ≈ » : au moins un mois converti au taux mensuel provisoire.
    return (this.fxApproximate() ? '≈ ' : '') + new Intl.NumberFormat(locale, {
      ...(currency ? { style: 'currency', currency } : {}),
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(v);
  }

  /** « octobre 2026 ». */
  private periodText(r: RunPayrollResponse): string {
    return `${monthName(r.periodMonth, this.translate.currentLang() ?? 'fr')} ${r.periodYear}`;
  }

  // ── Doublons : le serveur AJOUTE un résultat à chaque lancement, il ne remplace pas ──
  // Pour chaque mois, le résultat le plus récent (plus grand id — insertion seule côté
  // serveur) est le « dernier calcul » ; les autres sont d'« anciens calculs », masqués par
  // défaut et exclus des indicateurs.

  /** Ids des derniers calculs, un par mois. */
  readonly latestIds = computed(() => {
    const byMonth = new Map<number, RunPayrollResponse>();
    for (const r of this.results()) {
      const key = r.periodYear * 100 + r.periodMonth;
      const cur = byMonth.get(key);
      if (!cur || r.resultId > cur.resultId) byMonth.set(key, r);
    }
    return new Set([...byMonth.values()].map(r => r.resultId));
  });

  /** Afficher aussi les anciens calculs — UNIQUEMENT par la case du panneau de filtres :
   *  `daf-filter` ne lit `initialValues` qu'une fois, un second bouton hors du panneau le
   *  désynchroniserait. */
  readonly showOld = signal(false);
  readonly oldCount = computed(() => this.results().length - this.latestIds().size);

  /**
   * Indicateurs : CUMUL d'une année, derniers calculs seulement (sans doublons). L'année
   * est celle du filtre, sinon la plus récente de l'historique. Plus de tuile « Convergence
   * OK » : le moteur ne passe jamais un calcul en échec.
   */
  readonly kpiYear = computed(() =>
    this.yearFilter() ?? (this.results().length ? Math.max(...this.results().map(r => r.periodYear)) : null));

  readonly employeeKpis = computed(() => {
    const year = this.kpiYear();
    const latest = this.latestIds();
    const rows = this.shownResults().filter(r => latest.has(r.resultId) && r.periodYear === year);
    const totalGross = rows.reduce((sum, r) => sum + (r.aggregateGross ?? 0), 0);
    const totalNet = rows.reduce((sum, r) => sum + (netOf(r) ?? 0), 0);
    // Retenues salariales réelles : S3 = CNSS salariale + IRPP (S4).
    const totalDeductions = rows.reduce((sum, r) => sum + (r.strate3 ?? 0) + (r.aggregateIrpp ?? r.strate4 ?? 0), 0);
    // Mois manquants : de janvier jusqu'au mois en cours (toute l'année pour une année passée).
    const now = new Date();
    const upTo = year == null ? 0 : year < now.getFullYear() ? 12 : year === now.getFullYear() ? now.getMonth() + 1 : 0;
    const done = new Set(rows.map(r => r.periodMonth));
    const missing = Array.from({ length: upTo }, (_, i) => i + 1).filter(m => !done.has(m));
    return {
      year,
      totalGross,
      totalNet,
      totalDeductions,
      months: rows.length,
      avgGross: rows.length ? totalGross / rows.length : null,
      avgNet: rows.length ? totalNet / rows.length : null,
      deductionsPct: totalGross > 0 ? totalDeductions / totalGross * 100 : null,
      missing,
    };
  });

  /**
   * Tuiles de l'onglet « Paie calculée », que la fiche Rémunérations affiche AU-DESSUS de ses
   * onglets : celles du bulletin ouvert (Brut, CNSS, IRPP, Net du mois), sinon le cumul de
   * l'année. Vide tant qu'aucun mois n'est calculé.
   */
  readonly headerTiles = computed((): { label: string; value: string; delta: MetricDelta | null; options: MetricCardOptions }[] => {
    const id = this.selectedResultId();
    const r = id != null ? this.results().find(x => x.resultId === id) : undefined;
    if (r) {
      return [
        { label: this.t('PAYROLL.ENGINE_RUN.KPI_GROSS'), value: this.money(r.aggregateGross ?? (r.strate1 ?? 0) + (r.strate2 ?? 0)), delta: null,
          options: { icon: 'account_balance_wallet', iconBg: 'bg-secondary/10', iconColor: 'text-secondary', help: this.t('PAYROLL.ENGINE_RUN.KPI_GROSS_HELP') } },
        { label: this.t('PAYROLL.ENGINE_RUN.KPI_DEDUCTIONS_EMPLOYEE'), value: this.money(r.strate3 ?? 0), delta: null,
          options: { icon: 'shield', iconBg: 'bg-warning/10', iconColor: 'text-warning', help: this.t('PAYROLL.ENGINE_RUN.KPI_CNSS_HELP') } },
        { label: this.t('PAYROLL.ENGINE_RUN.KPI_DEDUCTIONS_IRPP'), value: this.money(r.aggregateIrpp ?? r.strate4 ?? 0), delta: null,
          options: { icon: 'request_quote', iconBg: 'bg-warning/10', iconColor: 'text-warning', help: this.t('PAYROLL.ENGINE_RUN.KPI_IRPP_HELP') } },
        { label: this.t('PAYROLL.ENGINE_RUN.KPI_NET_PAY'), value: this.money(r.aggregateNet ?? r.strate5 ?? 0), delta: null,
          options: { valueColor: 'text-primary', icon: 'payments', iconBg: 'bg-primary/10', iconColor: 'text-primary',
                     help: this.t('PAYROLL.ENGINE_RUN.KPI_NET_HELP'), helpPlacement: 'top' } },
      ];
    }
    if (!this.results().length) return [];
    const k = this.employeeKpis(), d = this.employeeKpiDeltas();
    return [
      { label: this.t('PAYROLL.ENGINE_RESULTS.KPI_YEAR_GROSS', { year: k.year }), value: this.money(k.totalGross), delta: d.gross,
        options: { icon: 'account_balance_wallet', help: this.t('PAYROLL.ENGINE_RESULTS.KPI_YEAR_HELP', { year: k.year }) } },
      { label: this.t('PAYROLL.ENGINE_RESULTS.KPI_YEAR_DEDUCTIONS', { year: k.year }), value: this.money(k.totalDeductions), delta: d.deductions,
        options: { icon: 'receipt_long', help: this.t('PAYROLL.ENGINE_RESULTS.KPI_YEAR_DEDUCTIONS_HELP') } },
      { label: this.t('PAYROLL.ENGINE_RESULTS.KPI_YEAR_NET', { year: k.year }), value: this.money(k.totalNet), delta: d.net,
        options: { icon: 'payments', valueColor: 'text-primary', help: this.t('PAYROLL.ENGINE_RESULTS.KPI_YEAR_HELP', { year: k.year }) } },
      { label: this.t('PAYROLL.ENGINE_RESULTS.KPI_MONTHS', { year: k.year }), value: k.months + ' / 12', delta: d.months,
        options: { icon: 'calendar_month', help: this.t('PAYROLL.ENGINE_RESULTS.KPI_MONTHS_HELP', { year: k.year }), helpPlacement: 'top' } },
    ];
  });

  /** Lignes sous les tuiles de cumul : moyennes mensuelles, taux de retenue, mois manquants. */
  readonly employeeKpiDeltas = computed(() => {
    const k = this.employeeKpis();
    const lang = this.translate.currentLang() ?? 'fr';
    const pct = k.deductionsPct == null ? null
      : new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'fr-FR', { maximumFractionDigits: 1 }).format(k.deductionsPct);
    const d = (value: string | null): MetricDelta | null => value ? { value, direction: 'neutral' } : null;
    return {
      gross: d(k.avgGross == null ? null : this.t('PAYROLL.ENGINE_RESULTS.KPI_AVG_MONTH', { amount: this.money(k.avgGross) })),
      deductions: d(pct == null ? null : this.t('PAYROLL.ENGINE_RESULTS.KPI_DEDUCTIONS_PCT', { pct })),
      net: d(k.avgNet == null ? null : this.t('PAYROLL.ENGINE_RESULTS.KPI_AVG_MONTH', { amount: this.money(k.avgNet) })),
      months: d(k.missing.length
        ? this.t('PAYROLL.ENGINE_RESULTS.KPI_MONTHS_MISSING', { months: k.missing.map(m => monthName(m, lang)).join(', ') })
        : this.t('PAYROLL.ENGINE_RESULTS.KPI_MONTHS_NONE_MISSING')),
    };
  });

  // ── Barre de recherche / filtre / bascule carte-tableau, comme `daf-search-toolbar`
  // sur /finance/affaires et /payroll/candidate-simulation ────────────────────────────
  // Une seule requête par employé (`getResults`), sans pagination côté API — la recherche
  // et le filtre retravaillent `results()` déjà chargée en mémoire ; les KPI restent
  // calculés sur la liste complète, non filtrée. Remplace l'ancien `daf-toggle`
  // "Échecs de convergence uniquement" par un vrai champ de filtre, cohérent avec le
  // reste du bandeau.
  readonly searchText = signal('');
  readonly yearFilter  = signal<number | null>(null);
  readonly monthFilter = signal<number | null>(null);
  /** Plage « Date de calcul » telle qu'émise par le panneau (`Date[]`), pour le ré-amorcer. */
  readonly calculatedFilter = signal<Date[] | null>(null);
  readonly viewMode = signal<'grid' | 'list'>('list');

  /** Pagination façon `daf-pagination` de la bibliothèque (`/finance/affaires`) —
   *  `currentPage` y est 0-indexé, même convention reprise ici. Purement côté client :
   *  la liste est déjà entière en mémoire, donc on tranche `resultRows()`/`resultCards()`
   *  (déjà filtrés) plutôt que de re-paginer une requête serveur. */
  readonly page = signal(0);
  readonly pageSize = signal(20);

  /** `value`/`filterApply` retombent tous les deux à la première page — comme
   *  `onSearchTextChange`/`applyFilters` sur `affaires-list.component.ts`. */
  onSearchTextChange(value: string): void {
    this.searchText.set(value);
    this.page.set(0);
  }

  onPageSizeChange(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
  }

  readonly filteredResults = computed(() => {
    const query = this.searchText().trim().toLowerCase();
    const year = this.yearFilter();
    const month = this.monthFilter();
    const calculated = dayRange(this.calculatedFilter());
    const latest = this.latestIds();
    const showOld = this.showOld();
    return this.shownResults().filter(r => {
      // « octobre 2026 », « 10/2026 » ou le n° du résultat.
      const period = `${this.periodText(r)} ${r.periodMonth}/${r.periodYear}`.toLowerCase();
      const matchesQuery = !query || period.includes(query) || String(r.resultId).includes(query);
      return matchesQuery
        && (showOld || latest.has(r.resultId))
        && (year == null || r.periodYear === year)
        && (month == null || r.periodMonth === month)
        && inDayRange(r.calculatedAt, calculated);
    });
  });

  readonly filterFields = computed<FilterField[]>(() => [{
    name: 'year',
    label: this.t('PAYROLL.ENGINE_RESULTS.FILTER_YEAR'),
    type: 'select',
    placeholder: this.t('PAYROLL.ENGINE_RESULTS.FILTER_ALL'),
    options: distinctSorted(this.results().map(r => r.periodYear)).reverse()
      .map(y => ({ value: String(y), label: String(y) })),
  }, {
    name: 'month',
    label: this.t('PAYROLL.ENGINE_RESULTS.FILTER_MONTH'),
    type: 'select',
    placeholder: this.t('PAYROLL.ENGINE_RESULTS.FILTER_ALL'),
    options: distinctSorted(this.results().map(r => r.periodMonth))
      .map(m => ({ value: String(m), label: monthName(m, this.translate.getCurrentLang() ?? 'fr') })),
  }, {
    name: 'calculatedAt',
    label: this.t('PAYROLL.ENGINE_RESULTS.COL_CALCULATED_AT'),
    type: 'daterange',
  }, {
    name: 'showOld',
    label: this.t('PAYROLL.ENGINE_RESULTS.SHOW_OLD', { count: this.oldCount() }),
    type: 'checkbox',
    hint: this.t('PAYROLL.ENGINE_RESULTS.SHOW_OLD_HINT'),
  }]);

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => ({
    title: this.t('PAYROLL.ENGINE_RESULTS.FILTER_TITLE'),
    applyLabel: this.t('PAYROLL.ENGINE_RESULTS.FILTER_APPLY'),
    cancelLabel: this.t('PAYROLL.ENGINE_RESULTS.FILTER_CANCEL'),
    resetLabel: this.t('PAYROLL.ENGINE_RESULTS.FILTER_RESET'),
    triggerLabel: this.t('PAYROLL.ENGINE_RESULTS.FILTER_TRIGGER'),
    // `daf-filter` seeds `initialValues` once, in its own internal shape — a `select`
    // field is a `string[]` there (normalizes to a scalar only on `apply`).
    initialValues: {
      year:         this.yearFilter() != null ? [String(this.yearFilter())] : [],
      month:        this.monthFilter() != null ? [String(this.monthFilter())] : [],
      calculatedAt: this.calculatedFilter(),
      showOld:      this.showOld(),
    },
  }));

  applyFilters(result: FilterResult): void {
    this.showOld.set(result['showOld'] === true);
    // Un tri sur « Calcul » ne survit pas au masquage de cette colonne : sans quoi la liste
    // perdait l'ordre « plus récent d'abord » et aucune flèche ne restait affichée.
    if (!this.showOld() && this.resultSort()?.key === 'calc') {
      this.resultSort.set({ key: 'period', dir: 'desc' });
    }
    const year = pickValue(result, 'year');
    const month = pickValue(result, 'month');
    this.yearFilter.set(year ? Number(year) : null);
    this.monthFilter.set(month ? Number(month) : null);
    this.calculatedFilter.set(rangeSeed(result['calculatedAt']));
    this.page.set(0);
  }

  readonly viewOptions = computed<ToolbarToggleOption[]>(() => [
    { id: 'list', icon: 'table_rows', tooltip: this.t('PAYROLL.ENGINE_RESULTS.VIEW_LIST') },
    { id: 'grid', icon: 'grid_view',  tooltip: this.t('PAYROLL.ENGINE_RESULTS.VIEW_GRID') },
  ]);


  /** « Calculé le 22/10/2026 14:05 ». */
  private calculatedOnText(r: RunPayrollResponse): string {
    const d = new Date(r.calculatedAt);
    if (Number.isNaN(d.getTime())) return '';
    const date = d.toLocaleString(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR',
      { dateStyle: 'short', timeStyle: 'short' });
    return this.t('PAYROLL.ENGINE_RESULTS.CALCULATED_ON', { date });
  }

  /** Vue carte — mêmes résultats/actions que le tableau, juste une autre présentation. */
  readonly resultCards = computed(() => {
    const latest = this.latestIds();
    return this.sortedResultRows().map(row => this.shownResults().find(r => r.resultId === row['resultId'])!)
      .filter(Boolean)
      .map(r => {
        const isLatest = latest.has(r.resultId);
        return {
          id: r.resultId,
          options: {
            clickable: true,
            metadata: {
              title: this.periodText(r),
              subtitle: this.calculatedOnText(r),
              status: isLatest ? 'active' : 'inactive',
              statusLabel: this.t(isLatest ? 'PAYROLL.ENGINE_RESULTS.CALC_LATEST' : 'PAYROLL.ENGINE_RESULTS.CALC_OLD'),
            },
            metricsColumns: 2,
            metrics: [
              { label: this.t('PAYROLL.ENGINE_RESULTS.COL_GROSS'),   value: this.money(r.aggregateGross) },
              { label: this.t('PAYROLL.ENGINE_RESULTS.COL_NET_PAY'), value: this.money(netOf(r)) },
            ],
            viewLabel: this.t('PAYROLL.ENGINE_RESULTS.DETAIL_LINK'),
          } satisfies EntityCardOptions,
        };
      });
  });

  // ── « Exporter Excel » / « Exporter PDF » (carte Actions), générés par le serveur ──────
  // Bulletin ouvert (`?result=`) : export du bulletin (lignes de sa recherche) — ses anciens
  // boutons de barre ont été retirés. Sinon : l'historique, lignes de la liste (recherche,
  // filtres et tri appliqués), toutes pages.
  private readonly historyExportingXlsx = signal(false);
  private readonly historyExportingPdf  = signal(false);
  private readonly openBulletin = viewChild(EngineResultDetailComponent);

  readonly exportingXlsx = computed(() =>
    this.historyExportingXlsx() || (this.openBulletin()?.exportingXlsx() ?? false));
  readonly exportingPdf = computed(() =>
    this.historyExportingPdf() || (this.openBulletin()?.exportingPdf() ?? false));

  /** Rien à exporter : aucun résultat, ou bulletin ouvert dont la recherche ne garde aucune ligne. */
  readonly exportDisabled = computed(() => {
    const b = this.openBulletin();
    return b && this.selectedResultId() ? b.nothingToExport() : this.resultRows().length === 0;
  });

  private historyIds(): number[] {
    return this.sortedResultRows().map(row => row['resultId'] as number);
  }

  private historyFileName(ext: string): string {
    const name = (this.employee()?.employeeId ?? String(this.employeeId)).replace(/[^A-Za-z0-9-]+/g, '_');
    return `Charge_salariale_${name}.${ext}`;
  }

  exportResultsXlsx(): void {
    if (this.exportingXlsx() || this.exportDisabled()) return;
    const bulletin = this.openBulletin();
    if (bulletin && this.selectedResultId()) { bulletin.exportXlsx(); return; }
    this.historyExportingXlsx.set(true);
    this.engineApi.exportResultsHistoryXlsx(this.employeeId, this.historyIds(), this.translate.currentLang() || 'fr').subscribe({
      next: blob => { this.historyExportingXlsx.set(false); saveBlob(blob, this.historyFileName('xlsx')); },
      error: err => this.historyExportFailed(err, this.historyExportingXlsx),
    });
  }

  exportResultsPdf(): void {
    if (this.exportingPdf() || this.exportDisabled()) return;
    const bulletin = this.openBulletin();
    if (bulletin && this.selectedResultId()) { bulletin.exportPdf(); return; }
    this.historyExportingPdf.set(true);
    this.engineApi.exportResultsHistoryPdf(this.employeeId, this.historyIds(), this.translate.currentLang() || 'fr', this.employeeName())
      .subscribe({
        next: blob => { this.historyExportingPdf.set(false); saveBlob(blob, this.historyFileName('pdf')); },
        error: err => this.historyExportFailed(err, this.historyExportingPdf),
      });
  }

  private historyExportFailed(err: unknown, busy: { set(v: boolean): void }): void {
    busy.set(false);
    readBlobError(err, this.t('PAYROLL.ENGINE_RUN.EXPORT_ERROR')).then(msg => this.notification.error(msg));
  }

  loadEmployeeResults(): void {
    const employeeId = this.employeeId;
    this.empLoading.set(true);
    this.empError.set(null);
    this.empSearched.set(false);
    this.page.set(0);
    this.engineApi.getResults(employeeId).subscribe({
      next: r  => { this.results.set(r); this.empLoading.set(false); this.empSearched.set(true); },
      error: e => { this.empError.set(e?.error?.message ?? this.t('PAYROLL.ENGINE_RESULTS.ERROR_GENERIC')); this.empLoading.set(false); },
    });
  }

  // ── Bulletin ouvert dans la page (ex-pop-up `ModalService`) ──────────────────
  // Gardé dans l'URL (`?result=<id>`) : lien partageable, et le bouton Retour du
  // navigateur referme le bulletin au lieu de quitter la fiche.
  readonly selectedResultId = toSignal(
    this.route.queryParamMap.pipe(map(p => Number(p.get('result')) || null)),
    { initialValue: Number(this.route.snapshot.queryParamMap.get('result')) || null },
  );
  private readonly detailEl = viewChild(EngineResultDetailComponent, { read: ElementRef });

  /** Variable elements of the open payslip — feeds the « Soldes de congés » block of the left
   *  column (kept out of the right column so the payslip's KPI tiles stay on top). */
  readonly openVariableInputs = computed(() => {
    const id = this.selectedResultId();
    if (!id) return null;
    const r = this.shownResults().find(x => x.resultId === id) ?? this.results().find(x => x.resultId === id);
    return r?.variableInputs ?? null;
  });

  /** Ligne du tableau, carte ou icône 👁 → bulletin affiché à la place de la liste. */
  openDetail(id: number): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { result: id }, queryParamsHandling: 'merge' }).then(() => {
      // Onglet « Paie calculée » : le bulletin est dans une pop-up — le faire défiler
      // poussait l'en-tête de la pop-up (titre, agrandir, ✕) hors de vue.
      if (this.embedded()) return;
      setTimeout(() =>
        (this.detailEl()?.nativeElement as HTMLElement | undefined)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    });
  }

  closeDetail(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { result: null }, queryParamsHandling: 'merge' });
  }

  // ── Bulletin en pop-up (onglet « Paie calculée », `embedded`) ─────────────────
  // `?result=` reste la source : présent → la pop-up s'ouvre ; retiré → elle se ferme ;
  // ✕ de la pop-up → closeDetail() retire `?result`.
  private readonly bulletinTpl = viewChild.required<TemplateRef<unknown>>('bulletinTpl');
  private bulletinModalRef: ModalRef | null = null;
  private destroyBulletinModal: (() => void) | null = null;
  private bulletinOpenId: number | null = null;

  private readonly syncBulletinModal = effect(() => {
    const id = this.selectedResultId();
    const show = this.embedded() && id != null && this.results().length > 0;
    untracked(() => {
      // Autre mois ouvert depuis le bulletin (« Ouvrir le dernier ») : on rouvre avec son titre.
      if (this.bulletinModalRef && (!show || this.bulletinOpenId !== id)) {
        const ref = this.bulletinModalRef;
        this.bulletinModalRef = null; this.destroyBulletinModal = null; this.bulletinOpenId = null;
        ref.close();
      }
      if (show && !this.bulletinModalRef) { this.bulletinOpenId = id; this.openBulletinModal(); }
    });
  });

  private readonly destroyBulletinOnLeave = inject(DestroyRef).onDestroy(() => {
    const destroy = this.destroyBulletinModal;
    this.bulletinModalRef = null; this.destroyBulletinModal = null;
    destroy?.();
  });

  private bulletinTitle(): string {
    const id = this.selectedResultId();
    const r = id != null ? this.results().find(x => x.resultId === id) : undefined;
    if (!r) return this.t('PAYROLL.ENGINE_RESULTS.DETAIL_LINK');
    return this.t('PAYROLL.ENGINE_RESULTS.PAYSLIP_TITLE', { period: `${monthName(r.periodMonth, this.translate.currentLang() ?? 'fr')} ${r.periodYear}` });
  }

  /** Sous-titre : collaborateur · date du calcul. */
  private bulletinSubtitle(): string {
    const id = this.selectedResultId();
    const r = id != null ? this.results().find(x => x.resultId === id) : undefined;
    const d = r?.calculatedAt ? new Date(r.calculatedAt) : null;
    if (!d || Number.isNaN(d.getTime())) return this.employeeName();
    const date = d.toLocaleString(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR', { dateStyle: 'short', timeStyle: 'short' });
    return `${this.employeeName()} · ${this.t('PAYROLL.ENGINE_RESULTS.CALCULATED_ON', { date })}`;
  }

  private openBulletinModal(): void {
    const ref = this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      width: '1120px',
      title: this.bulletinTitle(),
      subtitle: this.bulletinSubtitle(),
      icon: 'receipt_long',
      size: 'xl',
      closeOnBackdrop: false,
      body: this.bulletinTpl(),
      buttons: [],
    });
    // La lib n'expose pas d'événement de fermeture : on enveloppe `_destroy` (fin de l'animation).
    const destroy = ref._destroy.bind(ref);
    this.bulletinModalRef = ref;
    this.destroyBulletinModal = destroy;
    ref._destroy = () => {
      destroy();
      if (this.bulletinModalRef !== ref) return;
      this.bulletinModalRef = null; this.destroyBulletinModal = null; this.bulletinOpenId = null;
      this.closeDetail();
    };
  }

  /**
   * Montant de colonne : en devise quand on la connaît (`type: 'currency'` de la lib).
   * Taux provisoire (`fxApproximate`) : la cellule devient le texte de `money()`, préfixé
   * « ≈ » comme sur les cartes ; le tri reste numérique (`_n_<clé>`, voir `resultRows`).
   */
  private moneyColumn(key: string): Pick<TableColumn, 'type' | 'format' | 'sortAccessor'> {
    if (this.fxApproximate()) return { type: 'text', sortAccessor: row => row['_n_' + key] as number | null };
    const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
    const currency = this.displayCurrency();
    return currency ? { type: 'currency', format: { currency, ...digits } } : { type: 'number', format: digits };
  }

  /**
   * Plus de colonnes « ID » ni « Convergence » (toujours « OK »). La colonne « Calcul »
   * (dernier / ancien) n'apparaît que quand les anciens calculs sont affichés — sinon
   * toutes les lignes diraient « Dernier calcul ».
   */
  readonly resultColumns = computed<TableColumn[]>(() => {
    const money = (key: string) => this.moneyColumn(key);
    return [
      { key: 'period',       label: this.t('PAYROLL.ENGINE_RESULTS.COL_PERIOD'), sortable: true,
        sortAccessor: row => row['_periodKey'] as number },
      { key: 'gross',        label: this.t('PAYROLL.ENGINE_RESULTS.COL_GROSS'),            ...money('gross'), align: 'right', sortable: true },
      { key: 'employeeCharges', label: this.t('PAYROLL.ENGINE_RESULTS.COL_EMPLOYEE_CHARGES'), ...money('employeeCharges'), align: 'right', sortable: true },
      { key: 'irpp',         label: this.t('PAYROLL.ENGINE_RESULTS.COL_IRPP'),             ...money('irpp'), align: 'right', sortable: true },
      { key: 'netPay',       label: this.t('PAYROLL.ENGINE_RESULTS.COL_NET_PAY'),          ...money('netPay'), align: 'right', sortable: true },
      ...(this.showOld()
        ? [{ key: 'calc', label: this.t('PAYROLL.ENGINE_RESULTS.COL_CALC'), type: 'badge' as const, sortable: true }]
        : []),
      { key: 'calculatedAt', label: this.t('PAYROLL.ENGINE_RESULTS.COL_CALCULATED_AT'), type: 'date', format: { dateStyle: 'short', timeStyle: 'short' }, sortable: true },
      // Menu ⋮ des actions de ligne (`resultActions`).
      rowMenuColumn(),
    ];
  });

  readonly resultRows = computed<TableRow[]>(() => {
    const latest = this.latestIds();
    const approx = this.fxApproximate();
    // Taux provisoire : texte « ≈ … » (comme les cartes), valeur brute gardée pour le tri.
    const cell = (v: number | null | undefined) => (approx ? this.money(v) : v);
    return this.filteredResults().map(r => {
      const isLatest = latest.has(r.resultId);
      const irpp = r.aggregateIrpp ?? r.strate4;
      return {
        id:           r.resultId,
        resultId:     r.resultId,
        period:       this.periodText(r),
        // L'année puis le mois, en un nombre ; à mois égal, le calcul le plus récent d'abord.
        _periodKey:   (r.periodYear * 100 + r.periodMonth) * 1e7 + r.resultId,
        gross:        cell(r.aggregateGross),
        _n_gross:     r.aggregateGross,
        // Strates réelles : S3 = CNSS salariale, S4 = IRPP (le résultat ne porte ni net
        // imposable ni coût employeur).
        employeeCharges: cell(r.strate3),
        _n_employeeCharges: r.strate3,
        irpp:         cell(irpp),
        _n_irpp:      irpp,
        netPay:       cell(netOf(r)),
        _n_netPay:    netOf(r),
        calc: {
          label: this.t(isLatest ? 'PAYROLL.ENGINE_RESULTS.CALC_LATEST' : 'PAYROLL.ENGINE_RESULTS.CALC_OLD'),
          options: { variant: (isLatest ? 'success' : 'neutral') as BadgeVariant, size: 'sm' as const },
        },
        calculatedAt: r.calculatedAt,
      };
    });
  });

  /** Toutes les lignes filtrées, triées — l'export et la vue cartes suivent le même ordre. */
  private readonly sortedResultRows = computed(() =>
    sortTableRows(this.resultRows(), this.resultColumns(), this.resultSort()));

  /** Page courante — ce que le tableau/la grille affichent réellement. L'export prend
   *  toutes les lignes filtrées (`sortedResultRows`), pas seulement la page visible. */
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.resultRows().length / this.pageSize())));
  readonly pagedResultRows = computed(() => {
    const start = this.page() * this.pageSize();
    return this.sortedResultRows().slice(start, start + this.pageSize());
  });

  /**
   * Tri d'en-tête. Les résultats arrivent entiers en un appel puis sont paginés ici : le
   * tri porte sur tout le jeu filtré AVANT la découpe (`sortTableRows`), et la config
   * passe `manualSort` pour que la lib ne retrie pas la seule page affichée. Par défaut :
   * le mois le plus récent en premier.
   */
  readonly resultSort = signal<TableSort | null>({ key: 'period', dir: 'desc' });

  onResultSort(event: Parameters<typeof toTableSort>[0]): void {
    this.resultSort.set(toTableSort(event));
    this.page.set(0);
  }

  /** Outils de tableau communs (`tableTools`), comme sur `/finance/affaires`. */
  readonly resultTableConfig = computed<TableConfig>(() => ({
    emptyMessage: this.t('PAYROLL.ENGINE_RESULTS.EMPTY_FILTERED'),
    hoverable: true,
    ...tableTools(this.translate, 'resultId'),
    ...delegatedSort(untracked(this.resultSort)),
  }));
  readonly pagedResultCards = computed(() => {
    const start = this.page() * this.pageSize();
    return this.resultCards().slice(start, start + this.pageSize());
  });

  /** Actions de ligne, dans le menu ⋮ (`id: 'view'` → icône `visibility` ; le libellé de
   *  l'entrée est le `tooltip`). */
  readonly resultActions = computed<TableAction[]>(() => [
    { id: 'view', tooltip: this.t('PAYROLL.ENGINE_RESULTS.DETAIL_LINK'), onClick: (row: TableRow) => this.openDetail(row['resultId']) },
  ]);

  // ── « Calculer la paie » : le calcul de /payroll/engine-run, en formulaire pop-up ──────
  // Calculatrice en pop-up (2026-12-28) : paramètres à gauche, aperçu du mois à droite.
  // Le collaborateur est celui de la page : restent le pays, la période, le contrat et les
  // jours travaillés. Mêmes règles que /payroll/engine-run : contrats tarifés par le jeu de
  // paramètres actif du pays, contrat de la fiche RH repris d'office, avertissement quand le
  // mois est déjà calculé (un nouveau lancement AJOUTE un résultat).
  private readonly notification = inject(NotificationService);
  private readonly paysNames    = inject(PaysNamesService);
  private readonly userStore    = inject(UserStore);

  /** Anciens codes RH (assistant d'intégration d'avant migration) → codes de la paie. */
  private static readonly LEGACY_CONTRACT: Record<string, string> = {
    PERMANENT: 'CDI', FIXED_TERM: 'CDD', INTERN: 'STAGE',
  };

  private readonly calcPaysList = signal<PaysDto[]>([]);
  readonly calcPaysId     = signal<number | null>(null);
  readonly calcMonth      = signal(new Date().getMonth() + 1);
  readonly calcYear       = signal(new Date().getFullYear());
  readonly calcContract   = signal('');
  readonly calcJours      = signal(22);
  readonly calcContracts  = signal<string[]>([]);
  readonly calcContractsLoading = signal(false);
  readonly calcPsMissing  = signal(false);
  readonly calcRunning    = signal(false);
  readonly calcError      = signal<string | null>(null);

  readonly calcPaysOptions = computed<SelectOption[]>(() =>
    this.calcPaysList().map(p => ({ value: String(p.id), label: `${this.paysNames.name(p.id, p.frenchLabel)} (${p.isoCode})` })));

  readonly calcMonthOptions = computed<SelectOption[]>(() => {
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    return Array.from({ length: 12 }, (_, i) => {
      const name = new Date(2000, i, 1).toLocaleDateString(locale, { month: 'long' });
      return { value: String(i + 1), label: name.charAt(0).toUpperCase() + name.slice(1) };
    });
  });

  readonly calcYearOptions = computed<SelectOption[]>(() => {
    const now = new Date().getFullYear();
    const years = new Set<number>([now - 3, now - 2, now - 1, now, now + 1, this.calcYear()]);
    return [...years].sort((a, b) => b - a).map(y => ({ value: String(y), label: String(y) }));
  });

  readonly calcContractOptions = computed<SelectOption[]>(() =>
    this.calcContracts().map(ct => ({ value: ct, label: contractTypeLabel(ct, this.translate) })));

  readonly calcContractPlaceholder = computed(() =>
    !this.calcPaysId()             ? this.t('PAYROLL.ENGINE_RUN.CONTRACT_NO_PAYS')
    : this.calcContractsLoading()  ? this.t('PAYROLL.COMMON.LOADING')
    : this.calcPsMissing()         ? this.t('PAYROLL.ENGINE_RUN.CONTRACT_NO_PS')
    :                                this.t('PAYROLL.ENGINE_RUN.CONTRACT_PLACEHOLDER'));

  private readonly employeeConfigs = inject(EmployeeConfigService);

  /** Contrat de la configuration paie ENREGISTRÉE (« Salaires des collaborateurs ») — celui
   *  avec lequel le net de cette configuration a été calculé ; `null` si jamais enregistrée
   *  ou sans droit de lecture de la configuration. */
  private readonly savedContract = signal<string | null>(null);
  /** Contrat proposé avant de connaître celui de la configuration enregistrée : s'il est
   *  toujours sélectionné à l'arrivée de ce dernier, l'utilisateur n'en a pas choisi d'autre. */
  private calcDefaultBeforeSaved = '';

  /** Contrat de la fiche RH, en code de la paie (« CDI », « CIVP »…). */
  private readonly hrContract = computed(() => {
    const code = (this.profile()?.contractType ?? this.employee()?.contractType)?.trim().toUpperCase();
    return code ? (EngineResultsComponent.LEGACY_CONTRACT[code] ?? code) : null;
  });

  readonly calcContractHint = computed(() => {
    const hr = this.hrContract();
    if (!hr || !this.calcContracts().length) return '';
    const contract = contractTypeLabel(hr, this.translate);
    if (!this.calcContracts().includes(hr)) return this.t('PAYROLL.ENGINE_RUN.CONTRACT_HR_NOT_PRICED', { contract });
    return this.calcContract() === hr
      ? this.t('PAYROLL.ENGINE_RUN.CONTRACT_FROM_HR')
      : this.t('PAYROLL.ENGINE_RUN.CONTRACT_HR_DIFFERS', { contract });
  });

  /** Collaborateur sorti ou archivé : le calcul reste possible, mais signalé. */
  readonly calcExitWarning = computed(() => {
    const s = this.profile()?.lifecycleStatus ?? this.employee()?.lifecycleStatus;
    if (s !== 'TERMINATED' && s !== 'ARCHIVED') return null;
    return this.t('PAYROLL.ENGINE_RUN.EXIT_WARNING', { status: this.t(`PAYROLL.ENGINE_RUN.LIFECYCLE.${s}`).toLowerCase() });
  });

  /** Mois déjà calculé : le relancer enregistre un résultat de plus. */
  readonly calcExistingWarning = computed(() => {
    const y = this.calcYear(), m = this.calcMonth();
    const r = this.results().filter(x => x.periodYear === y && x.periodMonth === m)
      .sort((a, b) => b.resultId - a.resultId)[0];
    return r ? this.t('PAYROLL.ENGINE_RUN.EXISTING_WARNING', { period: this.periodText(r), id: r.resultId }) : null;
  });

  canCalc(): boolean {
    return !!this.calcPaysId() && !!this.calcContract() && this.calcJours() >= 1 && !this.calcRunning()
      && !this.calcClosedText();
  }

  // ── Aperçu du mois (V41) : même calcul que « Lancer le calcul », rien d'enregistré ──────
  // Rejoué à chaque changement de pays / période / contrat / jours tant que la pop-up est
  // ouverte : heures sup. de week-end, absences, autorisations, primes, avances et net estimé.
  readonly calcOpen           = signal(false);

  // ── Pop-up de la lib (ModalService), même configuration que « Simulation individuelle ».
  //    `calcOpen` reste la source : le passer à false (Annuler, calcul lancé…) ferme la pop-up,
  //    et la fermer par ✕ le repasse à false. ──
  private readonly modal = inject(ModalService);
  private readonly calcTpl = viewChild.required<TemplateRef<unknown>>('calcTpl');
  private calcModalRef: ModalRef | null = null;
  /** `_destroy` d'origine (retrait sans animation), pour la destruction de la page. */
  private destroyCalcModal: (() => void) | null = null;

  private readonly syncCalcModal = effect(() => {
    if (this.calcOpen() || !this.calcModalRef) return;
    const ref = this.calcModalRef;
    this.calcModalRef = null; this.destroyCalcModal = null;
    ref.close();
  });

  private readonly destroyCalcOnLeave = inject(DestroyRef).onDestroy(() => {
    const destroy = this.destroyCalcModal;
    this.calcModalRef = null; this.destroyCalcModal = null;
    destroy?.();
  });

  private openCalcModal(): void {
    if (this.calcModalRef) return;
    const ref = this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      width: '1120px',
      title: this.t('PAYROLL.ENGINE_RESULTS.CALC_TITLE'),
      subtitle: this.employeeName(),
      icon: 'calculate',
      size: 'xl',
      closeOnBackdrop: false,
      body: this.calcTpl(),
      buttons: [],
    });
    // La lib n'expose pas d'événement de fermeture : on enveloppe `_destroy` (fin de l'animation).
    const destroy = ref._destroy.bind(ref);
    this.calcModalRef = ref;
    this.destroyCalcModal = destroy;
    ref._destroy = () => {
      destroy();
      if (this.calcModalRef !== ref) return;
      this.calcModalRef = null; this.destroyCalcModal = null;
      this.calcOpen.set(false);
    };
  }

  private readonly closureLookup = inject(PeriodClosureLookupService);
  /** Le mois choisi dans la pop-up est clôturé (V46) : texte du bandeau, sinon null. */
  private readonly calcClosedMonth = signal<PeriodClosureMonthDto | null>(null);
  /** Dérivé : suit un changement de langue. */
  readonly calcClosedText = computed<string | null>(() => {
    const m = this.calcClosedMonth();
    return m ? closedText(m, k => this.t(k.key, k.params), this.translate.currentLang()) : null;
  });
  private closedSeq = 0;
  /** Clés (pays-année) déjà relues pour cette ouverture de la pop-up : une lecture fraîche par ouverture. */
  private readonly freshKeys = new Set<string>();
  private readonly watchClosed = effect(() => {
    const open = this.calcOpen(), paysId = this.calcPaysId(), year = this.calcYear(), month = this.calcMonth();
    untracked(() => {
      const seq = ++this.closedSeq;
      this.calcClosedMonth.set(null);
      if (!open) { this.freshKeys.clear(); return; }
      if (!paysId) return;
      const key = `${paysId}-${year}`;
      if (!this.freshKeys.has(key)) { this.freshKeys.add(key); this.closureLookup.forget(paysId, year); }
      this.closureLookup.month(paysId, year, month).subscribe(m => {
        if (seq !== this.closedSeq || !m || m.status !== 'CLOSED') return;
        this.calcClosedMonth.set(m);
      });
    });
  });
  readonly calcPreview        = signal<RunPayrollResponse | null>(null);
  readonly calcPreviewLoading = signal(false);
  readonly calcPreviewError   = signal<string | null>(null);
  private previewSeq = 0;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly refreshCalcPreview = effect(() => {
    const open = this.calcOpen();
    const paysId = this.calcPaysId(), contract = this.calcContract(), jours = this.calcJours();
    const year = this.calcYear(), month = this.calcMonth();
    untracked(() => {
      if (this.previewTimer) clearTimeout(this.previewTimer);
      const seq = ++this.previewSeq;
      if (!open || !paysId || !contract || jours < 1) {
        this.calcPreview.set(null);
        this.calcPreviewLoading.set(false);
        this.calcPreviewError.set(null);
        return;
      }
      this.calcPreviewLoading.set(true);
      this.calcPreviewError.set(null);
      // Court délai : un changement de mois puis d'année ne lance qu'un aperçu.
      this.previewTimer = setTimeout(() => {
        this.engineApi.previewRun({
          employeeId: this.employeeId, paysId, periodYear: year, periodMonth: month,
          contractTypeCode: contract, joursOuvresMois: jours,
        }).subscribe({
          next: r => {
            if (seq !== this.previewSeq) return;
            this.calcPreview.set(r);
            this.calcPreviewLoading.set(false);
          },
          error: e => {
            if (seq !== this.previewSeq) return;
            this.calcPreview.set(null);
            this.calcPreviewLoading.set(false);
            this.calcPreviewError.set(this.t('PAYROLL.VARIABLE_INPUTS.PREVIEW_ERROR', {
              message: e?.error?.detail ?? e?.error?.message ?? this.t('PAYROLL.ENGINE_RUN.ERROR'),
            }));
          },
        });
      }, 300);
    });
  });

  private readonly clearPreviewTimer = inject(DestroyRef).onDestroy(() => {
    if (this.previewTimer) clearTimeout(this.previewTimer);
  });

  /** Montant de l'aperçu, dans la devise du pays du calcul (celle de l'aperçu). */
  previewMoney(v: number | null | undefined): string {
    if (v == null) return '—';
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const raw = this.calcPreview()?.variableInputs?.currency ?? null;
    const currency = this.fxDisplay.realCurrency(this.calcPreview()?.paysId ?? this.calcPaysId(), raw);
    return new Intl.NumberFormat(locale, {
      ...(currency ? { style: 'currency', currency } : {}),
      minimumFractionDigits: 2, maximumFractionDigits: 3,
    }).format(v);
  }

  /** Calcul réservé à qui peut lancer le moteur (même droit que `POST /engine/run`). */
  readonly canRunEngine = computed(() => this.userStore.hasPermission('PAYROLL_RUN_ENGINE'));

  /** Guide (« Aide & guides ») : le bulletin ouvert, sinon la liste des mois — ce qui est à l'écran. */
  readonly guideSteps = computed<GuideStep[]>(() => {
    const head = [GUIDE_WELCOME, GUIDE_CARD, GUIDE_ACTIONS];
    if (!this.results().length) return head;
    return this.selectedResultId() ? [...head, GUIDE_PAYSLIP] : [...head, GUIDE_KPIS, GUIDE_TOOLBAR, GUIDE_PERIODS];
  });

  /** Arrivée avec `?calc=1` (« Calculer sa paie » de /payroll/employee-config) : pop-up
   *  ouverte dès le premier rendu, `?pays=` pré-sélectionné ; les deux paramètres sont
   *  ensuite retirés de l'adresse (un F5 ne rouvre pas la pop-up). */
  private readonly openCalcFromUrl = afterNextRender(() => {
    const q = this.route.snapshot.queryParamMap;
    if (q.get('calc') !== '1') return;
    const pays = Number(q.get('pays'));
    this.router.navigate([], { relativeTo: this.route, queryParams: { calc: null, pays: null },
      queryParamsHandling: 'merge', replaceUrl: true });
    if (this.canRunEngine()) this.openCalc(pays > 0 ? pays : null);
  });

  openCalc(paysOverride: number | null = null): void {
    if (!this.canRunEngine()) return;
    this.calcError.set(null);
    this.calcRunning.set(false);
    this.freshKeys.clear();
    this.calcMonth.set(new Date().getMonth() + 1);
    this.calcYear.set(new Date().getFullYear());
    this.calcJours.set(22);
    // Pays du collaborateur (liste), sinon celui de ses résultats.
    const paysId = paysOverride ?? this.employee()?.paysId ?? this.results().find(r => r.paysId != null)?.paysId ?? null;
    this.calcPaysId.set(null);
    this.savedContract.set(null);
    this.employeeConfigs.getSavedContractTypes([this.employeeId])
      .pipe(catchError(() => of({} as Record<number, string>)))
      .subscribe(map => {
        const saved = map[this.employeeId]?.trim().toUpperCase() ?? null;
        this.savedContract.set(saved);
        // Contrats déjà chargés et contrat encore celui proposé par défaut : on bascule sur
        // celui de la configuration enregistrée s'il est tarifé.
        if (saved && this.calcContracts().includes(saved) && this.calcContract() === this.calcDefaultBeforeSaved) {
          this.calcContract.set(saved);
        }
      });
    this.onCalcPaysChange(paysId != null ? [String(paysId)] : []);
    if (!this.calcPaysList().length) {
      this.payrollApi.listPayrollPays().pipe(catchError(() => of([] as PaysDto[])))
        .subscribe(list => this.calcPaysList.set(list));
    }
    this.calcOpen.set(true);
    this.openCalcModal();
  }

  /** Ferme la calculatrice (« Annuler ») — pas pendant un calcul. */
  closeCalc(): void {
    if (this.calcRunning()) return;
    this.calcOpen.set(false);
  }

  /** Cotisations et autres retenues salariales de l'aperçu : brut − IRPP − net. */
  previewDeductions(p: RunPayrollResponse): number | null {
    if (p.aggregateGross == null || p.aggregateNet == null) return null;
    const d = p.aggregateGross - (p.aggregateIrpp ?? 0) - p.aggregateNet;
    return Math.abs(d) >= 0.0005 ? d : null;
  }

  /** « Décembre 2026 » — mois calculé, sous le net de l'aperçu. */
  readonly calcPeriodLabel = computed(() => {
    const m = monthName(this.calcMonth(), this.translate.currentLang() ?? 'fr');
    return `${m.charAt(0).toUpperCase()}${m.slice(1)} ${this.calcYear()}`;
  });

  onCalcPaysChange(selected: string[]): void {
    const id = selected[0] ? +selected[0] : null;
    if (id === this.calcPaysId()) return;
    this.calcPaysId.set(id);
    this.loadCalcContracts(id);
  }

  private contractSeq = 0;
  private loadCalcContracts(paysId: number | null): void {
    const seq = ++this.contractSeq;
    this.calcContracts.set([]);
    this.calcPsMissing.set(false);
    this.calcContract.set('');
    if (paysId == null) { this.calcContractsLoading.set(false); return; }
    this.calcContractsLoading.set(true);
    this.payrollApi.getActiveParameterSet(paysId).pipe(catchError(() => of(null))).subscribe(ps => {
      if (seq !== this.contractSeq) return;
      const types = [...new Set((ps?.socialChargeRates ?? []).map(r => r.contractType))].sort();
      this.calcContracts.set(types);
      this.calcPsMissing.set(!ps);
      this.calcContractsLoading.set(false);
      // Contrat de la configuration paie enregistrée s'il est tarifé (même contrat que le net
      // affiché dans « Salaires des collaborateurs »), sinon celui de la fiche RH, sinon CDI,
      // sinon le premier.
      const saved = this.savedContract();
      const hr = this.hrContract();
      this.calcDefaultBeforeSaved = hr && types.includes(hr) ? hr : types.includes('CDI') ? 'CDI' : types[0] ?? '';
      this.calcContract.set(saved && types.includes(saved) ? saved : this.calcDefaultBeforeSaved);
    });
  }

  /** 409 du serveur : le mois est clôturé alors que le cache disait le contraire — relire. */
  private refreshClosedAfter409(): void {
    const paysId = this.calcPaysId(), year = this.calcYear(), month = this.calcMonth();
    if (!paysId) return;
    this.closureLookup.forget(paysId, year);
    this.closureLookup.month(paysId, year, month).subscribe(m => {
      if (paysId === this.calcPaysId() && year === this.calcYear() && month === this.calcMonth()) {
        this.calcClosedMonth.set(m && m.status === 'CLOSED' ? m : null);
      }
    });
  }

  /** Bouton « Lancer le calcul » de la pop-up — gardé ici aussi : un ModalButton n'a pas de
   *  `disabled` réactif. Succès : pop-up fermée, historique rechargé, bulletin ouvert. */
  submitCalc(): void {
    if (this.calcRunning()) return;
    if (this.calcClosedText()) { this.calcError.set(this.calcClosedText()); return; }
    if (!this.canCalc()) {
      this.calcError.set(this.t('PAYROLL.ENGINE_RESULTS.CALC_INCOMPLETE'));
      return;
    }
    this.calcRunning.set(true);
    this.calcError.set(null);
    this.engineApi.runPayroll({
      employeeId:       this.employeeId,
      paysId:           this.calcPaysId()!,
      periodYear:       this.calcYear(),
      periodMonth:      this.calcMonth(),
      contractTypeCode: this.calcContract(),
      joursOuvresMois:  this.calcJours(),
    }).subscribe({
      next: r => {
        this.calcRunning.set(false);
        this.calcOpen.set(false);
        this.results.update(list => [...list, r]);
        this.empSearched.set(true);
        this.notification.success(this.t('PAYROLL.ENGINE_RESULTS.CALC_SUCCESS', { period: this.periodText(r), id: r.resultId }));
        this.openDetail(r.resultId);
      },
      error: e => {
        this.calcRunning.set(false);
        if (e?.status === 409) this.refreshClosedAfter409();
        this.calcError.set(e?.error?.detail ?? e?.error?.message ?? this.t('PAYROLL.ENGINE_RUN.ERROR'));
      },
    });
  }
}

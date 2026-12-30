import { DrawerComponent, type DrawerConfig } from '@khalilrebhiitec/daf360';
import { SelectDropDownDirective } from '../../shared/select-drop-down.directive';
import { BodyPortalDirective } from '../../shared/body-portal.directive';
import { HistoryEntry, HistoryTableComponent } from '../../shared/history/history-table.component';
import { EMPTY, Observable } from 'rxjs';
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { flagEntity, injectHeaderPays } from '../../core/header-pays';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, of } from 'rxjs';
import { contractTypeLabel, EmployeeListItem, HrContractType, HrProfileService } from '../../core/hr-profile.service';
import { HrRefApiService, RefDataItemDto } from '../../core/hr-ref-api.service';
import {
  CohortAggregateResponse,
  CohortMessage,
  CohortReportSection,
  EmployeeWhatIfResponse,
  EmployeeWhatIfRow,
  PayrollApiService,
  PaysDto,
  WhatIfFigures,
} from '../../core/payroll-api.service';
import { UserStore } from '../../core/user.store';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { monthOfDate } from '../../core/currency.service';
import { NotificationService } from '../../core/notification.service';
import { CohortHistoryService, type CohortHistoryEntry } from './cohort-history.service';
import { searchTableRows, tableTools } from '../../shared/table-tools';
import { saveBlob } from '../../shared/blob-download';
import { ExcelExportButtonComponent } from '../../shared/excel-export-button.component';
import {
  BarChartComponent,
  ButtonComponent,
  CardComponent,
  DataTableComponent,
  FieldMessageComponent,
  FilterChipsComponent,
  FilterComponent,
  FormFieldComponent,
  HelpPopoverComponent,
  MetricCardComponent,
  countActiveFilters,
  type BarChartBar,
  type BarChartOptions,
  type BarChartSegmentVariant,
  type FilterField,
  type FilterResult,
  ModalService,
  PageComponent,
  PageHeaderComponent,
  RadioGroupComponent,
  SearchToolbarComponent,
  SectionCardComponent,
  SelectComponent,
  StatusBadgeComponent,
  StepperComponent,
  TabsComponent,
  type BadgeOptions,
  type BreadcrumbItem,
  type ButtonOptions,
  type MetricCardOptions,
  type MetricDelta,
  type PageHeaderBadge,
  type RadioOption,
  type SelectOption,
  type StepperConfig,
  type StepperStep,
  type TabItem,
  type TableColumn,
  type TableConfig,
  type TableRow,
} from '@khalilrebhiitec/daf360';

type ScopeMode = 'GROUP' | 'EMPLOYEE';

/** Une grandeur avant (a) / après (b) modification. */
/** Un bloc clé / valeur de la carte « Détails ». */
type DetailBlock = { id: string; title: string; rows: { key: string; value: string; ok?: boolean }[] };
type Pair = { id: string; label: string; a: number | null | undefined; b: number | null | undefined };

/** Les grandeurs du tableau (net, brut, IRPP, cotisations, charges, coût), avant / après. */
const TIMELINE_SERIES: readonly { id: string; labelKey: string; pick: (x: WhatIfFigures) => number }[] = [
  { id: 'net',          labelKey: 'PAYROLL.COHORT.DETAIL.CHART_NET',    pick: x => x.netInHand },
  { id: 'gross',        labelKey: 'PAYROLL.COHORT.DETAIL.CHART_GROSS',  pick: x => x.gross },
  { id: 'irpp',         labelKey: 'PAYROLL.COHORT.DETAIL.SEG_IRPP',     pick: x => x.irppAmount },
  { id: 'empCharges',   labelKey: 'PAYROLL.COHORT.DETAIL.SEG_EMPLOYEE', pick: x => x.employeeCharges },
  { id: 'emplrCharges', labelKey: 'PAYROLL.COHORT.DETAIL.SEG_EMPLOYER', pick: x => x.employerCharges },
  { id: 'cost',         labelKey: 'PAYROLL.COHORT.DETAIL.CHART_COST',   pick: x => x.loadedCost },
];

/**
 * Parts du coût employeur, de bas en haut d'une colonne du graphique « Coût employeur par
 * simulation » : net, cotisations, IRPP = le brut ; puis les charges ajoutées par l'employeur.
 * EN TEST : couleurs de statut de la lib — net vert, charges patronales orange, cotisations
 * rouge (saumon), IRPP ambre. Couleurs de marque d'avant : net tertiary, cotisations teal,
 * IRPP secondary, charges patronales primary.
 */
const COST_PARTS: readonly { id: string; key: string; kind: string; variant: BarChartSegmentVariant }[] = [
  { id: 'net',          key: 'SEG_NET',      kind: 'net',   variant: 'success' },
  { id: 'empCharges',   key: 'SEG_EMPLOYEE', kind: 'emp',   variant: 'refused' },
  { id: 'irpp',         key: 'SEG_IRPP',     kind: 'irpp',  variant: 'warning' },
  { id: 'emplrCharges', key: 'SEG_EMPLOYER', kind: 'emplr', variant: 'pending' },
];
/** Hauteur du graphique « Coût employeur par simulation », en px. */
const SIM_CHART_PX = 340;
type ChangeType = 'PERCENT' | 'AMOUNT';
type SalaryBase = 'NET' | 'GROSS';

/**
 * Codes non bloquants déjà montrés ailleurs : dans le panneau « Détails » (effectifs, avantages)
 * ou par l'état vide / masqué de la colonne droite et la pop-up de couverture faible.
 */
const PLACED_CODES = new Set([
  'EMPTY', 'SUPPRESSED', 'EXCLUDED_NO_SALARY', 'FAILED', 'NON_CONVERGED', 'LOW_COVERAGE', 'BENEFITS_ASSUMED',
]);

/** One line of the single-employee comparison: a stratum or a charge, current → new. */
interface StratumLine { key: string; label: string; current: number; projected: number; }

/**
 * `/payroll/cohort` — salary what-if on a group of employees or on one employee (B3).
 *
 * Who sees what is decided by the server (DEC1): `visibility = AGGREGATE` responses carry
 * totals only, and no amount below the minimum group size (`suppressed`). The per-employee
 * table and the "one employee" mode are only offered to PAYROLL_VIEW_INDIVIDUAL holders —
 * the server refuses them to anyone else anyway (403).
 *
 * All amounts come unrounded from the API and are rounded here for display (DEC14).
 */
@Component({
  selector: 'app-cohort',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, TranslatePipe, ExcelExportButtonComponent,
    BarChartComponent, ButtonComponent, CardComponent, DataTableComponent, FieldMessageComponent, FormFieldComponent, MetricCardComponent,
    PageComponent, PageHeaderComponent, RadioGroupComponent, SearchToolbarComponent, SectionCardComponent, SelectComponent, SelectDropDownDirective,
    StatusBadgeComponent, StepperComponent, TabsComponent,
    FilterComponent, FilterChipsComponent, HelpPopoverComponent,
    DrawerComponent, BodyPortalDirective, HistoryTableComponent,
  ],
  templateUrl: './cohort.component.html',
  // Mêmes styles de squelette que le simulateur (simulator.component.ts) : carte d'étape,
  // barre d'actions flottante, fiche en deux colonnes. En styles de composant pour la même
  // raison : une classe Tailwind inédite n'existe pas tant que le remote n'est pas reconstruit.
  styles: [`
    /* Valeur de la modification sans flèches (ascenseur), demande du 2026-12-23 ; ::ng-deep : l'input
       est celui de daf-form-field (lib). Les valeurs négatives restent permises (baisse de salaire). */
    :host ::ng-deep .no-spinner input[type='number']::-webkit-outer-spin-button,
    :host ::ng-deep .no-spinner input[type='number']::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    :host ::ng-deep .no-spinner input[type='number'] { appearance: textfield; -moz-appearance: textfield; }

    /* Pill Pourcentage / Montant en vert, comme .wip-mode-tabs de la facturation. */
    .change-mode-tabs {
      --color-tertiary: #006b58;
      --color-tertiary-container: #d1fae5;
      --color-on-tertiary-container: #065f46;
    }
    /* Étape « Modification » : grille 2 × 2, mêmes colonnes que Grade / Discipline. */
    .change-grid { display: grid; grid-template-columns: 1fr; gap: 1.5rem; }
    @media (min-width: 640px) {
      .change-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; }
    }
    .change-cell { display: flex; flex-direction: column; gap: 0.375rem; min-width: 0; }
    /* Même typo que le libellé de daf-radio-group (text-label-md font-medium). */
    .change-label { font-size: 0.875rem; font-weight: 500; line-height: 1.25rem; color: var(--color-on-surface); }
    /* Bandeau d'info sous la grille, sur toute la largeur (affichage d'origine). */
    .change-hint { grid-column: 1 / -1; }
    .detail-split { display: flex; flex-wrap: wrap; gap: 2rem; align-items: flex-start; }
    .detail-aside { flex: 0 1 30%; min-width: 320px; max-width: 420px; }
    .detail-aside__sticky { position: sticky; top: 1.5rem; display: flex; flex-direction: column; gap: 1.5rem; }
    .detail-main  { flex: 1 1 480px; min-width: 0; display: flex; flex-direction: column; gap: 1.5rem; }
    .kpi-row { display: grid; gap: 1.5rem; align-items: stretch; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
    .kpi-caption { margin: -0.75rem 0 0; font-size: 0.75rem; color: var(--color-on-surface-variant); }
    .kpi-cell { display: flex; flex-direction: column; min-width: 0; min-height: 118px; }
    /* Cadre des graphiques : aspect d'une carte, mais overflow visible — l'info-bulle de
       daf-bar-chart dépasse au-dessus de la plus haute barre, la légende en dessous. */
    /* En-tête du graphique « axe du temps », calqué sur la fiche affaire (facturation) :
       titre + plage à gauche, Filtres + (i) à droite. */
    .timeline-head {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 0.75rem 1rem;
      align-items: center;
    }
    .timeline-title { min-width: 0; }
    .timeline-title-main {
      margin: 0;
      font-size: 0.9375rem;
      font-weight: 700;
      color: var(--color-on-surface);
    }
    .timeline-title-range {
      margin: 0.25rem 0 0;
      font-size: 0.8125rem;
      color: var(--color-on-surface-variant);
    }
    .timeline-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      justify-content: flex-end;
    }
    .chart-help-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border: 0;
      border-radius: 9999px;
      background: transparent;
      color: var(--color-outline, #74777d);
      cursor: help;
    }
    .chart-help-btn:hover, .chart-help-btn:focus-visible { color: var(--color-tertiary, #00a389); outline: none; }
    .chart-help-btn .material-symbols-outlined { font-size: 20px; line-height: 1; }
    .timeline-block { display: flex; flex-direction: column; gap: 1rem; margin-bottom: 0.5rem; }

    /* Histogramme de la lib : plus d'espace entre les colonnes (Sim. A, Sim. B…). Le même écart
       sur la ligne des barres (div.relative.flex.items-end) et celle des libellés
       (div.mt-2.flex[aria-hidden]) : c'est ce qui garde chaque libellé sous sa colonne. */
    /* Les colonnes se partagent toute la largeur (largeur de la lib) : larges avec peu de
       simulations, plus fines quand on en ajoute ; l'espace entre elles reste fixe. */
    :host ::ng-deep .sim-colors div.relative.flex.items-end.gap-2,
    :host ::ng-deep .sim-colors div.mt-2.flex.gap-2[aria-hidden="true"] { gap: 2.5rem; }
    /* Largeur de barre plafonnée à 120 px (comme les colonnes mensuelles de facturation),
       centrée dans sa colonne : avec 2 simulations les barres ne s'étalent plus sur toute la
       largeur ; la colonne garde sa place et son libellé. */
    :host ::ng-deep .sim-colors div.relative.flex.items-end.gap-2 > div > button {
      max-width: 120px; margin-inline: auto;
    }
    @media (max-width: 640px) {
      .timeline-head { grid-template-columns: 1fr; }
      .timeline-actions { justify-content: flex-start; }
    }
    .chart-hint {
      display: flex; align-items: center; gap: 0.375rem; margin: -0.25rem 0 0;
      font-size: 0.75rem; color: var(--color-on-surface-variant);
    }
    .chart-hint .material-symbols-outlined { font-size: 16px; }
    .chart-card {
      position: relative; overflow: visible;
      padding: 1.25rem 1.5rem 1.25rem; border-radius: 1rem;
      background: var(--color-surface-container-lowest, #fff);
      border: 1px solid var(--color-outline-variant, #e2e8f0);
    }
    @media (max-width: 1400px) {
      .detail-split { gap: 1.5rem; }
      .detail-aside { min-width: 300px; max-width: 360px; }
    }
    @media (max-width: 1150px) {
      .detail-aside { flex: 1 1 100%; max-width: none; min-width: 0; }
      .detail-aside__sticky { position: static; }
    }
    @media (max-width: 640px) { .kpi-row { gap: 1rem; } }

    .dp { display: flex; flex-direction: column; gap: 12px; }
    .dp-card { display: flex; flex-direction: column; }
    /* Onglets Toutes | Sim. A | Sim. B… au-dessus des blocs ; défilement horizontal s'il y en a beaucoup. */
    .dp-tabs { padding: 0.75rem 1.5rem 0; overflow-x: auto; }
    .dp-block { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; }
    .dp-label {
      margin: 0; font-size: 9px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase;
      color: var(--color-on-surface-variant, #44474c);
    }
    .dp-rule { height: 1px; background: var(--color-outline-variant, #c5c6cd); opacity: .55; }
    .dp-rows { margin: 0; }
    .dp-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 5px 0; }
    .dp-row:last-child { padding-bottom: 0; }
    .dp-row__key { margin: 0; font-size: 12px; color: var(--color-on-surface-variant, #44474c); }
    .dp-row__val { margin: 0; font-size: 12.5px; font-weight: 600; text-align: right; color: var(--color-on-surface, #191c1e); }
    /* Texte et point en noir, comme les autres valeurs de la carte Détails. */
    .dp-flag { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--color-on-surface, #191c1e); }
    .dp-flag__dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }

    .sim-wizard { display: flex; flex-direction: column; gap: 1rem; }
    .form-card {
      overflow: hidden; background: #ffffff; border-radius: 16px;
      border: 1px solid #f1f5f9; box-shadow: 0 2px 8px rgba(0,0,0,.07), 0 1px 3px rgba(0,0,0,.05);
    }
    .card-head {
      display: flex; align-items: center; gap: 14px; padding: 24px 32px 20px;
      border-bottom: 1px solid #f1f5f9; background: rgba(121, 215, 190, 0.04);
    }
    .card-head__icon {
      width: 44px; height: 44px; border-radius: 12px; background: rgba(0, 107, 88, 0.1);
      display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: #006b58;
    }
    .card-head__icon .material-symbols-outlined { font-size: 22px; }
    .card-head__title { font-size: 1.1rem; font-weight: 700; color: #0b1c30; margin: 0 0 3px; line-height: 1.3; }
    .card-head__sub { font-size: 0.8125rem; color: #64748b; margin: 0; line-height: 1.5; }
    .card-head__aside { margin-left: auto; display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
    .step-body { padding: 28px 32px; }
    .validation-hint {
      margin: 0 32px 12px; padding: 10px 14px; background: rgba(26, 107, 124, 0.06);
      border: 1px solid rgba(26, 107, 124, 0.18); border-radius: 10px;
      display: flex; align-items: flex-start; gap: 8px; font-size: 12.5px; color: #1a6b7c; line-height: 1.5;
    }
    .validation-hint .material-symbols-outlined { font-size: 15px; flex-shrink: 0; margin-top: 1px; }
    .error-banner {
      margin: 0 32px 16px; padding: 12px 16px; background: #fee2e2; border: 1px solid #fca5a5;
      border-radius: 12px; display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: #991b1b;
    }
    .error-banner .material-symbols-outlined { font-size: 16px; flex-shrink: 0; margin-top: 1px; }
    .saving-hint { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 8px 0; font-size: 13px; color: #6b7280; }
    .saving-spin { animation: coh-spin 0.8s linear infinite; font-size: 16px; }
    @keyframes coh-spin { to { transform: rotate(360deg); } }

    .action-bar { display: block; position: sticky; bottom: 1rem; z-index: 40; width: 100%; max-width: 820px; margin-inline: auto; }
    .action-bar__inner { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; }
    .action-bar__side { display: flex; flex: 0 0 auto; align-items: center; gap: 0.5rem; }
    .action-bar__side--end { justify-content: flex-end; }
    .action-bar__rail { flex: 1 1 auto; min-width: 0; padding-inline: 0.875rem; border-inline: 1px solid var(--color-outline-variant); }
    .footer-action {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 8px; border: none;
      background: none; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 600;
      color: var(--color-on-surface-variant); cursor: pointer; transition: color 0.15s;
    }
    .footer-action .material-symbols-outlined { font-size: 18px; }
    .footer-action:hover:not(:disabled) { color: var(--color-teal); }
    .footer-action:focus-visible { outline: 2px solid var(--color-teal); outline-offset: 2px; }

    @media (max-width: 720px) {
      .action-bar__rail { order: 1; flex-basis: 100%; padding-inline: 0; padding-top: 0.75rem; border-inline: none; border-top: 1px solid var(--color-outline-variant); }
      .action-bar__side { flex: 1 1 auto; }
    }
    @media (max-width: 1100px) {
      .step-body { padding: 20px 24px; }
      .card-head { padding: 18px 24px 16px; }
      .validation-hint, .error-banner { margin-left: 24px; margin-right: 24px; }
    }
    @media (max-width: 768px) {
      .card-head { padding: 14px 16px 12px; gap: 10px; }
      .card-head__icon { width: 36px; height: 36px; }
      .card-head__icon .material-symbols-outlined { font-size: 18px; }
      .card-head__title { font-size: 0.95rem; }
      .step-body { padding: 16px; }
      .validation-hint, .error-banner { margin-left: 16px; margin-right: 16px; }
    }
  `],
})
export class CohortComponent implements OnInit {
  private readonly router    = inject(Router);
  private readonly notify    = inject(NotificationService);
  private readonly route     = inject(ActivatedRoute);
  private readonly api       = inject(PayrollApiService);
  private readonly hrRef     = inject(HrRefApiService);
  private readonly hrProfile = inject(HrProfileService);
  private readonly userStore = inject(UserStore);
  private readonly translate = inject(TranslateService);
  /** Devise d'affichage du shell, avec les taux finance du simulateur (même conversion partout). */
  private readonly fx        = inject(PayrollFxDisplayService);

  contractLabel(code: string): string {
    this.translate.currentLang();
    return contractTypeLabel(code, this.translate);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  private isEn(): boolean {
    return (this.translate.currentLang() ?? '').startsWith('en');
  }

  /**
   * Numéro de la simulation affiché et dans l'adresse : celui de sa 1re version. `currentId`
   * reste la version montrée (la plus récente), source du résultat.
   */
  readonly simId = computed((): number | null => {
    const id = this.currentId();
    this.history.entries();
    return id != null ? this.history.rootId(id) : null;
  });

  readonly breadcrumbs = computed((): BreadcrumbItem[] => {
    const id = this.simId();
    const base: BreadcrumbItem[] = [
      { label: this.t('PAYROLL.COMMON.BREADCRUMB_ROOT'), link: '/payroll' },
      { label: this.t('PAYROLL.COHORT.BREADCRUMB'), link: '/payroll/cohort' },
    ];
    if (id == null) return [...base, { label: this.t('PAYROLL.COHORT.BREADCRUMB_NEW') }];
    if (this.editing()) return [...base,
      { label: this.t('PAYROLL.COHORT.BREADCRUMB_RESULT', { id }), link: `/payroll/cohort/${id}` },
      { label: this.t('PAYROLL.COHORT.BREADCRUMB_EDIT') }];
    // Fiche résultat : dernier fil = onglet daf-tabs actif (Toutes / Sim. A…), quand le
    // périmètre a plusieurs simulations ; « Simulation n° X » (sans lien → bouton de la lib)
    // ramène à « Toutes » via onCrumb.
    const tab = this.detailTabs().find(t => t.id === this.detailActive());
    return [...base,
      { label: this.t('PAYROLL.COHORT.BREADCRUMB_RESULT', { id }) },
      ...(tab ? [{ label: tab.label }] : [])];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link && this.detailTabs().length) this.onDetailTab('all');
  }

  /** Titre du formulaire : « Nouvelle simulation cohorte » ou « Modifier la simulation n° X ». */
  readonly formTitle = computed(() => {
    const id = this.simId();
    return this.editing() && id != null
      ? this.t('PAYROLL.COHORT.EDIT_TITLE', { id })
      : this.t('PAYROLL.COHORT.NEW_TITLE');
  });

  // ── Formulaire en 2 étapes, comme /payroll/simulator/new ──────────────────
  /** Le résultat s'affiche À LA PLACE du formulaire ; « Modifier la simulation » le ramène. */
  readonly resultView = computed(() => !!this.result() || !!this.employeeResult());

  readonly currentStep = signal(0);
  private static readonly STEP_ICONS = ['group_work', 'tune'];

  readonly steps = computed((): StepperStep[] => [
    { title: this.t('PAYROLL.COHORT.STEPPER.S1_TITLE'),
      completed: !!this.paysId() && (this.scopeMode() === 'GROUP' || this.employeeId() != null) },
    { title: this.t('PAYROLL.COHORT.STEPPER.S2_TITLE'), completed: !this.valueError() },
  ]);

  readonly cardIcon  = computed(() => CohortComponent.STEP_ICONS[this.currentStep()] ?? 'calculate');
  readonly cardTitle = computed(() =>
    this.t(this.currentStep() === 0 ? 'PAYROLL.COHORT.SCOPE_TITLE' : 'PAYROLL.COHORT.CHANGE_TITLE'));
  readonly cardSub = computed(() =>
    this.t('PAYROLL.SIMULATOR.STEPPER.COUNTER', { current: this.currentStep() + 1, total: this.steps().length })
    + ' · ' + this.t(`PAYROLL.COHORT.STEPPER.S${this.currentStep() + 1}_DESC`));

  readonly stepperConfig = computed((): StepperConfig => ({
    chrome: 'header-only',
    labelDensity: 'quiet',
    clickableSteps: true,
    stepperLabel: this.t('PAYROLL.COHORT.STEPPER.ARIA'),
  }));

  readonly nextButtonOptions = computed((): ButtonOptions => {
    const last = this.currentStep() === this.steps().length - 1;
    return {
      variant:  'teal',
      pill:     true,
      label:    this.t(last ? 'PAYROLL.COHORT.SUBMIT' : 'PAYROLL.SIMULATOR.STEPPER.NEXT'),
      iconEnd:  last ? 'calculate' : 'arrow_forward',
      loading:  last && this.loading(),
      disabled: last && !this.canSubmit(),
    };
  });

  /** Ce qui manque pour simuler — affiché à la dernière étape, comme le simulateur. */
  readonly blockingReason = computed((): string | null => {
    if (this.scopeMode() === 'EMPLOYEE' && this.employeeId() == null) return this.t('PAYROLL.COHORT.BLOCKING_NO_EMPLOYEE');
    return this.valueError();
  });

  /** Badge à droite du titre de la carte d'étape. */
  readonly stepBadge = computed((): { label: string; options: BadgeOptions } => this.currentStep() === 0
    ? { label: this.scopeLabel(), options: { variant: 'secondary', size: 'sm' } }
    : { label: this.changeShort(), options: { variant: 'success', size: 'sm' } });

  /** Libellé de la révision saisie, ex. « +15,00 % du salaire net actuel ». */
  private changeShort(): string {
    return this.changeLabel({ changeType: this.changeType(), modifierValue: this.changeValue() ?? 0,
      salaryBase: this.salaryBase(), localCurrency: this.currency() });
  }

  /** « BC1 · Génie Civil · CDI », « Tous les employés » ou le nom de l'employé. */
  readonly scopeLabel = computed((): string => {
    if (this.scopeMode() === 'EMPLOYEE') {
      const id = this.employeeId();
      return id != null ? this.employeeName(id) : this.t('PAYROLL.COHORT.SCOPE_EMPLOYEE');
    }
    const parts = [
      this.grade() ? this.codesOf(this.grade()).join(', ') : null,
      this.discipline() ? this.disciplineLabels(this.discipline()) : null,
      this.contractType() ? this.codesOf(this.contractType()).join(', ') : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : this.t('PAYROLL.COHORT.GROUP_ALL');
  });

  /** Pastilles de l'en-tête du formulaire : pays · périmètre · révision. */
  readonly formBadges = computed((): PageHeaderBadge[] => {
    const badges: PageHeaderBadge[] = [];
    const pays = this.paysOptions()[0];
    if (pays) badges.push({ label: pays.label, variant: 'primary', size: 'sm' });
    badges.push({ label: this.scopeLabel(), variant: 'secondary', size: 'sm' });
    if (!this.valueError() && this.changeValue()) badges.push({ label: this.changeShort(), variant: 'success', size: 'sm' });
    return badges;
  });

  /** Titre de la fiche résultat : le groupe simulé ou le nom de l'employé. */
  readonly resultTitle = computed((): string => {
    const er = this.employeeResult();
    if (er) return this.employeeName(er.employee.profileUserId);
    // Le libellé enregistré avec la simulation : la liste des disciplines peut ne pas être chargée.
    const id = this.currentId();
    const saved = id != null ? this.history.entries().find(e => e.id === id)?.scopeLabel : null;
    return this.t('PAYROLL.COHORT.RESULT_GROUP_TITLE', { label: saved ?? this.scopeLabel() });
  });

  goToStep(index: number): void {
    this.currentStep.set(Math.max(0, Math.min(this.steps().length - 1, index)));
  }
  nextStep(): void { this.goToStep(this.currentStep() + 1); }
  prevStep(): void { this.goToStep(this.currentStep() - 1); }

  /** `/payroll/cohort/:id/edit` : formulaire pré-rempli, sur la dernière étape. */
  backToForm(): void {
    const id = this.simId();
    this.router.navigate(id != null ? [String(id), 'edit'] : ['new'], { relativeTo: this.route.parent });
  }

  /** Retour à la liste `/payroll/cohort`. */
  backToHome(): void {
    // Retour sur l'onglet de la liste qui correspond au mode affiché.
    this.router.navigate(['.'], {
      relativeTo: this.route.parent,
      queryParams: this.scopeMode() === 'EMPLOYEE' ? { tab: 'employee' } : {},
    });
  }

  print(): void { window.print(); }

  // ── Export de la fiche entière (Excel / PDF), comme /payroll/simulator/:id ──
  // Le serveur ne garde pas les simulations cohorte : on lui envoie la fiche affichée en
  // sections (libellés traduits, montants en nombres) et il la met en forme.
  readonly exportingReport = signal<'xlsx' | 'pdf' | null>(null);

  private reportSections(): CohortReportSection[] {
    const r = this.result(), er = this.employeeResult();
    const src = er ?? r;
    if (!src) return [];
    const sections: CohortReportSection[] = [];
    const cur = src.localCurrency;
    const pctOf = (a: number | null | undefined, b: number | null | undefined) =>
      a != null && b != null && a !== 0 ? (b - a) / a * 100 : null;

    // 1 · Synthèse : les 4 indicateurs, tels qu'affichés.
    const kpis = this.resultKpis();
    if (kpis.length) {
      sections.push({
        title: this.t('PAYROLL.COHORT.EXPORT.SECTION_SUMMARY'),
        headers: [this.t('PAYROLL.COHORT.EXPORT.COL_ITEM'), this.t('PAYROLL.COHORT.EXPORT.COL_VALUE'), this.t('PAYROLL.COHORT.EXPORT.COL_NOTE')],
        rows: kpis.map(k => [k.label, k.value, k.delta?.value ?? null]),
      });
    }

    // 2 · Détails : périmètre, révision, calcul, effectifs (panneau de gauche).
    sections.push({
      title: this.t('PAYROLL.COHORT.EXPORT.SECTION_DETAILS'),
      headers: [this.t('PAYROLL.COHORT.EXPORT.COL_BLOCK'), this.t('PAYROLL.COHORT.EXPORT.COL_ITEM'), this.t('PAYROLL.COHORT.EXPORT.COL_VALUE')],
      rows: this.detailBlocks().flatMap(b => b.rows.map(row => [b.title, row.key, row.value])),
    });

    // 3 · Moyennes (groupe) ou strates (un employé) : avant / après / écart.
    const compareHeaders = (first: string) => [first, `${this.t('PAYROLL.COHORT.CURRENT')} (${cur ?? ''})`.replace(' ()', ''),
      `${this.t('PAYROLL.COHORT.NEW')} (${cur ?? ''})`.replace(' ()', ''), this.t('PAYROLL.COHORT.DELTA'), this.t('PAYROLL.COHORT.DETAIL.AVG_COL_PCT')];
    if (er) {
      sections.push({
        title: this.t('PAYROLL.COHORT.STRATA.TITLE'),
        headers: compareHeaders(this.t('PAYROLL.COHORT.STRATA.TITLE')),
        rows: this.strataLines().map(l => [l.label, l.current, l.projected, l.projected - l.current, pctOf(l.current, l.projected)]),
      });
    } else if (r && this.averagePairs().length) {
      sections.push({
        title: this.t('PAYROLL.COHORT.DETAIL.AVERAGES_TITLE'),
        headers: compareHeaders(this.t('PAYROLL.COHORT.DETAIL.AVG_COL_ITEM')),
        rows: this.averagePairs().map(p => [p.label, p.a ?? null, p.b ?? null,
          p.a != null && p.b != null ? p.b - p.a : null, pctOf(p.a, p.b)]),
      });
    }

    // 4 · Employés (groupe, vue individuelle seulement : sinon le serveur ne les a pas envoyés).
    if (r?.employees?.length) {
      const names = this.employeeNames();
      sections.push({
        title: this.t('PAYROLL.COHORT.DETAIL.TAB_EMPLOYEES'),
        headers: [
          this.t('PAYROLL.COHORT.TABLE.EMPLOYEE'), this.t('PAYROLL.COHORT.TABLE.CONTRACT'),
          this.t('PAYROLL.COHORT.EXPORT.NET_BEFORE'), this.t('PAYROLL.COHORT.EXPORT.NET_AFTER'),
          this.t('PAYROLL.COHORT.EXPORT.GROSS_BEFORE'), this.t('PAYROLL.COHORT.EXPORT.GROSS_AFTER'),
          this.t('PAYROLL.COHORT.EXPORT.COST_BEFORE'), this.t('PAYROLL.COHORT.EXPORT.COST_AFTER'),
          this.t('PAYROLL.COHORT.TABLE.DELTA'), this.t('PAYROLL.COHORT.TABLE.DELTA_PCT'), this.t('PAYROLL.COHORT.TABLE.FLAGS'),
        ],
        rows: r.employees.map(e => [
          names.get(e.profileUserId) ?? `#${e.profileUserId}`,
          e.contractType ? this.contractLabel(e.contractType) : null,
          e.current.netInHand, e.projected.netInHand,
          e.current.gross, e.projected.gross,
          e.current.loadedCost, e.projected.loadedCost,
          e.deltaLoadedCost, e.deltaLoadedCostPct ?? null,
          [
            e.nonConverged ? this.t('PAYROLL.COHORT.FLAG_NON_CONVERGED') : null,
            e.benefitsAssumed ? this.t('PAYROLL.COHORT.FLAG_BENEFITS_ASSUMED') : null,
            e.grossSource === 'CONFIG' ? this.t('PAYROLL.COHORT.FLAG_GROSS_CONFIG') : null,
          ].filter(Boolean).join(' · ') || null,
        ]),
      });
    }

    // 5 · Devises (EUR / CHF), telles qu'affichées.
    const fx = this.fxRows();
    if (fx.length) {
      sections.push({
        title: this.t('PAYROLL.COHORT.DETAIL.TAB_FX'),
        headers: this.fxColumns().map(c => c.label),
        rows: fx.map(x => [x['currency'] as string, x['current'] as string, x['projected'] as string]),
      });
    }

    // 6 · Messages du serveur (erreurs et remarques), s'il y en a.
    const msgs = this.resultMessages();
    if (msgs.length) {
      sections.push({
        title: this.t('PAYROLL.COHORT.EXPORT.SECTION_MESSAGES'),
        headers: [this.t('PAYROLL.COHORT.EXPORT.COL_LEVEL'), this.t('PAYROLL.COHORT.EXPORT.COL_MESSAGE')],
        rows: msgs.map(m => [m.level, this.messageText(m, src)]),
      });
    }
    return sections;
  }

  exportReport(format: 'xlsx' | 'pdf'): void {
    const src = this.employeeResult() ?? this.result();
    if (!src || this.exportingReport()) return;
    this.exportError.set(null);
    this.exportingReport.set(format);
    const lang = this.isEn() ? 'en' : 'fr';
    this.api.exportCohortReport({
      title: `${this.t('PAYROLL.COHORT.TITLE')} — ${this.scopeLabel()}`,
      subtitle: this.changeLabel({ changeType: src.changeType, modifierValue: src.modifierValue,
        salaryBase: src.salaryBase, localCurrency: src.localCurrency }),
      sections: this.reportSections(),
    }, format, lang, this.currentRef()).subscribe({
      next: blob => {
        this.exportingReport.set(null);
        const id = this.currentId();
        saveBlob(blob, `${lang === 'en' ? 'Cohort_simulation' : 'Simulation_cohorte'}${id != null ? '-' + id : ''}.${format}`);
      },
      error: () => {
        this.exportingReport.set(null);
        this.exportError.set(this.t('PAYROLL.COHORT.TABLE.EXPORT_FAILED'));
      },
    });
  }

  // ── Fiche résultat ────────────────────────────────────────────────────────
  readonly activeTab = signal('overview');

  readonly resultTabs = computed((): TabItem[] => {
    const tabs: TabItem[] = [{ id: 'overview', label: this.t('PAYROLL.COHORT.DETAIL.TAB_OVERVIEW'), icon: 'dashboard' }];
    const r = this.result();
    // Un employé : ses strates sont dans la Vue générale.
    if (!this.employeeResult() && r?.employees?.length) {
      tabs.push({ id: 'employees', label: this.t('PAYROLL.COHORT.DETAIL.TAB_EMPLOYEES'), icon: 'group' });
    }
    tabs.push({ id: 'fx', label: this.t('PAYROLL.COHORT.DETAIL.TAB_FX'), icon: 'currency_exchange' });
    return tabs;
  });
  readonly currentTab = computed(() =>
    this.resultTabs().some(t => t.id === this.activeTab()) ? this.activeTab() : 'overview');

  /**
   * Les 4 indicateurs : la SOMME DES AJOUTS de toutes les simulations du même périmètre
   * (scopeEntries), quelle que soit la colonne ouverte dans l'histogramme — Net +180 (A)
   * + 120 (B) + 200 (C) = +500. Le point de départ (« actuel ») est celui de la plus récente.
   * Une nouvelle simulation (Modifier → calcul) s'ajoute donc aux cartes.
   */
  /**
   * Versions prises par les cartes KPI, selon l'onglet de la carte de gauche : « Toutes » =
   * somme des ajouts de toutes les versions ; « Sim. B » = cette version seule.
   */
  private readonly kpiEntries = computed((): CohortHistoryEntry[] => {
    if (this.detailActive() === 'all') return this.scopeEntries();
    const e = this.detailEntry();
    return e ? [e] : this.scopeEntries();
  });

  readonly resultKpis = computed((): { label: string; value: string; delta?: MetricDelta; options: MetricCardOptions }[] => {
    const er = this.employeeResult();
    const all = this.kpiEntries();
    if (er) {
      const list = all.map(e => e.employeeResult).filter((x): x is EmployeeWhatIfResponse => !!x);
      const sims = list.length ? list : [er];
      const base = sims[sims.length - 1].employee.current, cur = er.localCurrency;
      const sum = (f: (x: WhatIfFigures) => number) =>
        sims.reduce((s, x) => s + f(x.employee.projected) - f(x.employee.current), 0);
      const kpi = (label: string, f: (x: WhatIfFigures) => number, icon: string, color: string, bg: string) => {
        const a = f(base), d = sum(f);
        return {
          label, value: this.money(a + d, cur),
          delta: { value: `${this.money(a, cur)} → ${this.signed(d, cur)}`, direction: 'neutral' } as MetricDelta,
          options: { icon, iconColor: color, iconBg: bg } satisfies MetricCardOptions,
        };
      };
      const dCost = sum(x => x.loadedCost);
      return [
        kpi(this.t('PAYROLL.COHORT.DETAIL.KPI_NET'), x => x.netInHand, 'paid', 'text-tertiary', 'bg-tertiary/10'),
        kpi(this.t('PAYROLL.COHORT.DETAIL.KPI_GROSS'), x => x.gross, 'payments', 'text-secondary', 'bg-secondary/10'),
        kpi(this.t('PAYROLL.COHORT.DETAIL.KPI_COST'), x => x.loadedCost, 'account_balance_wallet', 'text-primary', 'bg-primary/10'),
        {
          label: this.t('PAYROLL.COHORT.DETAIL.KPI_DELTA'), value: this.signed(dCost, cur),
          delta: { value: this.t('PAYROLL.SIMULATOR.RESULT.PER_YEAR', { amount: this.signed(dCost * 12, cur) }),
                   direction: 'neutral' } as MetricDelta,
          options: { icon: 'compare_arrows', iconColor: 'text-teal', iconBg: 'bg-teal/10' },
        },
      ];
    }
    const r = this.result();
    if (!r || r.currentMonthlyCost == null || r.suppressed || !(r.matched ?? 0)) return [];
    const list = all.map(e => e.result).filter((x): x is CohortAggregateResponse => !!x && x.currentMonthlyCost != null);
    const sims = list.length ? list : [r];
    const base = sims[sims.length - 1].currentMonthlyCost ?? 0, cur = r.localCurrency;
    const dMonth = sims.reduce((s, x) => s + (x.deltaMonthly ?? 0), 0);
    const dYear = sims.reduce((s, x) => s + (x.deltaAnnual ?? 0), 0);
    const pct = base ? dMonth / base * 100 : null;
    const up = (v: number) => v >= 0;
    return [
      { label: this.t('PAYROLL.COHORT.METRIC_CURRENT'), value: this.money(base, cur),
        options: { icon: 'payments', iconColor: 'text-on-surface-variant', iconBg: 'bg-surface-container' } },
      { label: this.t('PAYROLL.COHORT.METRIC_PROJECTED'), value: this.money(base + dMonth, cur),
        options: { icon: 'trending_up', iconColor: 'text-primary', iconBg: 'bg-primary/10' } },
      { label: this.t('PAYROLL.COHORT.METRIC_DELTA_MONTHLY'), value: this.signed(dMonth, cur),
        delta: { value: this.pct(pct), direction: (pct ?? 0) > 0 ? 'up' : (pct ?? 0) < 0 ? 'down' : 'neutral' },
        options: { icon: 'compare_arrows', iconColor: up(dMonth) ? 'text-success' : 'text-danger', iconBg: up(dMonth) ? 'bg-success/10' : 'bg-danger/10' } },
      { label: this.t('PAYROLL.COHORT.METRIC_DELTA_ANNUAL'), value: this.signed(dYear, cur),
        options: { icon: 'calendar_today', iconColor: up(dYear) ? 'text-success' : 'text-danger', iconBg: up(dYear) ? 'bg-success/10' : 'bg-danger/10' } },
    ];
  });

  /**
   * Sous les cartes : « Somme des ajouts de 3 simulations (27/11 → 02/12) » sur « Toutes »,
   * « Chiffres de Sim. B seule (27/11 14:28) » sur un onglet de version.
   */
  readonly kpiCaption = computed((): string => {
    const all = this.kpiEntries();
    if (!all.length || !this.resultKpis().length) return '';
    const loc = this.isEn() ? 'en-US' : 'fr-FR';
    if (this.detailActive() !== 'all' && this.detailTabs().length) {
      const e = all[0];
      const when = new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      return this.t('PAYROLL.COHORT.DETAIL.KPI_ONE_CAPTION', {
        name: this.simNames().get(e.id) ?? '', date: when.format(new Date(e.createdAt)) });
    }
    const fmt = new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit' });
    const first = fmt.format(new Date(all[0].createdAt)), last = fmt.format(new Date(all[all.length - 1].createdAt));
    return this.t('PAYROLL.COHORT.DETAIL.KPI_SUM_CAPTION', {
      n: all.length, range: first === last ? first : `${first} → ${last}`,
    });
  });

  /** Blocs clé / valeur de la carte « Détails » (colonne gauche). */
  readonly detailBlocks = computed((): DetailBlock[] => this.blocksFor(this.result(), this.employeeResult(),
    { grade: this.grade(), discipline: this.discipline(), contractType: this.contractType() }));

  /**
   * Blocs « Détails » d'une simulation quelconque (la fiche ouverte ou une autre colonne de
   * l'histogramme, onglets de la carte) : tout est lu dans le résultat et le périmètre passés.
   */
  private blocksFor(r: CohortAggregateResponse | null, er: EmployeeWhatIfResponse | null,
                    s: Pick<CohortHistoryEntry, 'grade' | 'discipline' | 'contractType'>): DetailBlock[] {
    const src = er ?? r;
    const messages = (er?.messages ?? r?.messages ?? []).filter(m => m.code !== 'BENEFITS_NONE_SELECTED');
    const low = !!r && ((r.messages ?? []).some(m => m.code === 'LOW_COVERAGE')
      || (r.coverage != null && r.minCoverage != null && r.coverage < r.minCoverage));
    if (!src) return [];
    const keep = (rows: { key: string; value: string | null | undefined; ok?: boolean }[]) =>
      rows.filter((x): x is { key: string; value: string; ok?: boolean } => x.value != null && x.value !== '');
    const blocks = [
      {
        id: 'scope', title: this.t('PAYROLL.COHORT.DETAIL.BLOCK_SCOPE'),
        rows: keep([
          { key: this.t('PAYROLL.COHORT.PAYS'), value: this.paysOptions()[0]?.label },
          { key: this.t('PAYROLL.COHORT.DETAIL.SCOPE'),
            value: this.t(er ? 'PAYROLL.COHORT.SCOPE_EMPLOYEE' : 'PAYROLL.COHORT.SCOPE_GROUP') },
          ...(er ? [
            { key: this.t('PAYROLL.COHORT.EMPLOYEE_LABEL'), value: this.employeeName(er.employee.profileUserId) },
            { key: this.t('PAYROLL.COHORT.TABLE.CONTRACT'), value: er.employee.contractType ? this.contractLabel(er.employee.contractType) : null },
          ] : [
            { key: this.t('PAYROLL.COHORT.GRADE_LABEL'),
              value: s.grade ? this.codesOf(s.grade).join(', ') : this.t('PAYROLL.COHORT.ALL') },
            { key: this.t('PAYROLL.COHORT.DISCIPLINE_LABEL'),
              value: s.discipline ? this.disciplineLabels(s.discipline) : this.t('PAYROLL.COHORT.ALL') },
            { key: this.t('PAYROLL.COHORT.CONTRACT_TYPE_LABEL'),
              value: s.contractType ? this.codesOf(s.contractType).join(', ') : this.t('PAYROLL.COHORT.ALL') },
          ]),
        ]),
      },
      {
        id: 'change', title: this.t('PAYROLL.COHORT.DETAIL.BLOCK_CHANGE'),
        rows: keep([
          { key: this.t('PAYROLL.COHORT.CHANGE_TYPE_LABEL'),
            value: this.t(src.changeType === 'AMOUNT' ? 'PAYROLL.COHORT.CHANGE_AMOUNT' : 'PAYROLL.COHORT.CHANGE_PERCENT') },
          { key: this.t('PAYROLL.COHORT.DETAIL.CHANGE'),
            value: this.changeLabel({ changeType: src.changeType, modifierValue: src.modifierValue, salaryBase: src.salaryBase, localCurrency: src.localCurrency }) },
        ]),
      },
      {
        id: 'calc', title: this.t('PAYROLL.COHORT.DETAIL.BLOCK_CALC'),
        rows: keep([
          { key: this.t('PAYROLL.COHORT.DETAIL.PARAM_SET'),
            value: src.parameterSetId != null
              ? this.t('PAYROLL.COHORT.DETAIL.PARAM_SET_VALUE', { id: src.parameterSetId, version: src.parameterSetVersion ?? '—', year: src.fiscalYear ?? '—' })
              : null },
          { key: this.t('PAYROLL.COHORT.DETAIL.WORKING_DAYS'), value: src.workingDays != null ? String(src.workingDays) : null },
          { key: this.t('PAYROLL.COHORT.DETAIL.FX_SOURCE'), value: src.fxSource },
          ...(er ? [{ key: this.t('PAYROLL.COHORT.DETAIL.GROSS_SOURCE'),
            value: this.t(er.employee.grossSource === 'CONFIG' ? 'PAYROLL.COHORT.DETAIL.GROSS_SOURCE_CONFIG' : 'PAYROLL.COHORT.DETAIL.GROSS_SOURCE_COMPUTED') }] : []),
        ]),
      },
    ];
    // Remarques du serveur placées à côté de ce qu'elles expliquent (plus de bandeau) :
    // avantages supposés et devises → bloc « Calcul » ; exclus / erreurs / couverture → « Effectifs ».
    const calc = blocks.find(b => b.id === 'calc')!;
    const assumed = er ? (er.employee.benefitsAssumed ? 1 : 0) : (r?.benefitsAssumed ?? 0);
    if (assumed > 0) {
      calc.rows.push({ key: this.t('PAYROLL.COHORT.DETAIL.BENEFITS'), ok: false,
        value: this.t(er ? 'PAYROLL.COHORT.DETAIL.BENEFITS_ASSUMED_ONE' : 'PAYROLL.COHORT.DETAIL.BENEFITS_ASSUMED', { n: assumed }) });
    }
    for (const m of messages.filter(x => x.code.startsWith('FX_'))) {
      calc.rows.push({ key: this.t('PAYROLL.COHORT.DETAIL.FX_NOTE'), ok: false, value: this.messageText(m, src) });
    }
    if (r && !er) {
      const n = (v: number | null | undefined) => String(v ?? 0);
      const warn = (v: number | null | undefined) => (v ?? 0) > 0 ? false : undefined;
      const pct = (v: number | null | undefined) => v != null ? this.fmt(v * 100, 0) : '—';
      blocks.push({
        id: 'counts', title: this.t('PAYROLL.COHORT.DETAIL.BLOCK_COUNTS'),
        rows: keep([
          { key: this.t('PAYROLL.COHORT.DETAIL.MATCHED'), value: n(r.matched) },
          { key: this.t('PAYROLL.COHORT.DETAIL.INCLUDED'), value: n(r.headcount), ok: r.headcount === (r.matched ?? 0) },
          { key: this.t('PAYROLL.COHORT.DETAIL.EXCLUDED'), value: n(r.excludedNoSalary), ok: warn(r.excludedNoSalary) },
          { key: this.t('PAYROLL.COHORT.DETAIL.FAILED'), value: n(r.failed), ok: warn(r.failed) },
          { key: this.t('PAYROLL.COHORT.DETAIL.NON_CONVERGED'), value: n(r.nonConverged), ok: warn(r.nonConverged) },
          { key: this.t('PAYROLL.COHORT.DETAIL.COVERAGE'),
            value: r.coverage != null ? this.t('PAYROLL.COHORT.DETAIL.COVERAGE_VALUE', { pct: pct(r.coverage), min: pct(r.minCoverage) }) : null,
            ok: !low },
        ]),
      });
    }
    // Toute autre remarque non-bloquante (code inconnu du front) : bloc « Points d'attention ».
    const notes = messages.filter(m => m.level !== 'ERROR' && !PLACED_CODES.has(m.code) && !m.code.startsWith('FX_'));
    if (notes.length) {
      blocks.push({
        id: 'notes', title: this.t('PAYROLL.COHORT.DETAIL.BLOCK_NOTES'),
        // Clé = numéro : le gabarit suit les lignes par `row.key`, elle doit être unique.
        rows: notes.map((m, i) => ({ key: String(i + 1), value: this.messageText(m, src), ok: false })),
      });
    }
    return blocks;
  }

  /** Messages du serveur. */
  // BENEFITS_NONE_SELECTED n'est plus envoyé par le serveur (2026-11-27) ; filtré aussi ici pour
  // les simulations déjà gardées dans l'historique du navigateur.
  readonly resultMessages = computed((): CohortMessage[] =>
    (this.employeeResult()?.messages ?? this.result()?.messages ?? [])
      .filter(m => m.code !== 'BENEFITS_NONE_SELECTED'));

  /** Seules les erreurs restent en bandeau (rouge) : il n'y a alors pas de chiffre fiable. */
  readonly errorMessages = computed(() => this.resultMessages().filter(m => m.level === 'ERROR'));

  // ── Tableaux de la fiche (daf-data-table, comme le simulateur) ────────────
  readonly strataColumns = computed((): TableColumn[] => [
    { key: 'label',     label: this.t('PAYROLL.COHORT.STRATA.TITLE') },
    { key: 'current',   label: this.t('PAYROLL.COHORT.CURRENT'), align: 'right' },
    { key: 'projected', label: this.t('PAYROLL.COHORT.NEW'), align: 'right' },
    { key: 'delta',     label: this.t('PAYROLL.COHORT.DELTA'), align: 'right' },
    { key: 'deltaPct',  label: this.t('PAYROLL.COHORT.DETAIL.AVG_COL_PCT'), align: 'right' },
  ]);

  readonly strataRows = computed((): TableRow[] => {
    const cur = this.employeeResult()?.localCurrency ?? null;
    return this.strataLines().map(l => ({
      id: l.key, label: l.label,
      current: this.money(l.current, cur), projected: this.money(l.projected, cur),
      delta: this.signed(l.projected - l.current, cur),
      deltaPct: l.current ? this.pct((l.projected - l.current) / l.current * 100) : '—',
    }));
  });

  // ── Vue générale (groupe) : moyennes par employé inclus, avant → après ────
  readonly averageColumns = computed((): TableColumn[] => [
    { key: 'label',     label: this.t('PAYROLL.COHORT.DETAIL.AVG_COL_ITEM') },
    { key: 'current',   label: this.t('PAYROLL.COHORT.CURRENT'), align: 'right' },
    { key: 'projected', label: this.t('PAYROLL.COHORT.NEW'), align: 'right' },
    { key: 'delta',     label: this.t('PAYROLL.COHORT.DELTA'), align: 'right' },
    { key: 'deltaPct',  label: this.t('PAYROLL.COHORT.DETAIL.AVG_COL_PCT'), align: 'right' },
  ]);

  /** Les 3 moyennes (net, brut, coût employeur), avant / après — source du graphique et du tableau. */
  private readonly averagePairs = computed((): Pair[] => {
    const r = this.result();
    return r ? this.pairsOfResult(r) : [];
  });

  /** Les grandeurs d'un résultat de groupe (moyennes par employé), avant / après. */
  private pairsOfResult(r: CohortAggregateResponse): Pair[] {
    const n = r.headcount || 0;
    // Décomposition (IRPP, cotisations, charges patronales) : moyennes calculées sur le détail
    // par employé, donc seulement quand il est visible.
    const emps = (r.employees ?? []).filter(e => !e.nonConverged);
    const split = emps.length ? ([
      ['irpp',         'SEG_IRPP',     (x: WhatIfFigures) => x.irppAmount],
      ['empCharges',   'SEG_EMPLOYEE', (x: WhatIfFigures) => x.employeeCharges],
      ['emplrCharges', 'SEG_EMPLOYER', (x: WhatIfFigures) => x.employerCharges],
    ] as const).map(([id, key, f]) => ({
      id, label: this.t('PAYROLL.COHORT.DETAIL.' + key),
      a: this.avgOf(emps, f, 'current'), b: this.avgOf(emps, f, 'projected'),
    })) : [];
    return [
      { id: 'net',   label: this.t('PAYROLL.COHORT.DETAIL.AVG_NET'),   a: r.avgNetBefore,   b: r.avgNetAfter },
      { id: 'gross', label: this.t('PAYROLL.COHORT.DETAIL.AVG_GROSS'), a: r.avgGrossBefore, b: r.avgGrossAfter },
      ...split,
      { id: 'cost',  label: this.t('PAYROLL.COHORT.DETAIL.AVG_COST'),
        a: n && r.currentMonthlyCost != null ? r.currentMonthlyCost / n : null,
        b: n && r.projectedMonthlyCost != null ? r.projectedMonthlyCost / n : null },
    ];
  }

  /** Les mêmes grandeurs pour un employé seul. */
  private pairsOfEmployee(er: EmployeeWhatIfResponse): Pair[] {
    const c = er.employee.current, p = er.employee.projected;
    return TIMELINE_SERIES.map(s => ({ id: s.id, label: this.t(s.labelKey), a: s.pick(c), b: s.pick(p) }));
  }

  readonly averageRows = computed((): TableRow[] => {
    const cur = this.result()?.localCurrency;
    return this.averagePairs().map(({ id, label, a, b }) => ({
      id, label,
      current: this.money(a, cur), projected: this.money(b, cur),
      delta: a != null && b != null ? this.signed(b - a, cur) : '—',
      deltaPct: a != null && b != null && a !== 0 ? this.pct((b - a) / a * 100) : '—',
    }));
  });

  // ── Graphique « Coût employeur par simulation » ──
  /** Période des simulations affichées (Filtres) ; null = tout l'historique. */
  readonly chartRange = signal<[Date, Date] | null>(null);

  private readonly currentEntry = computed((): CohortHistoryEntry | null => {
    const id = this.currentId();
    return id != null ? this.history.entries().find(e => e.id === id) ?? null : null;
  });

  /** Mois du taux de conversion des montants affichés : cohorte enregistrée → son mois de
   *  création (ses montants serveur ont été calculés à ce mois) ; simulation en direct ou en
   *  cours de modification → null = mois en cours (comme le serveur). */
  private readonly fxMonth = computed((): string | null => {
    const e = this.currentEntry();
    return e && !this.editing() ? monthOfDate(e.createdAt) : null;
  });

  /** Simulations du même périmètre que la fiche ouverte (dans la période), de la plus ancienne à la plus récente. */
  readonly timelineEntries = computed((): CohortHistoryEntry[] => {
    const range = this.chartRange();
    return this.scopeEntries()
      .filter(e => {
        if (!range) return true;
        const d = new Date(e.createdAt);
        const end = new Date(range[1]); end.setHours(23, 59, 59, 999);
        return d >= range[0] && d <= end;
      });
  });

  /**
   * TOUTES les simulations du même périmètre que la fiche ouverte (même groupe ou même
   * employé), de la plus ancienne à la plus récente — sans le filtre de période du graphique.
   * Source des cartes KPI (somme des ajouts) et, filtrée, de l'histogramme.
   */
  readonly scopeEntries = computed((): CohortHistoryEntry[] => {
    const cur = this.currentEntry();
    if (!cur) return [];
    const emp = cur.scopeMode === 'EMPLOYEE';
    return this.history.entries()
      .filter(e => e.paysId === cur.paysId && e.scopeMode === cur.scopeMode && (emp
        ? e.employeeId === cur.employeeId && !!e.employeeResult
        : e.grade === cur.grade && e.discipline === cur.discipline && e.contractType === cur.contractType && !!e.result))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  });

  private pairsOfEntry(e: CohortHistoryEntry): Pair[] {
    return e.employeeResult ? this.pairsOfEmployee(e.employeeResult) : e.result ? this.pairsOfResult(e.result) : [];
  }

  private currencyOf(e: CohortHistoryEntry): string | null {
    return e.employeeResult?.localCurrency ?? e.result?.localCurrency ?? null;
  }

  /**
   * Histogramme de la lib (daf-bar-chart) : une colonne par simulation du même périmètre, de
   * la plus ancienne (Sim. A, la référence) à la plus récente. Hauteur = coût employeur APRÈS
   * modification, empilé de bas en haut : salaire net, cotisations salariales, IRPP, charges
   * patronales. Sans détail par employé (groupe), le haut se réduit à « charges & IRPP ».
   * Axe : « Sim. A · 27/11 » ; au-dessus : le coût (l'écart avec Sim. A est dans l'info-bulle).
   */
  readonly simChart = computed((): { bars: BarChartBar[]; options: BarChartOptions } => {
    const entries = this.timelineEntries();
    const t = (k: string, p?: Record<string, unknown>) => this.t('PAYROLL.COHORT.DETAIL.' + k, p);
    const loc = this.isEn() ? 'en-US' : 'fr-FR';
    const years = new Set(entries.map(e => e.createdAt.slice(0, 4)));
    const day = new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit', ...(years.size > 1 ? { year: '2-digit' } : {}) });
    const time = new Intl.DateTimeFormat(loc, { hour: '2-digit', minute: '2-digit' });
    const long = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const dates = entries.map(e => day.format(new Date(e.createdAt)));

    const raw = entries.map((e, i) => {
      // Montants convertis une fois ici (hauteurs, axe, chiffres) ; `cur` = devise affichée,
      // donc `money(…, cur)` plus bas ne reconvertit pas.
      // Chaque simulation au taux mensuel de SON mois de création.
      const m = monthOfDate(e.createdAt);
      const src = this.currencyOf(e), cur = this.fx.target(src, m);
      const after = new Map(this.pairsOfEntry(e).map(p => [p.id, this.fx.convertOrNull(p.b, src, m)]));
      const v = (id: string) => after.get(id) ?? null;
      const detail = COST_PARTS.every(p => v(p.id) != null);
      const parts: { kind: string; label: string; value: number; variant: BarChartSegmentVariant }[] = detail
        ? COST_PARTS.map(p => ({ kind: p.kind, label: t(p.key), value: v(p.id)!, variant: p.variant }))
        : [{ kind: 'net', label: t('SEG_NET'), value: v('net') ?? 0, variant: COST_PARTS[0].variant }];
      const sum = parts.reduce((s, p) => s + p.value, 0);
      const cost = v('cost') ?? sum;
      // Ce qui manque pour atteindre le coût : charges & IRPP (sans détail) ou autres éléments.
      if (cost - sum > 0.5) parts.push({ kind: detail ? 'other' : 'charges',
        label: t(detail ? 'CHART_OTHER' : 'CHART_CHARGES'), value: cost - sum, variant: 'neutral' });
      const date = dates.filter(d => d === dates[i]).length > 1
        ? `${dates[i]} ${time.format(new Date(e.createdAt))}` : dates[i];
      const name = this.simNames().get(e.id) ?? `${t('SIM_SHORT')} ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`;
      return { e, cur, parts, cost, gross: v('gross'), date, name };
    });

    // Ordre des parts : de la plus grande (en bas) à la plus petite (en haut), selon leur
    // moyenne sur TOUTES les simulations — un seul ordre pour le graphique, pour que chaque
    // couleur garde la même place d'une colonne à l'autre.
    const avg = new Map<string, number>();
    for (const c of raw) for (const p of c.parts) avg.set(p.kind, (avg.get(p.kind) ?? 0) + p.value / raw.length);
    const byAvg = (a: { kind: string }, b: { kind: string }) => (avg.get(b.kind) ?? 0) - (avg.get(a.kind) ?? 0);
    for (const c of raw) c.parts.sort(byAvg);

    const ref = raw[0];
    // Colonne mise en évidence : celle affichée dans la carte « Détails » (aucune sur « Toutes »).
    const curId = this.detailEntry()?.id ?? null;
    const bars = raw.map((c, i): BarChartBar => {
      const d = ref ? c.cost - ref.cost : 0;
      const change = this.changeLabel({ changeType: c.e.changeType, modifierValue: c.e.changeValue,
        salaryBase: c.e.salaryBase, localCurrency: this.currencyOf(c.e) }, monthOfDate(c.e.createdAt));
      return {
        id: c.e.id,
        label: `${c.name} · ${c.date}`,
        value: c.cost,
        // Chiffre dans chaque segment (BarChartSegment.dataLabel, lib ≥ 5.26) ; la lib ne l'écrit
        // que si le segment est assez haut, sinon il reste dans l'info-bulle.
        segments: c.parts.map(p => ({ value: Math.max(0, p.value), variant: p.variant, dataLabel: this.fmt(p.value, 0) })),
        // Au sommet : le coût seul (l'écart avec Sim. A reste dans l'info-bulle).
        dataLabel: this.fmt(c.cost, 0),
        // La simulation affichée dans la carte « Détails » (libellé de l'axe en couleur).
        highlight: raw.length > 1 && c.e.id === curId,
        tooltipLines: [
          `${c.name} · ${long.format(new Date(c.e.createdAt))}`,
          change,
          ...c.parts.slice().reverse().map(p => `${p.label} : ${this.money(p.value, c.cur)}`),
          ...(c.gross != null ? [`${t('CHART_GROSS')} : ${this.money(c.gross, c.cur)}`] : []),
          `${t('CHART_COST')} : ${this.money(c.cost, c.cur)}`,
          i === 0 ? t('SIM_REFERENCE') : `${t('SIM_DELTA_REF', { ref: ref.name })} : ${this.signed(d, c.cur)}`,
        ],
      };
    });

    // Légende : les parts présentes, dans l'ordre des colonnes (de bas en haut).
    const kinds = new Set(raw.flatMap(c => c.parts.map(p => p.kind)));
    const legend = [
      ...COST_PARTS.map(p => ({ kind: p.kind, label: t(p.key), variant: p.variant })),
      { kind: 'charges', label: t('CHART_CHARGES'), variant: 'neutral' as const },
      { kind: 'other', label: t('CHART_OTHER'), variant: 'neutral' as const },
    ].filter(l => kinds.has(l.kind)).sort(byAvg).map(({ label, variant }) => ({ label, variant }));

    const top = Math.max(0, ...bars.map(b => b.value));
    return {
      bars,
      options: {
        // + 15 % : place pour le coût écrit au-dessus de la plus haute colonne.
        max: top > 0 ? top * 1.15 : undefined,
        // 340 px (au lieu de 260) : les segments cotisations / IRPP gagnent assez de hauteur
        // pour que la lib (≥ 5.26 : seuil de 12 px réels) y écrive leur chiffre.
        height: `${SIM_CHART_PX}px`,
        style: 'relief',
        showValues: true,
        clickable: true,
        yAxis: { ticks: 5, format: (x: number) => this.fmt(x, 0) },
        legend,
        ariaLabel: this.timelineTitle(),
      },
    };
  });

  /** Clic sur une colonne : affiche son détail dans la carte « Détails » (onglet), sans changer de fiche. */
  openSim(bar: BarChartBar): void {
    const id = Number(bar.id);
    if (Number.isFinite(id)) this.detailSel.set(id);
  }

  // ── Carte « Détails » : onglets Toutes | Sim. A | Sim. B… ──
  /** Onglet choisi : 'all', l'id d'une simulation, ou null = la fiche ouverte. Remis à null à chaque fiche. */
  readonly detailSel = signal<'all' | number | null>(null);

  /** « Sim. A », « Sim. B »… dans l'ordre de TOUTES les simulations du périmètre (graphique et onglets). */
  private readonly simNames = computed(() => new Map(this.scopeEntries().map((e, i) =>
    [e.id, `${this.t('PAYROLL.COHORT.DETAIL.SIM_SHORT')} ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`])));

  /** Onglets de la carte (seulement s'il y a plusieurs simulations du même périmètre). */
  readonly detailTabs = computed((): TabItem[] => {
    const all = this.scopeEntries();
    if (all.length < 2) return [];
    const names = this.simNames();
    return [
      { id: 'all', label: this.t('PAYROLL.COHORT.DETAIL.DETAIL_TAB_ALL') },
      ...all.map(e => ({ id: String(e.id), label: names.get(e.id)! })),
    ];
  });

  /** Onglet actif : la sélection si elle existe encore, sinon la fiche ouverte. */
  readonly detailActive = computed((): string => {
    const sel = this.detailSel();
    if (sel === 'all' && this.detailTabs().length) return 'all';
    if (typeof sel === 'number' && this.scopeEntries().some(e => e.id === sel)) return String(sel);
    return String(this.currentId() ?? '');
  });

  /** Simulation affichée dans la carte (null pour « Toutes »). */
  readonly detailEntry = computed((): CohortHistoryEntry | null => {
    const a = this.detailActive();
    return a === 'all' ? null : this.scopeEntries().find(e => String(e.id) === a) ?? null;
  });

  onDetailTab(id: string): void {
    this.detailSel.set(id === 'all' ? 'all' : Number(id));
  }

  /**
   * Blocs affichés : « Toutes » = un bloc par simulation (modification, coût employeur, écart
   * avec Sim. A) ; un onglet de simulation = ses blocs complets, comme sa fiche.
   */
  readonly shownDetailBlocks = computed((): DetailBlock[] => {
    const a = this.detailActive();
    if (a !== 'all') {
      const e = this.detailEntry();
      return !e || e.id === this.currentId() ? this.detailBlocks() : this.blocksFor(e.result, e.employeeResult, e);
    }
    const t = (k: string, p?: Record<string, unknown>) => this.t('PAYROLL.COHORT.DETAIL.' + k, p);
    const names = this.simNames();
    const loc = this.isEn() ? 'en-US' : 'fr-FR';
    const day = new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
    const all = this.scopeEntries();
    const costOf = (e: CohortHistoryEntry) => this.pairsOfEntry(e).find(p => p.id === 'cost')?.b ?? null;
    const refCost = all.length ? costOf(all[0]) : null;
    const refName = all.length ? names.get(all[0].id)! : '';
    return all.map((e, i) => {
      // Chaque simulation au taux mensuel de son mois de création.
      const cur = this.currencyOf(e), cost = costOf(e), m = monthOfDate(e.createdAt);
      return {
        id: 'sim-' + e.id,
        title: `${names.get(e.id)} · ${day.format(new Date(e.createdAt))}`,
        rows: [
          { key: t('CHANGE'), value: this.changeLabel({ changeType: e.changeType, modifierValue: e.changeValue,
              salaryBase: e.salaryBase, localCurrency: cur }, m) },
          { key: t('CHART_COST'), value: this.money(cost, cur, m) },
          { key: t('SIM_DELTA_REF', { ref: refName }),
            value: i === 0 ? t('SIM_REFERENCE') : cost != null && refCost != null ? this.signed(cost - refCost, cur, m) : '—' },
        ],
      };
    });
  });

  /** Titre de l'en-tête. */
  readonly timelineTitle = computed(() => this.t('PAYROLL.COHORT.DETAIL.TIMELINE_TITLE'));

  // ── Filtres du graphique (daf-filter, comme la fiche affaire) : période des simulations ──
  readonly chartHelpOpen = signal(false);

  readonly chartFilterFields = computed((): FilterField[] => [{
    name: 'range', label: this.t('PAYROLL.COHORT.DETAIL.RANGE_LABEL'), type: 'daterange',
  }]);

  readonly chartFilterValue = computed((): FilterResult => ({ range: this.chartRange() }));

  readonly chartFiltersActive = computed(() =>
    countActiveFilters(this.chartFilterFields(), this.chartFilterValue()) > 0);

  onChartFilterApply(r: FilterResult): void {
    const v = r['range'];
    const dates = Array.isArray(v) ? (v as unknown[]).filter((d): d is Date => d instanceof Date) : [];
    this.chartRange.set(dates.length ? [dates[0], dates[dates.length - 1]] : null);
  }

  resetChartFilters(): void { this.chartRange.set(null); }

  /** Moyenne d'une grandeur sur les employés inclus (null si aucun détail individuel). */
  private avgOf(rows: EmployeeWhatIfRow[], f: (x: WhatIfFigures) => number, side: 'current' | 'projected'): number | null {
    return rows.length ? rows.reduce((s, e) => s + f(e[side]), 0) / rows.length : null;
  }

  readonly fxColumns = computed((): TableColumn[] => [
    { key: 'currency',  label: this.t('PAYROLL.COHORT.DETAIL.COL_CURRENCY') },
    { key: 'current',   label: this.t('PAYROLL.COHORT.DETAIL.COL_CURRENT'), align: 'right' },
    { key: 'projected', label: this.t('PAYROLL.COHORT.DETAIL.COL_PROJECTED'), align: 'right' },
  ]);

  readonly fxRows = computed((): TableRow[] => {
    const er = this.employeeResult(), r = this.result();
    const na = this.t('PAYROLL.COHORT.FX_UNAVAILABLE');
    const row = (code: string, a: number | null | undefined, b: number | null | undefined) => ({
      id: code, currency: code,
      // Onglet « Devises » : EUR / CHF calculés par le serveur, jamais reconvertis.
      current: a != null ? this.rawMoney(a, code) : na,
      projected: a != null ? this.rawMoney(b, code) : '—',
    });
    if (er) return [
      row('EUR', er.currentLoadedCostEur, er.projectedLoadedCostEur),
      row('CHF', er.currentLoadedCostChf, er.projectedLoadedCostChf),
    ];
    if (r) return [
      row('EUR', r.currentMonthlyCostEur, r.projectedMonthlyCostEur),
      row('CHF', r.currentMonthlyCostChf, r.projectedMonthlyCostChf),
    ];
    return [];
  });

  readonly plainTableConfig = computed((): TableConfig => ({
    showHeader: false,
    hoverable: false,
    emptyMessage: this.t('PAYROLL.COHORT.TABLE.EMPTY'),
  }));

  /** PAYROLL_VIEW_INDIVIDUAL (or admin): per-employee table and "one employee" mode. */
  readonly canSeeIndividuals = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('PAYROLL_VIEW_INDIVIDUAL');
  });

  readonly loading  = signal(false);
  readonly error    = signal<string | null>(null);
  readonly result   = signal<CohortAggregateResponse | null>(null);
  readonly employeeResult = signal<EmployeeWhatIfResponse | null>(null);

  // ── Coverage (pre-merge 2b): figures dimmed until acknowledged when coverage is low ──
  /** Client-side only: ticking it changes nothing in the totals, it only un-dims them. */
  readonly coverageAck = signal(false);
  readonly lowCoverage = computed(() => {
    const r = this.result();
    if (!r) return false;
    if ((r.messages ?? []).some(m => m.code === 'LOW_COVERAGE')) return true;
    return r.coverage != null && r.minCoverage != null && r.coverage < r.minCoverage;
  });
  readonly figuresDimmed = computed(() => this.lowCoverage() && !this.coverageAck());

  // Couverture faible → pop-up de confirmation (remplace l'ancienne case « J'ai compris »).
  // « Afficher quand même » est mémorisé dans l'historique : la pop-up ne revient pas.
  private readonly modal = inject(ModalService);

  openCoverageModal(): void {
    const r = this.result();
    if (!r || !this.figuresDimmed() || !this.resultKpis().length) return;
    const pct = (v: number | null | undefined) => v != null ? this.fmt(v * 100, 0) : '—';
    const body = [
      this.t('PAYROLL.COHORT.LOW_COVERAGE_MODAL_BREAKDOWN', {
        excluded: r.excludedNoSalary ?? 0, failed: r.failed ?? 0, nonConverged: r.nonConverged ?? 0,
        pct: pct(r.coverage), min: pct(r.minCoverage) }),
      this.t('PAYROLL.COHORT.LOW_COVERAGE_HINT'),
    ].join(' ');
    this.modal.open({
      title: this.t('PAYROLL.COHORT.LOW_COVERAGE_TITLE', { included: r.headcount, matched: r.matched }),
      icon: 'warning',
      size: 'sm',
      closeOnBackdrop: false,
      body,
      buttons: [
        { label: this.t('PAYROLL.COHORT.LOW_COVERAGE_BACK'), variant: 'secondary',
          action: m => { m.close(); this.backToForm(); } },
        { label: this.t('PAYROLL.COHORT.LOW_COVERAGE_SHOW'), variant: 'primary', icon: 'visibility',
          action: m => { m.close(); this.acknowledgeCoverage(); } },
      ],
    });
    // Fermée par ✕ : les chiffres restent grisés, la ligne « Voir l'avertissement » la rouvre.
  }

  acknowledgeCoverage(): void {
    this.coverageAck.set(true);
    const id = this.currentId();
    if (id != null) this.history.acknowledgeCoverage(id);
  }

  // ── Scope ─────────────────────────────────────────────────────────────────
  private readonly paysList = signal<PaysDto[]>([]);
  /**
   * Pays choisi dans le champ « Pays » (comme /payroll/simulator/new) — prioritaire sur les
   * drapeaux de la barre. null = pas de choix explicite : on retombe sur la règle ci-dessous.
   * Remis à null quand les drapeaux changent, pour que la barre garde la main.
   */
  private readonly chosenPays = signal<number | null>(null);
  private lastHeaderPays: string | undefined | null = null;
  private readonly resetChosenOnFlags = effect(() => {
    const h = this.headerPays();
    untracked(() => {
      if (this.lastHeaderPays !== null && h !== this.lastHeaderPays) this.chosenPays.set(null);
      this.lastHeaderPays = h;
    });
  });
  /**
   * Le pays de la page par défaut — UN seul, tiré des drapeaux de la barre (même règle que /rh/admin et
   * /payroll/simulator : un drapeau → ce pays ; aucun → le pays de l'utilisateur ; plusieurs →
   * le sien s'il est coché, sinon le premier coché). Le champ « Pays » l'affiche, grisé : pour
   * un autre pays, on change les drapeaux. null = pas encore connu.
   * Avant (2026-11-25) : une liste « Pays » propre à la page, vide au départ.
   */
  private readonly headerPays = injectHeaderPays();
  readonly paysId = computed<number | null>(() => this.chosenPays() ?? flagEntity(
    this.headerPays(),
    this.userStore.currentUser()?.paysId ?? this.paysList()[0]?.id ?? null));
  /** Tous les pays de paie (même liste que le simulateur) ; le pays retenu y est ajouté
   *  s'il n'y figure plus, pour que le champ n'apparaisse jamais vide. */
  readonly paysOptions = computed<SelectOption[]>(() => {
    const list = this.paysList();
    const id = this.paysId();
    const opts = list.map(p => ({ value: String(p.id), label: `${p.frenchLabel} (${p.isoCode})` }));
    return id != null && !list.some(p => p.id === id) ? [...opts, { value: String(id), label: `#${id}` }] : opts;
  });

  /** Choix dans le champ « Pays » : le suivi ci-dessous efface la saisie liée à l'ancien
   *  pays (filtres, employé, résultats) et recharge les référentiels du nouveau. */
  setPays(values: string[]): void {
    const id = values[0] ? Number(values[0]) : null;
    if (id != null && id !== this.paysId()) this.chosenPays.set(id);
  }
  /**
   * Autre pays (drapeaux de la barre) → les filtres, l'employé et les résultats affichés
   * étaient ceux de l'ancien : on les efface et on recharge les référentiels du nouveau.
   * Remplace l'ancien `setPays()` de la liste « Pays » propre à la page.
   */
  private shownPays: number | null | undefined = undefined;
  private readonly followPays = effect(() => {
    const id = this.paysId();
    untracked(() => {
      if (id === this.shownPays) return;
      // N'efface la saisie que sur un VRAI changement de pays : au premier passage (pays encore
      // inconnu), elle vient peut-être d'être reposée depuis l'historique (`:id`, `?from=`).
      const switched = this.shownPays != null;
      this.shownPays = id;
      if (switched) {
        this.grade.set(''); this.discipline.set(''); this.contractType.set(''); this.employeeId.set(null);
        this.result.set(null); this.employeeResult.set(null); this.error.set(null);
      }
      this.loadReferences(id);
    });
  });

  readonly scopeMode = signal<ScopeMode>('GROUP');
  readonly scopeOptions = computed((): RadioOption[] => [
    { value: 'GROUP',    label: this.t('PAYROLL.COHORT.SCOPE_GROUP'),    hint: this.t('PAYROLL.COHORT.SCOPE_GROUP_HINT') },
    { value: 'EMPLOYEE', label: this.t('PAYROLL.COHORT.SCOPE_EMPLOYEE'), hint: this.t('PAYROLL.COHORT.SCOPE_EMPLOYEE_HINT') },
  ]);

  /**
   * Grade, discipline et type de contrat sont à choix multiple (2026-12-23) : chaque signal
   * garde les codes choisis, triés et séparés par des virgules (« '' » = Tous). C'est ce
   * format qui part à l'API (le back-end découpe sur la virgule) et qui est rangé dans
   * l'historique : deux sélections identiques donnent donc la même clé de périmètre.
   */
  codesOf(v: string | null | undefined): string[] {
    return (v ?? '').split(',').map(c => c.trim()).filter(Boolean);
  }
  joinCodes(codes: string[]): string {
    return [...new Set(codes.map(c => c.trim()).filter(Boolean))].sort().join(',');
  }
  private disciplineLabels(v: string): string {
    return this.codesOf(v)
      .map(c => this.disciplineOptions().find(o => o.value === c)?.label ?? c).join(', ');
  }

  readonly grade         = signal('');
  readonly discipline    = signal('');
  readonly contractType  = signal('');
  readonly employeeId    = signal<number | null>(null);

  private readonly grades        = signal<RefDataItemDto[]>([]);
  private readonly disciplines   = signal<RefDataItemDto[]>([]);
  private readonly contractTypes = signal<HrContractType[]>([]);
  private readonly employees     = signal<EmployeeListItem[]>([]);
  readonly refsLoading = signal(false);

  private refLabel(i: RefDataItemDto): string {
    return (this.isEn() && i.labelEn) || i.labelFr || i.code;
  }

  // Pas de ligne « Tous » : rien de coché = tous (le placeholder l'affiche).
  readonly gradeOptions = computed<SelectOption[]>(() => [
    ...this.grades().map(g => ({ value: g.code, label: `${this.refLabel(g)} (${g.code})` })),
  ]);
  readonly disciplineOptions = computed<SelectOption[]>(() => [
    ...this.disciplines().map(d => ({ value: d.code, label: this.refLabel(d) })),
  ]);
  readonly contractTypeOptions = computed<SelectOption[]>(() => [
    ...this.contractTypes().map(c => ({
      value: c.code,
      label: (this.isEn() ? c.labelEn : c.labelFr) || this.contractLabel(c.code),
    })),
  ]);
  readonly employeeOptions = computed<SelectOption[]>(() =>
    this.employees().map(e => ({ value: String(e.userId), label: e.fullName })));
  private readonly employeeNames = computed(() =>
    new Map(this.employees().map(e => [e.userId, e.fullName])));

  // ── Change ────────────────────────────────────────────────────────────────
  readonly changeType = signal<ChangeType>('PERCENT');
  readonly changeValue = signal(0);
  readonly salaryBase = signal<SalaryBase>('NET');

  /** Bascule Pourcentage / Montant en daf-tabs « pill » (comme la saisie d'avancement WIP
   *  de la facturation) au lieu d'un daf-select. */
  readonly changeTypeTabs = computed<TabItem[]>(() => [
    { id: 'PERCENT', label: this.t('PAYROLL.COHORT.CHANGE_PERCENT') },
    { id: 'AMOUNT',  label: this.t('PAYROLL.COHORT.CHANGE_AMOUNT') },
  ]);

  setChangeType(id: string): void {
    if (id === 'PERCENT' || id === 'AMOUNT') this.changeType.set(id);
  }
  readonly baseOptions = computed((): RadioOption[] => [
    { value: 'NET',   label: this.t('PAYROLL.COHORT.BASE_NET'),   hint: this.t('PAYROLL.COHORT.BASE_NET_HINT') },
    { value: 'GROSS', label: this.t('PAYROLL.COHORT.BASE_GROSS_OPTION'), hint: this.t('PAYROLL.COHORT.BASE_GROSS_HINT') },
  ]);

  /** Payroll currency, known once a result came back (pays_ref.devise is an accounting label,
   *  e.g. "EUR" for Tunisia whose payroll is in TND — not shown before the server says). */
  private readonly currency = computed(() =>
    this.result()?.localCurrency ?? this.employeeResult()?.localCurrency ?? this.t('PAYROLL.COHORT.PAYROLL_CURRENCY'));

  /** "+5 % du salaire net actuel" — states exactly what is applied to what. */
  readonly changeHint = computed(() => {
    const v = this.changeValue() ?? 0;
    const sign = v > 0 ? '+' : v < 0 ? '−' : '';
    const abs = Math.abs(v);
    const base = this.t(this.salaryBase() === 'NET' ? 'PAYROLL.COHORT.BASE_NET_OF' : 'PAYROLL.COHORT.BASE_GROSS_OF');
    const amount = this.changeType() === 'PERCENT'
      ? `${sign}${this.fmt(abs, 2)} %`
      : `${sign}${this.fmt(abs, 2)} ${this.currency()}`.trim();
    return this.t(this.changeType() === 'PERCENT' ? 'PAYROLL.COHORT.HINT_PERCENT' : 'PAYROLL.COHORT.HINT_AMOUNT',
      { amount, base });
  });

  /** DEC3 bounds, checked before sending (the server checks them too). */
  readonly valueError = computed(() => {
    const v = this.changeValue();
    if (v == null || Number.isNaN(v)) return this.t('PAYROLL.COHORT.ERR_VALUE');
    if (this.changeType() === 'PERCENT' && (v < -50 || v > 200)) return this.t('PAYROLL.COHORT.ERR_PCT_BOUNDS');
    return null;
  });

  readonly canSubmit = computed(() =>
    !!this.paysId() && !this.loading() && !this.valueError()
    && (this.scopeMode() === 'GROUP' || this.employeeId() != null));

  ngOnInit(): void {
    this.api.listPayrollPays().subscribe(list => this.paysList.set(list));
    // `new` | `:id` | `:id/edit` (voir `cohortMatcher`) — même composant, il suit l'URL.
    // L'historique enregistré vient du serveur : la fiche `:id` attend qu'il soit chargé.
    this.route.paramMap.subscribe(p =>
      this.history.ensureLoaded().subscribe(() => this.onRouteChange(p.get('id'), !!p.get('edit'))));
  }

  // ── Historique (ce navigateur) ────────────────────────────────────────────
  private readonly history = inject(CohortHistoryService);
  /** Simulation affichée (`:id`) ou modifiée (`:id/edit`) ; null sur `new`. */
  readonly currentId = signal<number | null>(null);

  /** Référence de la simulation affichée (absente sur une simulation antérieure au journal). */
  readonly currentRef = computed<string | null>(() => {
    const id = this.currentId();
    return id != null ? this.history.get(id)?.activityRef ?? null : null;
  });

  /** Panneau « Activité » de la simulation : son calcul et ses exports (jamais de montants). */
  readonly activityLogOpen = signal(false);
  readonly activityEntries = signal<HistoryEntry[]>([]);
  readonly activityLoading = signal(false);
  readonly activityError   = signal(false);
  readonly activityBadges = { SIMULATION: 'primary', EXPORT: 'teal' } as const;
  readonly activityOrder  = ['SIMULATION', 'EXPORT'];
  readonly noExport = (): Observable<Blob> => EMPTY;
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('PAYROLL.COHORT.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('PAYROLL.COHORT.ACTIVITY'),
      showToggle: false,
    };
  });

  openActivity(): void {
    this.activityLogOpen.set(true);
    const ref = this.currentRef();
    if (!ref) { this.activityEntries.set([]); return; }
    this.activityLoading.set(true);
    this.activityError.set(false);
    this.api.getCohortActivity(ref).subscribe({
      next:  list => { this.activityEntries.set(list); this.activityLoading.set(false); },
      error: () => { this.activityLoading.set(false); this.activityError.set(true); },
    });
  }

  /** Référence unique d'un calcul (le n° de l'historique local ne l'est que dans ce navigateur). */
  private newActivityRef(): string {
    const c = globalThis.crypto as Crypto | undefined;
    return c?.randomUUID ? c.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  private pendingRef: string | null = null;
  readonly editing   = signal(false);
  readonly loadError = signal<string | null>(null);

  private onRouteChange(idParam: string | null, edit: boolean): void {
    this.loadError.set(null);
    this.error.set(null);
    this.detailSel.set(null);
    if (!idParam || idParam === 'new') {
      this.currentId.set(null); this.editing.set(false);
      this.result.set(null); this.employeeResult.set(null);
      const from = Number(this.route.snapshot.queryParamMap.get('from'));
      const src = from ? this.history.get(from) : null;
      if (src) this.applyEntry(src, false);
      // Ouvert depuis l'onglet « Par employé » de la liste : mode pré-sélectionné.
      else if (this.route.snapshot.queryParamMap.get('scope') === 'EMPLOYEE') this.setScope('EMPLOYEE');
      return;
    }
    const id = Number(idParam);
    // Une simulation = toutes ses versions (même périmètre) : la fiche et le formulaire
    // « Modifier » partent de la plus récente.
    const entry = this.history.versions(id).at(-1) ?? null;
    this.currentId.set(entry?.id ?? id);
    this.editing.set(edit);
    if (!entry) {
      this.result.set(null); this.employeeResult.set(null);
      this.loadError.set(this.t('PAYROLL.COHORT.LIST.NOT_FOUND', { id }));
      return;
    }
    this.applyEntry(entry, !edit);
  }

  /** Repose la saisie d'une simulation de l'historique, et son résultat si demandé. */
  private applyEntry(e: CohortHistoryEntry, withResult: boolean): void {
    // La simulation rouverte garde SON pays. Posé avant la saisie, et marqué comme déjà
    // affiché : le suivi de pays n'effacera pas les filtres qu'on repose juste après.
    if (e.paysId != null && e.paysId !== this.paysId()) {
      this.chosenPays.set(e.paysId);
      this.shownPays = e.paysId;
      this.loadReferences(e.paysId);
    }
    this.scopeMode.set(e.scopeMode === 'EMPLOYEE' && this.canSeeIndividuals() ? 'EMPLOYEE' : 'GROUP');
    this.grade.set(e.grade); this.discipline.set(e.discipline); this.contractType.set(e.contractType);
    this.employeeId.set(e.employeeId);
    this.changeType.set(e.changeType); this.changeValue.set(e.changeValue); this.salaryBase.set(e.salaryBase);
    this.coverageAck.set(!!e.coverageAck);
    this.activeTab.set('overview');
    this.result.set(withResult ? e.result : null);
    this.employeeResult.set(withResult ? e.employeeResult : null);
    if (!withResult) this.currentStep.set(this.steps().length - 1);
    // Fiche à couverture faible pas encore acceptée : la pop-up s'ouvre une fois la vue posée.
    else if (this.figuresDimmed()) setTimeout(() => this.openCoverageModal());
  }

  /**
   * Un calcul réussi : brouillon (hors historique), puis sa fiche `/payroll/cohort/:id`, qui
   * propose « Enregistrer » / « Ne pas enregistrer ».
   */
  private saveAndOpen(result: CohortAggregateResponse | null, employeeResult: EmployeeWhatIfResponse | null): void {
    const entry = this.history.addDraft({
      paysId: this.paysId()!,
      scopeMode: this.scopeMode(), scopeLabel: this.scopeLabel(),
      grade: this.grade(), discipline: this.discipline(), contractType: this.contractType(),
      employeeId: this.employeeId(),
      changeType: this.changeType(), changeValue: this.changeValue(), salaryBase: this.salaryBase(),
      result, employeeResult,
      activityRef: this.pendingRef ?? undefined,
    });
    this.pendingRef = null;
    // Même périmètre qu'une simulation existante → nouvelle version de celle-ci : on revient
    // sur SA fiche (/payroll/cohort/<n° de la simulation>), pas de nouvelle carte.
    const root = this.history.rootId(entry.id);
    const p = this.route.snapshot.paramMap;
    if (p.get('id') === String(root) && !p.get('edit')) this.onRouteChange(String(root), false);
    else this.router.navigate([String(root)], { relativeTo: this.route.parent });
  }

  // ── Enregistrer / Ne pas enregistrer ──────────────────────────────────────
  /** La fiche affichée est un calcul pas encore enregistré. */
  readonly isDraft = computed(() => !!this.currentEntry()?.draft && !this.editing());
  readonly draftBusy = signal(false);

  /** « Enregistrer » : la simulation entre dans l'historique (serveur), sa fiche reste ouverte. */
  saveDraft(): void {
    const id = this.currentId();
    if (id == null || this.draftBusy()) return;
    this.draftBusy.set(true);
    this.history.saveDraft(id).subscribe({
      next: saved => {
        this.draftBusy.set(false);
        this.notify.success(this.t('PAYROLL.SIMULATION_SAVE.SAVED'));
        const root = this.history.rootId(saved.id);
        const p = this.route.snapshot.paramMap;
        if (p.get('id') === String(root) && !p.get('edit')) this.onRouteChange(String(root), false);
        else this.router.navigate([String(root)], { relativeTo: this.route.parent, replaceUrl: true });
      },
      error: () => {
        this.draftBusy.set(false);
        this.notify.error(this.t('PAYROLL.SIMULATION_SAVE.SAVE_ERROR'));
      },
    });
  }

  /** « Ne pas enregistrer » : le calcul est oublié, retour à l'historique. */
  discardDraft(): void {
    const id = this.currentId();
    if (id == null || this.draftBusy()) return;
    this.history.discardDraft(id);
    this.notify.success(this.t('PAYROLL.SIMULATION_SAVE.DISCARDED'));
    this.backToHome();
  }

  setScope(mode: string): void {
    this.scopeMode.set(mode === 'EMPLOYEE' && this.canSeeIndividuals() ? 'EMPLOYEE' : 'GROUP');
    this.result.set(null); this.employeeResult.set(null); this.error.set(null);
  }

  private refsSeq = 0;
  /** Grades / disciplines (HR reference tables), contract types of the country (CIVP included),
   *  and — for individual-view holders — the employees for the picker and the table names. */
  private loadReferences(paysId: number | null): void {
    const seq = ++this.refsSeq;
    this.grades.set([]); this.disciplines.set([]); this.contractTypes.set([]); this.employees.set([]);
    if (paysId == null) return;
    this.refsLoading.set(true);
    let pending = 3;
    const done = () => { if (--pending === 0 && seq === this.refsSeq) this.refsLoading.set(false); };
    this.hrRef.listGrades(paysId).pipe(catchError(() => of([] as RefDataItemDto[])))
      .subscribe(l => { if (seq === this.refsSeq) this.grades.set(active(l)); done(); });
    this.hrRef.listDisciplines(paysId).pipe(catchError(() => of([] as RefDataItemDto[])))
      .subscribe(l => { if (seq === this.refsSeq) this.disciplines.set(active(l)); done(); });
    this.hrProfile.getContractTypes(paysId)
      .subscribe(l => { if (seq === this.refsSeq) this.contractTypes.set(l); done(); });
    if (this.canSeeIndividuals()) {
      this.hrProfile.listEmployees({ paysId, page: 0, size: 1000, sort: 'fullName,asc' })
        .pipe(catchError(() => of(null)))
        .subscribe(p => { if (seq === this.refsSeq) this.employees.set(p?.content ?? []); });
    }
  }

  submit(): void {
    const paysId = this.paysId();
    if (!paysId || !this.canSubmit()) return;
    this.loading.set(true);
    this.error.set(null);
    this.result.set(null);
    this.employeeResult.set(null);
    const fail = (err: { error?: { detail?: string; message?: string; error?: string } }) => {
      this.error.set(err?.error?.detail ?? err?.error?.message ?? err?.error?.error ?? this.t('PAYROLL.COHORT.ERROR'));
      this.loading.set(false);
    };

    this.pendingRef = this.newActivityRef();
    if (this.scopeMode() === 'EMPLOYEE') {
      this.api.runEmployeeWhatIf({
        paysId, profileUserId: this.employeeId()!,
        modifierType: this.changeType(), modifierValue: this.changeValue(), salaryBase: this.salaryBase(),
      }, this.pendingRef).subscribe({ next: r => { this.loading.set(false); this.saveAndOpen(null, r); }, error: fail });
      return;
    }

    this.api.runCohortAggregate({
      paysId,
      grade:        this.grade()        || null,
      discipline:   this.discipline()   || null,
      contractType: this.contractType() || null,
      modifierType: this.changeType(),
      modifierValue: this.changeValue(),
      salaryBase:   this.salaryBase(),
      includeEmployees: this.canSeeIndividuals(),
    }, this.pendingRef).subscribe({ next: r => { this.loading.set(false); this.saveAndOpen(r, null); }, error: fail });
  }

  // ── Display helpers (DEC14: the API is unrounded, the screen rounds) ─────
  fmt(v: number | null | undefined, dec = 2): string {
    if (v == null) return '—';
    const locale = this.isEn() ? 'en-US' : 'fr-FR';
    return new Intl.NumberFormat(locale, { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
  }

  /** Montant dans la devise choisie dans le shell (taux mensuel finance de `fxMonth()` : mois de
   *  création d'une cohorte enregistrée, sinon mois en cours ; « ≈ » si provisoire) ; dans sa
   *  propre devise quand rien n'est choisi ou qu'un taux manque. */
  money(v: number | null | undefined, cur?: string | null, month: string | null = this.fxMonth()): string {
    return v == null ? '—'
      : this.fx.approxPrefix(cur, month) + this.rawMoney(this.fx.convert(v, cur, month), this.fx.target(cur, month));
  }

  /** Montant tel quel, sans conversion. */
  private rawMoney(v: number | null | undefined, cur?: string | null): string {
    return v == null ? '—' : `${this.fmt(v)} ${cur ?? ''}`.trim();
  }

  signed(v: number | null | undefined, cur?: string | null, month: string | null = this.fxMonth()): string {
    if (v == null) return '—';
    // « ≈ » reste devant le signe : « ≈ +120,00 EUR ».
    const shown = this.money(v, cur, month);
    const ap = shown.startsWith('≈ ') ? '≈ ' : '';
    return `${ap}${v > 0 ? '+' : ''}${shown.slice(ap.length)}`;
  }

  pct(v: number | null | undefined): string {
    if (v == null) return '—';
    return `${v > 0 ? '+' : ''}${this.fmt(v, 2)} %`;
  }

  deltaMetric(v: number | null, cur: string | null): MetricDelta | undefined {
    if (v == null) return undefined;
    const direction: 'up' | 'down' | 'neutral' = v > 0 ? 'up' : v < 0 ? 'down' : 'neutral';
    return { value: this.signed(v, cur), direction };
  }

  changeLabel(r: { changeType?: string; modifierType?: string; modifierValue: number; salaryBase?: string; localCurrency: string | null },
              month: string | null = this.fxMonth()): string {
    const type = r.changeType ?? (r.modifierType === 'ABSOLU' ? 'AMOUNT' : 'PERCENT');
    const v = r.modifierValue ?? 0;
    const amount = type === 'PERCENT' ? `${v > 0 ? '+' : ''}${this.fmt(v, 2)} %` : this.signed(v, r.localCurrency, month);
    const base = this.t(r.salaryBase === 'GROSS' ? 'PAYROLL.COHORT.BASE_GROSS_OF' : 'PAYROLL.COHORT.BASE_NET_OF');
    return `${amount} ${base}`;
  }

  /** Translated text of a server message (code → i18n key, server text as fallback). */
  messageText(m: CohortMessage, r: CohortAggregateResponse | EmployeeWhatIfResponse): string {
    const key = `PAYROLL.COHORT.MSG.${m.code}`;
    const params = 'headcount' in r ? {
      excluded: r.excludedNoSalary, failed: r.failed, nonConverged: r.nonConverged,
      assumed: r.benefitsAssumed, headcount: r.headcount, k: r.minGroupSize,
      noneSelected: r.benefitsNoneSelected, matched: r.matched,
      pct: r.coverage != null ? this.fmt(r.coverage * 100, 0) : '',
      min: r.minCoverage != null ? this.fmt(r.minCoverage * 100, 0) : '',
    } : {};
    if (!('headcount' in r)) {
      const one = this.t(`${key}_ONE`);
      if (one !== `${key}_ONE`) return one;
    }
    const txt = this.t(key, params);
    return txt === key ? m.text : txt;
  }

  // ── Group: per-employee table (individual view only) ─────────────────────
  readonly employeeColumns = computed((): TableColumn[] => [
    { key: 'name',      label: this.t('PAYROLL.COHORT.TABLE.EMPLOYEE'), sortable: true },
    { key: 'contract',  label: this.t('PAYROLL.COHORT.TABLE.CONTRACT'), sortable: true },
    { key: 'net',       label: this.t('PAYROLL.COHORT.TABLE.NET'), sortable: true, sortAccessor: r => r['_net'] as number },
    { key: 'gross',     label: this.t('PAYROLL.COHORT.TABLE.GROSS'), sortable: true, sortAccessor: r => r['_gross'] as number },
    { key: 'cost',      label: this.t('PAYROLL.COHORT.TABLE.COST'), sortable: true, sortAccessor: r => r['_cost'] as number },
    { key: 'delta',     label: this.t('PAYROLL.COHORT.TABLE.DELTA'), sortable: true, sortAccessor: r => r['_delta'] as number },
    { key: 'deltaPct',  label: this.t('PAYROLL.COHORT.TABLE.DELTA_PCT'), sortable: true, sortAccessor: r => (r['_deltaPct'] as number) ?? 0 },
    { key: 'flags',     label: this.t('PAYROLL.COHORT.TABLE.FLAGS') },
  ]);

  readonly employeeRows = computed((): TableRow[] => {
    const r = this.result();
    if (!r?.employees) return [];
    const names = this.employeeNames();
    const cur = r.localCurrency;
    const m = this.fxMonth();
    const cv = (v: number) => this.fx.convert(v, cur, m);
    const ap = this.fx.approxPrefix(cur, m);
    const arrow = (a: number, b: number) => `${ap}${this.fmt(cv(a))} → ${this.fmt(cv(b))}`;
    return r.employees.map((e: EmployeeWhatIfRow) => ({
      id: e.profileUserId,
      name: names.get(e.profileUserId) ?? `#${e.profileUserId}`,
      contract: e.contractType ? this.contractLabel(e.contractType) : '—',
      net: arrow(e.current.netInHand, e.projected.netInHand),
      gross: arrow(e.current.gross, e.projected.gross),
      cost: arrow(e.current.loadedCost, e.projected.loadedCost),
      delta: this.signed(cv(e.deltaLoadedCost)),
      deltaPct: this.pct(e.deltaLoadedCostPct),
      flags: [
        e.nonConverged ? this.t('PAYROLL.COHORT.FLAG_NON_CONVERGED') : null,
        e.benefitsAssumed ? this.t('PAYROLL.COHORT.FLAG_BENEFITS_ASSUMED') : null,
        e.grossSource === 'CONFIG' ? this.t('PAYROLL.COHORT.FLAG_GROSS_CONFIG') : null,
      ].filter(Boolean).join(' · ') || '—',
      _net: e.projected.netInHand, _gross: e.projected.gross, _cost: e.projected.loadedCost,
      _delta: e.deltaLoadedCost, _deltaPct: e.deltaLoadedCostPct,
    }));
  });

  /** Recherche du tableau « Employés » (nom, contrat, montants, indicateurs). */
  readonly employeeSearch = signal('');
  readonly filteredEmployeeRows = computed(() =>
    searchTableRows(this.employeeRows(), this.employeeColumns(), this.employeeSearch()));

  /**
   * Export Excel des lignes affichées, dans l'ordre du tableau (recherche et tri appliqués).
   * Le serveur ne garde pas les simulations cohorte : on lui envoie les lignes, il met en forme.
   */
  readonly exportingXlsx = signal(false);
  readonly exportError = signal<string | null>(null);
  exportEmployeesXlsx(table: DataTableComponent): void {
    const r = this.result();
    if (!r?.employees || this.exportingXlsx()) return;
    this.exportError.set(null);
    const byId = new Map(r.employees.map(e => [e.profileUserId, e]));
    const names = this.employeeNames();
    const rows = table.sortedRows()
      .map(row => byId.get(row['id'] as number))
      .filter((e): e is EmployeeWhatIfRow => !!e)
      .map(e => ({
        name: names.get(e.profileUserId) ?? `#${e.profileUserId}`,
        contract: e.contractType ? this.contractLabel(e.contractType) : null,
        netBefore: e.current.netInHand, netAfter: e.projected.netInHand,
        grossBefore: e.current.gross, grossAfter: e.projected.gross,
        costBefore: e.current.loadedCost, costAfter: e.projected.loadedCost,
        delta: e.deltaLoadedCost, deltaPct: e.deltaLoadedCostPct ?? null,
        flags: [
          e.nonConverged ? this.t('PAYROLL.COHORT.FLAG_NON_CONVERGED') : null,
          e.benefitsAssumed ? this.t('PAYROLL.COHORT.FLAG_BENEFITS_ASSUMED') : null,
          e.grossSource === 'CONFIG' ? this.t('PAYROLL.COHORT.FLAG_GROSS_CONFIG') : null,
        ].filter(Boolean).join(' · ') || null,
      }));
    this.exportingXlsx.set(true);
    const lang = this.isEn() ? 'en' : 'fr';
    this.api.exportCohortEmployeesXlsx({
      scope: this.scopeLabel(),
      change: this.changeLabel({ changeType: r.changeType, modifierValue: r.modifierValue, salaryBase: r.salaryBase, localCurrency: r.localCurrency }),
      currency: r.localCurrency,
      rows,
    }, lang, this.currentRef()).subscribe({
      next: blob => {
        this.exportingXlsx.set(false);
        const day = new Date().toISOString().slice(0, 10);
        saveBlob(blob, `${lang === 'en' ? 'Cohort_simulation' : 'Simulation_cohorte'}_${day}.xlsx`);
      },
      error: () => {
        this.exportingXlsx.set(false);
        this.exportError.set(this.t('PAYROLL.COHORT.TABLE.EXPORT_FAILED'));
      },
    });
  }

  readonly employeeTableConfig = computed((): TableConfig => ({
    showHeader: false,
    hoverable: false,
    emptyMessage: this.t('PAYROLL.COHORT.TABLE.EMPTY'),
    ...tableTools(this.translate),
  }));

  // ── One employee: current vs new, five strata + charges ──────────────────
  readonly strataLines = computed((): StratumLine[] => {
    const r = this.employeeResult();
    if (!r) return [];
    const c = r.employee.current, p = r.employee.projected;
    const line = (key: string, f: (x: WhatIfFigures) => number): StratumLine =>
      ({ key, label: this.t(`PAYROLL.COHORT.STRATA.${key}`), current: f(c), projected: f(p) });
    return [
      line('S1_NET', x => x.netInHand),
      line('S2_NET_TAXABLE', x => x.netTaxable),
      line('S3_GROSS', x => x.gross),
      line('S4_GROSS_BENEFITS', x => x.grossWithBenefits),
      line('IRPP', x => x.irppAmount),
      line('EMPLOYEE_CHARGES', x => x.employeeCharges),
      line('EMPLOYER_CHARGES', x => x.employerCharges),
      line('S5_LOADED_COST', x => x.loadedCost),
    ];
  });

  employeeName(id: number): string {
    return this.employeeNames().get(id) ?? `#${id}`;
  }
}

function active(l: RefDataItemDto[] | null | undefined): RefDataItemDto[] {
  return (l ?? []).filter(i => i.isActive !== false).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

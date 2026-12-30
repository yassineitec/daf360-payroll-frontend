import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import type { HistoryEntry, HistoryExportRow } from '../shared/history/history-table.component';

export interface UsersRefDto {
  id: number;
  fullName: string;
  email: string | null;
}

export interface ParameterSetDto {
  id: number;
  paysId: number;
  version: number;
  fiscalYear: number;
  status: string;
  irppBrackets: string;
  convergenceTolerance: number;
  maxConvergenceIterations: number;
  calibrationThresholdPct: number;
  /** Professional-expense deduction applied to the annual IRPP base, e.g. 0.10 = 10%. 0 = none. */
  abattementRatePct: number;
  /** Annual cap on the abattement amount; null = uncapped. */
  abattementAnnualCap: number | null;
  /** Annual IRPP-base deduction when the employee is married. 0 = none. */
  familyDeductionMarriedAmount: number;
  /** Annual IRPP-base deduction per dependent child, up to familyDeductionMaxChildren. */
  familyDeductionPerChildAmount: number;
  /** Maximum children counted toward the per-child deduction. 0 = none counted. */
  familyDeductionMaxChildren: number;
  approvedByHr: number | null;
  approvedByFinance: number | null;
  approvedAt: string | null;
  activatedAt: string | null;
  changeRationale: string | null;
  createdAt: string;
  socialChargeRates: SocialChargeRateDto[];
  benefits: BenefitCatalogueDto[];
  rubriques: PayrollRubriqueDto[];
}

export type PayrollFormulaGroup = 'ASSEMBLY' | 'TR';
export interface PayrollFormulaView { code: string; expression: string; defaultExpression: string; custom: boolean; allowedNames: string[]; group: PayrollFormulaGroup; }
export interface PayrollFormulaVariable { code: string; labelFr: string; labelEn: string; definitionFr: string; configLink: string; group: PayrollFormulaGroup; }
export interface PayrollFormulasResponse { parameterSetId: number; status: string; formulas: PayrollFormulaView[]; variables: PayrollFormulaVariable[]; }
export interface PayrollFormulaInput { code: string; expression: string | null; }
export interface PayrollFormulaPreviewCase { label: string; direction: 'BRUT_TO_NET' | 'NET_TO_BRUT'; amount: number; contractType: string; married: boolean; children: number; }
export interface PayrollTrSettingsValues {
  grossUpMethod: string | null; fullMonthDays: number | null; faceValuePerDay: number | null;
  cnssExemptPerDay: number | null; cnssExcessMode: string | null; settleCnssInDecember: boolean | null;
}
export interface PayrollTrSettingsResponse {
  parameterSetId: number; saved: PayrollTrSettingsValues; effective: PayrollTrSettingsValues; defaults: PayrollTrSettingsValues;
  methods: string[]; cnssModes: string[]; hasVoucherRubrique: boolean;
}
export interface PayrollTrLineSide { rubriqueCode: string | null; variables: Record<string, number>; irppPart: number; cssPart: number; cnssExcessEmployee: number; cnssExcessEmployer: number; }
export interface PayrollFormulaPreviewSide { variables: Record<string, number>; brutMensuel: number; baseImposable: number; net: number; coutCharge: number; salaireBase: number; tr: PayrollTrLineSide[]; }
export interface PayrollFormulaPreviewResult { label: string; before: PayrollFormulaPreviewSide | null; after: PayrollFormulaPreviewSide | null; error: string | null; }

export interface PayrollRubriqueDto {
  id?: number;
  code: string;
  labelFr: string;
  labelEn: string | null;
  nature: string;            // AVANTAGE | INDEMNITE | PRIME | RETENUE
  calcMode: string;          // FIXE_MENSUEL | FIXE_JOURNALIER | POURCENTAGE_BRUT | POURCENTAGE_CHARGES | POURCENTAGE_PLAFONNE | FORMULE | NET_GARANTI
  amount: number | null;
  rate: number | null;       // decimal, e.g. 0.05 = 5%
  capAmount: number | null;  // used by POURCENTAGE_PLAFONNE: min(gross, capAmount) × rate
  employerSharePct: number;  // decimal, e.g. 0.60 = 60%
  employeeSharePct: number;
  isSubjectToSocialCharges: boolean;
  isSubjectToIrpp: boolean;
  direction: string;         // CREDIT | DEBIT
  contractTypes: string | null;  // null = all; "CDI,CDD" = specific
  isActive: boolean;
  formulaExpression?: string | null;  // arithmetic expression for FORMULE mode, e.g. "BRUT * 0.02 + CNSS_EE * 0.5"
  displayOrder?: number;              // evaluation order; lower = computed first
  createdAt?: string;
}

export interface SavePayrollRubriqueRequest {
  code: string;
  labelFr: string;
  labelEn?: string | null;
  nature: string;
  calcMode: string;
  amount?: number | null;
  rate?: number | null;
  capAmount?: number | null;
  employerSharePct?: number;
  employeeSharePct?: number;
  isSubjectToSocialCharges?: boolean;
  isSubjectToIrpp?: boolean;
  direction?: string;
  contractTypes?: string | null;
  isActive?: boolean;
  formulaExpression?: string | null;
  displayOrder?: number;
}

export interface SocialChargeRateDto {
  id?: number;
  contractType: string;
  chargeCode: string;
  chargeLabel: string;
  employeeRate: number;
  employerRate: number;
  /** GROSS | CAPPED_GROSS | FIXED | FORMULE | TAXABLE_BASE2 (computed on the post-abattement
   *  base, after IRPP, excluded from the IRPP-base reduction — e.g. Tunisia's CSS). */
  baseCalculation: string;
  capAmount: number | null;
  /** Formula override for the employee-side amount; null = use employeeRate × base. */
  formulaEe?: string | null;
  /** Formula override for the employer-side amount; null = use employerRate × base. */
  formulaEr?: string | null;
  /** Evaluation order within the parameter set; lower = evaluated first. */
  evalOrder?: number;
}

export interface BenefitCatalogueDto {
  id?: number;
  benefitCode: string;
  benefitLabelFr: string;
  benefitLabelEn: string | null;
  valuationMethod: string;
  monthlyValue: number;
  employeeShare: number;
  employerShare: number;
  isTaxable: boolean;
}

export type SimulationMode = 'NET_TO_BRUT' | 'BRUT_TO_NET';

export interface SimulationRequest {
  paysId: number;
  /** NET_TO_BRUT: required. BRUT_TO_NET: ignored. */
  inputNet?: number;
  /** BRUT_TO_NET: required. NET_TO_BRUT: ignored. */
  inputGross?: number;
  /** Defaults to NET_TO_BRUT when omitted (backward-compatible). */
  mode?: SimulationMode;
  profileUserId?: number | null;
  contractType?: string;
  joursTravailes?: number;            // working days for FIXE_JOURNALIER rubriques (default 22)
  selectedBenefitCodes?: string[];    // null = apply all; empty = none
  isMarried?: boolean;                // family IRPP-base deduction; omitted = not married
  children?: number;                  // dependent children count; omitted = 0
  /** Months of the tax year paid (1–12) for the IRPP; omitted = 12 (full year). */
  taxMonths?: number;
  /** Month simulated (1–12). With priorTaxableYtd the IRPP projects the year like Sage. */
  payMonth?: number;
  /** Taxable already paid this year before payMonth (input currency). */
  priorTaxableYtd?: number;
  /** IRPP already withheld this year before payMonth (input currency): Sage regularisation of the IRPP. */
  priorIrppYtd?: number;
  /** CSS already withheld this year before payMonth (input currency). */
  priorCssYtd?: number;
  /** Meal voucher gross-up: 'EXACT' (default, net guaranteed) or 'SAGE' (one pass). */
  voucherGrossUp?: 'SAGE' | 'EXACT';
  /** Meal voucher days earned this month (0–31); omitted = 22 (full month, 198 net). */
  voucherDays?: number;
  candidateLabel?: string;            // free-text for PDF
  poste?: string;
  grade?: string;
  discipline?: string;
  /** Currency inputNet/inputGross was actually typed in. Omitted = the country's working
   *  currency (today's behavior). When set and different, the backend converts before running
   *  the engine and the result's own inputCurrency/inputAmountOriginal reflect what was typed. */
  inputCurrency?: string;
}

/** One evaluated rubrique line returned inside {@link SimulationResultDto.rubriquesApplied}. */
export interface RubriqueAppliedItem {
  code:      string;
  nature:    string | null;
  calcMode:  string;
  direction: 'CREDIT' | 'DEBIT';
  /** For NET_GARANTI (meal voucher): the gross added to the salary. */
  amount:    number;
  /** NET_GARANTI only — gross ≈ net + irppPart + cssPart (no CNSS); the net is withheld from the cash net. */
  net?:      number;
  irppPart?: number;
  cssPart?:  number;
  /** Gain subject to social charges (PR PRES, PR TRANS…): included in `gross` on top of the gross typed in. */
  subjectToSocialCharges?: boolean;
  /** ARRONDI line only (dinars): code `ARRONDI`, amount = |net à payer − net avant arrondi|. */
  labelFr?:  string;
  labelEn?:  string;
  netBeforeRounding?: number;
  netToPay?: number;
}

/** Une ligne de la liste `/payroll/simulator` (`SimulationListItemDto` côté backend). */
export interface SimulationListItemDto {
  id: number;
  paysId: number;
  simulatedAt: string;
  profileUserId: number | null;
  /** Libellé du candidat, ou nom du collaborateur (`users_ref`). */
  subjectLabel: string | null;
  poste: string | null;
  grade: string | null;
  discipline: string | null;
  contractType: string | null;
  mode: SimulationMode | null;
  gross: number | null;
  /** Net versé réel (brut − charges salariales − IRPP), quel que soit le sens. */
  netPaid: number | null;
  loadedCost: number | null;
  costNetRatio: number | null;
  localCurrency: string | null;
  convergenceOk: boolean | null;
  simulatedByName: string | null;
}

export interface SimulationPageDto {
  content: SimulationListItemDto[];
  totalElements: number;
  totalPages: number;
  page: number;
  size: number;
  /** Bandeau KPI — calculé sur tout le périmètre filtré, pas seulement la page. */
  summary: {
    total: number;
    employees: number;
    candidates: number;
    /** Simulations du mois en cours / du mois précédent (tendance). */
    monthCount: number;
    prevMonthCount: number;
    /** Simulations en convergence partielle — résultats estimés. */
    partialCount: number;
    avgLoadedCost: number | null;
    minLoadedCost: number | null;
    maxLoadedCost: number | null;
    avgRatio: number | null;
    prevMonthAvgRatio: number | null;
  };
}

export interface SimulationListQuery {
  paysId: number;
  page: number;
  size: number;
  /** Un ou plusieurs contrats (multi-sélection) — paramètre `contractType` répété. */
  contractType?: string | string[] | null;
  mode?: string | null;
  /** `CANDIDATE` | `EMPLOYEE` */
  subject?: string | null;
  search?: string | null;
  /** Seulement les simulations en convergence partielle. */
  partialOnly?: boolean;
  /** `colonne,asc|desc` */
  sort?: string | null;
}

/**
 * The gross typed in (« salaire brut ») of a BRUT_TO_NET result: `gross` is the payslip BRUT, which also
 * holds the gains the engine added itself — fixed primes subject to social charges and the meal voucher.
 */
export function typedGross(r: SimulationResultDto): number {
  const added = parseRubriquesApplied(r.rubriquesApplied)
    .filter(l => l.direction === 'CREDIT' && (l.calcMode === 'NET_GARANTI' || l.subjectToSocialCharges))
    .reduce((s, l) => s + (l.amount ?? 0), 0);
  return Math.round((r.gross - added) * 1000) / 1000;
}

/** Parse the JSON blob stored in {@link SimulationResultDto.rubriquesApplied}. */
export function parseRubriquesApplied(json: string | null | undefined): RubriqueAppliedItem[] {
  if (!json) return [];
  try { return JSON.parse(json) as RubriqueAppliedItem[]; } catch { return []; }
}

/**
 * 5-strata mapping:
 *   S1 = inputNet            (net versé)
 *   S2 = netTaxable          (net imposable = IRPP base)
 *   S3 = gross               (brut base taxable)
 *   S4 = grossWithBenefits   (brut total = S3 + avantages exonérés)
 *   S5 = loadedCost          (coût chargé total)
 */
export interface SimulationResultDto {
  id: number;
  paysId: number;
  profileUserId: number | null;
  parameterSetId: number;
  simulationType: string;
  contractType: string;
  // 5 strates
  inputNet: number;            // S1
  /** Currency actually typed, null = the country's working currency (the common case). */
  inputCurrency: string | null;
  /** Amount as typed, in inputCurrency. Null exactly when inputCurrency is null. */
  inputAmountOriginal: number | null;
  netTaxable: number;          // S2
  taxableBase: number;         // S2 alias
  gross: number;               // S3
  grossWithBenefits: number | null;  // S4
  loadedCost: number;          // S5
  // multi-currency (S5 in EUR / USD / CHF)
  loadedCostEur: number | null;
  loadedCostUsd: number | null;
  loadedCostChf: number | null;
  fxRateEur: number | null;
  fxRateUsd: number | null;
  fxRateChf: number | null;
  localCurrency: string | null;
  costNetRatio: number | null; // S5 / S1
  // detail
  irppAmount: number;
  employeeCharges: number;
  employerCharges: number;
  benefitsApplied: string;
  rubriquesApplied: string;
  iterationsUsed: number;
  convergenceOk: boolean;
  cohortId: number | null;
  // candidate metadata
  candidateLabel: string | null;
  poste: string | null;
  grade: string | null;
  discipline: string | null;
  /** NET_TO_BRUT | BRUT_TO_NET — null for legacy rows without a mode column. */
  mode: SimulationMode | null;
  simulatedAt: string;
  /** false = brouillon du simulateur, pas encore dans l'historique (« Enregistrer » / « Ne pas
   *  enregistrer » sur la fiche). Absent sur un backend antérieur : considérée enregistrée. */
  saved?: boolean;
}

/** Une simulation cohorte enregistrée (V36) : `payload` = l'entrée d'historique du front. */
export interface SavedCohortSimulationDto {
  id: number;
  paysId: number;
  scopeKey: string;
  scopeMode: 'GROUP' | 'EMPLOYEE';
  createdAt: string;
  createdBy: number | null;
  payload: Record<string, unknown>;
}

export interface SaveCohortSimulationRequest {
  paysId: number;
  scopeKey: string;
  scopeMode: 'GROUP' | 'EMPLOYEE';
  payload: Record<string, unknown>;
}

export interface CohortSimulationRequest {
  paysId: number;
  fiscalYear: number;
  cohortName?: string;
  /** Global direction toggle — all entries use the same mode. Defaults to NET_TO_BRUT. */
  mode?: SimulationMode;
  employees: Array<{
    profileUserId?: number;
    /** NET_TO_BRUT: required. */
    inputNet?: number;
    contractType?: string;
    /** BRUT_TO_NET: required. */
    inputGross?: number;
  }>;
}

/** Une ligne du tableau « Employés » d'une simulation cohorte, pour l'export Excel. */
export interface CohortEmployeeExportRow {
  name: string;
  contract: string | null;
  netBefore: number; netAfter: number;
  grossBefore: number; grossAfter: number;
  costBefore: number; costAfter: number;
  delta: number;
  deltaPct: number | null;
  flags: string | null;
}

export interface CohortEmployeesExportRequest {
  scope: string;
  change: string;
  currency: string | null;
  rows: CohortEmployeeExportRow[];
}

/** Un tableau de la fiche cohorte exportée : cellules texte ou nombre (nombre = aligné à droite). */
export interface CohortReportSection {
  title: string;
  headers: string[];
  rows: (string | number | null)[][];
}

export interface CohortReportExportRequest {
  title: string;
  subtitle: string;
  sections: CohortReportSection[];
}

export interface CohortFilterRequest {
  paysId: number;
  grade?: string | null;
  discipline?: string | null;
  contractType?: string | null;
  /** PERCENT (alias PCT) or AMOUNT (alias ABSOLU). */
  modifierType?: string;
  modifierValue?: number;
  /** NET (default) or GROSS: the salary the change is applied to. */
  salaryBase?: 'NET' | 'GROSS';
  /** Per-employee rows — PAYROLL_VIEW_INDIVIDUAL only (403 otherwise). */
  includeEmployees?: boolean;
}

export interface CohortMessage {
  code: string;
  level: 'INFO' | 'WARNING' | 'ERROR';
  text: string;
}

export interface CohortFx {
  currency: string | null;
  eurRate: number | null;
  eurSource: string | null;
  chfRate: number | null;
  chfSource: string | null;
  syncedAt: string | null;
}

/** The five strata + charges of one payslip, as the engine returns them (unrounded). */
export interface WhatIfFigures {
  netInHand: number;
  netTaxable: number;
  gross: number;
  grossWithBenefits: number;
  loadedCost: number;
  irppAmount: number;
  employeeCharges: number;
  employerCharges: number;
  taxableBase: number;
  convergenceOk: boolean;
  iterationsUsed: number;
}

export interface EmployeeWhatIfRow {
  profileUserId: number;
  contractType: string | null;
  grade: string | null;
  discipline: string | null;
  current: WhatIfFigures;
  projected: WhatIfFigures;
  deltaNet: number;
  deltaGross: number;
  deltaLoadedCost: number;
  deltaLoadedCostPct: number | null;
  nonConverged: boolean;
  benefitsAssumed: boolean;
  /** Has a payroll configuration whose benefit list is NULL or empty (computed without benefit). */
  benefitsNoneSelected?: boolean;
  grossSource: 'CONFIG' | 'COMPUTED';
  married: boolean | null;
  children: number | null;
}

/** Amounts are null when hidden (group below k for an aggregate-only role), when no employee
 *  converged, or when no trustworthy FX rate exists. */
export interface CohortAggregateResponse {
  headcount: number;
  currentMonthlyCost: number | null;
  projectedMonthlyCost: number | null;
  deltaMonthly: number | null;
  deltaAnnual: number | null;
  currentMonthlyCostEur: number | null;
  projectedMonthlyCostEur: number | null;
  currentMonthlyCostChf: number | null;
  projectedMonthlyCostChf: number | null;
  localCurrency: string | null;
  modifierType: string;
  modifierValue: number;
  appliedFilters: CohortFilterRequest;
  visibility?: 'INDIVIDUAL' | 'AGGREGATE';
  suppressed?: boolean;
  minGroupSize?: number;
  matched?: number;
  excludedNoSalary?: number;
  failed?: number;
  nonConverged?: number;
  benefitsAssumed?: number;
  grossFromConfig?: number;
  /** Employees with a configuration selecting no benefit at all (NULL or empty list). */
  benefitsNoneSelected?: number;
  /** headcount ÷ matched, 0–1; null when nothing matched. */
  coverage?: number | null;
  /** app.cohort.min-coverage — below it the server adds LOW_COVERAGE. */
  minCoverage?: number;
  parameterSetId?: number | null;
  parameterSetVersion?: number | null;
  fiscalYear?: number | null;
  asOf?: string;
  fxSource?: string;
  fx?: CohortFx;
  changeType?: 'PERCENT' | 'AMOUNT';
  salaryBase?: 'NET' | 'GROSS';
  workingDays?: number;
  avgNetBefore?: number | null;
  avgNetAfter?: number | null;
  avgGrossBefore?: number | null;
  avgGrossAfter?: number | null;
  deltaPct?: number | null;
  messages?: CohortMessage[];
  employees?: EmployeeWhatIfRow[] | null;
}

export interface EmployeeWhatIfRequest {
  paysId: number;
  profileUserId: number;
  modifierType: 'PERCENT' | 'AMOUNT';
  modifierValue: number;
  salaryBase: 'NET' | 'GROSS';
}

export interface EmployeeWhatIfResponse {
  employee: EmployeeWhatIfRow;
  localCurrency: string | null;
  changeType: 'PERCENT' | 'AMOUNT';
  modifierValue: number;
  salaryBase: 'NET' | 'GROSS';
  parameterSetId: number | null;
  parameterSetVersion: number | null;
  fiscalYear: number | null;
  workingDays: number;
  asOf: string;
  fxSource: string;
  fx: CohortFx;
  currentLoadedCostEur: number | null;
  projectedLoadedCostEur: number | null;
  currentLoadedCostChf: number | null;
  projectedLoadedCostChf: number | null;
  benefitCodes: string[];
  messages: CohortMessage[];
}

export interface PayrollBudgetLineDto {
  id: number;
  parameterSetId: number;
  paysId: number;
  period: string;
  lineType: 'EMPLOYEE_NET' | 'EMPLOYER_LOADED';
  monthlyAmount: number;
  monthlyEur: number | null;
  monthlyChf: number | null;
  headcount: number | null;
  localCurrency: string | null;
  createdAt: string;
}

export interface PayrollForecastOutputDto {
  id: number;
  parameterSetId: number;
  paysId: number;
  period: string;
  forecastType: 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
  forecastAmount: number;
  forecastEur: number | null;
  forecastChf: number | null;
  localCurrency: string | null;
  headcount: number | null;
  createdAt: string;
}

export interface PaysDto {
  id: number;
  isoCode: string;
  frenchLabel: string;
  devise: string;
}

/** `GET /ref/fx-rates?month=` — taux mensuels de la finance (copie paie), 1 code = `rateToEur` EUR. */
export interface FxRateDto {
  currencyCode: string;
  /** Taux moyen du mois (flux). */
  rateToEur: number;
  /** Taux moyen provisoire (≈ : ni gelé ni confirmé, ou emprunté à un autre mois). */
  approximate?: boolean;
  /** Taux de fin de mois (soldes), nul si la finance n'en a pas. */
  monthEndRateToEur?: number | null;
  monthEndApproximate?: boolean;
  /** Mois des taux, « 2026-03 ». */
  month?: string;
}

/** `payroll_countries` — la configuration du moteur par pays (`GET /admin/countries`). */
export interface PayrollCountryDto {
  id: number;
  paysId: number;
  paysLabel: string | null;
  isoCode: string | null;
  currencyCode: string;
  fiscalYearStartMonth: number;
  /** JSON brut (sources de taux de change), ou null. */
  forexApiSources: string | null;
  active: boolean;
  createdAt: string;
  eurRate: number | null;
  usdRate: number | null;
  chfRate: number | null;
}

/** Corps de `POST /admin/countries` et `PUT /admin/countries/{id}` (`paysId` ignoré au PUT). */
export interface SavePayrollCountryRequest {
  paysId: number | null;
  currencyCode: string;
  fiscalYearStartMonth: number;
  forexApiSources: string | null;
  active: boolean;
  eurRate: number | null;
  usdRate: number | null;
  chfRate: number | null;
}

/** Une ligne du journal des modifications de la paie (`GET /admin/audit`). */
export interface AuditEntryDto {
  source: 'EMPLOYEE_CONFIG' | 'SALARY_ADVANCE' | 'GENERIC';
  id: number;
  at: string;
  paysId: number;
  actorId: number | null;
  actorName: string | null;
  /** Collaborateur (configuration) ou n° d'avance (avance). */
  subjectId: number | null;
  subjectName: string | null;
  /** Configuration : le motif ; avance : le statut atteint. */
  action: string;
  /** Avance : le statut quitté (null à la création). */
  fromStatus: string | null;
  detail: string | null;
  /** GENERIC uniquement : état précédent/nouveau de la ligne, en JSON brut. */
  oldValue: string | null;
  newValue: string | null;
}

export interface CalibrationCycleDto {
  id: number;
  paysId: number;
  period: string;
  parameterSetId: number;
  status: string;
  predictedTotalLoadedCost: number | null;
  actualTotalLoadedCost: number | null;
  variancePct: number | null;
  headcount: number | null;
  closedAt: string | null;
  notes: string | null;
  createdAt: string;
}

/** One RH leave type with this country's payroll rule (PayrollLeaveSettingsService.LeaveTypeRule). */
export interface LeaveTypeRuleDto {
  code: string;
  labelFr: string;
  labelEn: string;
  /** Active in the RH catalogue. */
  active: boolean;
  tracksBalance: boolean;
  /** CONGE / MALADIE when the type draws on a balance. */
  balanceField: string | null;
  deductsSalary: boolean;
  /** False = a saved rule whose type is no longer in the RH catalogue. */
  inCatalogue: boolean;
  updatedBy: number | null;
  updatedAt: string | null;
}

/** « Absences et période de paie » of one country (V42). */
export interface LeaveSettingsDto {
  paysId: number;
  /** 1 = calendar month. */
  periodStartDay: number;
  periodEndDay: number | null;
  examplePeriodFrom: string;
  examplePeriodTo: string;
  /** False = RH unreachable: only the saved rules are listed. */
  catalogueRead: boolean;
  leaveTypes: LeaveTypeRuleDto[];
  /** Jour de clôture objectif (V46) ; null = pas de date. */
  closingDay: number | null;
  /** Jours après l'objectif avant la clôture automatique ; null = jamais. */
  autoCloseDelayDays: number | null;
  /** Dernier jour de saisie du mois (1-31, ramené à la fin du mois) ; null = pas de date limite. */
  inputDeadlineDay: number | null;
  /** V48 : la période P&L d'un mois ne se clôture qu'après la clôture de paie (true par défaut). */
  plRequiresPayrollClosure: boolean;
}

/** Un mois de la page « Clôture de paie » (PeriodClosureService.MonthView). */
export type PeriodClosureState = 'CLOSED' | 'OVERDUE_NOT_CALCULATED' | 'OVERDUE' | 'DUE_SOON' | 'OPEN';
export interface PeriodClosureMonthDto {
  month: number;
  targetDate: string | null;
  targetDateSource: 'OVERRIDE' | 'RULE' | 'NONE';
  autoCloseDate: string | null;
  status: 'OPEN' | 'CLOSED';
  state: PeriodClosureState;
  closedAt: string | null;
  closedBy: number | null;
  closedByName: string | null;
  closedAuto: boolean;
  autoCloseSuspended: boolean;
  resultCount: number;
  /** Dernier jour de saisie (yyyy-MM-dd) ; null = pas de date limite. */
  inputDeadline: string | null;
  inputLock: 'OPEN' | 'DEADLINE_PASSED' | 'CLOSED';
}
export type ChecklistStatus = 'OK' | 'ISSUE' | 'UNKNOWN';
export interface PeriodChecklistItemDto {
  code: string;
  severity: 'WARNING' | 'INFO';
  status: ChecklistStatus;
  count: number | null;
  label: string;
  details: string[];
}
export interface PeriodChecklistDto { items: PeriodChecklistItemDto[]; }
export interface PeriodClosureEventDto {
  id: number;
  eventType: 'CLOSED' | 'AUTO_CLOSED' | 'REOPENED' | 'DATE_CHANGED';
  reason: string | null;
  oldDate: string | null;
  newDate: string | null;
  actorId: number | null;
  actorName: string | null;
  createdAt: string;
}

/** Weekend-overtime settings of one country (V43, OvertimeSettingsService.AdminView). */
export interface OvertimeSettingsDto {
  paysId: number;
  /** False = RH unreachable (weekend assumed Saturday / Sunday, no role list). */
  hrRead: boolean;
  /** One entry per weekend day of the country: its own % (null = default) and the effective one. */
  days: { dayOfWeek: string; ownPct: number | null; effectivePct: number | null }[];
  /** TAUX_MAJORATION_HS_WEEKEND of « Taux et barèmes » (null = not set). */
  defaultPct: number | null;
  /** PLAFOND_HS_JOUR of « Taux et barèmes », else 8. */
  countryCap: number;
  countryCapFromParams: boolean;
  roles: { roleId: number; labelFr: string; labelEn: string; capHours: number | null }[];
}

/** Daily overtime cap of one employee (V43, OvertimeSettingsService.EmployeeView). */
export interface EmployeeOvertimeCapDto {
  userId: number;
  paysId: number | null;
  roleId: number | null;
  roleLabel: string | null;
  /** The employee's own cap (null = none). */
  ownCap: number | null;
  roleCap: number | null;
  countryCap: number;
  effectiveCap: number;
  source: 'EMPLOYEE' | 'ROLE' | 'COUNTRY' | 'DEFAULT';
  hrRead: boolean;
}

@Injectable({ providedIn: 'root' })
export class PayrollApiService {
  private readonly base = environment.payrollApiUrl + '/api/payroll';

  // ── Heures supplémentaires de week-end (V43) ─────────────────────────────

  getOvertimeSettings(paysId: number): Observable<OvertimeSettingsDto> {
    return this.http.get<OvertimeSettingsDto>(`${this.base}/admin/overtime-settings/${paysId}`);
  }

  /** `pct` null = back to the default (TAUX_MAJORATION_HS_WEEKEND). */
  saveOvertimeDayRate(paysId: number, day: string, pct: number | null): Observable<OvertimeSettingsDto> {
    return this.http.put<OvertimeSettingsDto>(`${this.base}/admin/overtime-settings/${paysId}/days/${day}`,
      { majorationPct: pct });
  }

  /** `hours` null = back to the country cap. */
  saveOvertimeRoleCap(paysId: number, roleId: number, hours: number | null): Observable<OvertimeSettingsDto> {
    return this.http.put<OvertimeSettingsDto>(`${this.base}/admin/overtime-settings/${paysId}/roles/${roleId}`,
      { capHours: hours });
  }

  getEmployeeOvertimeCap(userId: number): Observable<EmployeeOvertimeCapDto> {
    return this.http.get<EmployeeOvertimeCapDto>(`${this.base}/employee-configs/${userId}/overtime-cap`);
  }

  /** `hours` null = back to the role / country cap. */
  saveEmployeeOvertimeCap(userId: number, hours: number | null): Observable<EmployeeOvertimeCapDto> {
    return this.http.put<EmployeeOvertimeCapDto>(`${this.base}/employee-configs/${userId}/overtime-cap`,
      { capHours: hours });
  }

  constructor(private http: HttpClient) {}

  // ── Reference data ───────────────────────────────────────────────────────

  listPays(): Observable<PaysDto[]> {
    return this.http.get<PaysDto[]>(`${this.base}/ref/pays`);
  }

  /** Pays configurés et actifs dans le moteur (carte « Pays de paie » de /payroll/admin). */
  listPayrollPays(): Observable<PaysDto[]> {
    return this.http.get<PaysDto[]>(`${this.base}/ref/pays/payroll`);
  }

  // ── Absences et période de paie (V42) ────────────────────────────────────

  getLeaveSettings(paysId: number): Observable<LeaveSettingsDto> {
    return this.http.get<LeaveSettingsDto>(`${this.base}/admin/leave-settings/${paysId}`);
  }

  saveLeavePeriod(paysId: number, periodStartDay: number, periodEndDay: number | null): Observable<LeaveSettingsDto> {
    return this.http.put<LeaveSettingsDto>(`${this.base}/admin/leave-settings/${paysId}/period`,
      { periodStartDay, periodEndDay });
  }

  saveLeaveRule(paysId: number, code: string, deductsSalary: boolean): Observable<LeaveSettingsDto> {
    return this.http.put<LeaveSettingsDto>(
      `${this.base}/admin/leave-settings/${paysId}/leave-types/${encodeURIComponent(code)}`, { deductsSalary });
  }

  saveLeaveClosing(paysId: number, closingDay: number | null, autoCloseDelayDays: number | null,
                   inputDeadlineDay: number | null,
                   plRequiresPayrollClosure: boolean | null = null): Observable<LeaveSettingsDto> {
    return this.http.put<LeaveSettingsDto>(`${this.base}/admin/leave-settings/${paysId}/closing`,
      { closingDay, autoCloseDelayDays, inputDeadlineDay, plRequiresPayrollClosure });
  }

  getPeriodClosureChecklist(paysId: number, year: number, month: number): Observable<PeriodChecklistDto> {
    return this.http.get<PeriodChecklistDto>(`${this.base}/period-closures/${paysId}/${year}/${month}/checklist`);
  }

  getPeriodClosures(paysId: number, year: number): Observable<PeriodClosureMonthDto[]> {
    return this.http.get<PeriodClosureMonthDto[]>(`${this.base}/period-closures`, { params: { paysId, year } });
  }

  closePeriod(paysId: number, year: number, month: number, confirmNoResults: boolean): Observable<PeriodClosureMonthDto> {
    return this.http.post<PeriodClosureMonthDto>(`${this.base}/period-closures/${paysId}/${year}/${month}/close`,
      { confirmNoResults });
  }

  reopenPeriod(paysId: number, year: number, month: number, reason: string): Observable<PeriodClosureMonthDto> {
    return this.http.post<PeriodClosureMonthDto>(`${this.base}/period-closures/${paysId}/${year}/${month}/reopen`,
      { reason });
  }

  setPeriodClosingDate(paysId: number, year: number, month: number, date: string | null): Observable<PeriodClosureMonthDto> {
    return this.http.put<PeriodClosureMonthDto>(`${this.base}/period-closures/${paysId}/${year}/${month}/closing-date`,
      { date });
  }

  getPeriodClosureEvents(paysId: number, year: number, month: number): Observable<PeriodClosureEventDto[]> {
    return this.http.get<PeriodClosureEventDto[]>(`${this.base}/period-closures/${paysId}/${year}/${month}/events`);
  }

  /** One user by id, unfiltered -- resolves a raw `*_by` reference found inside a GENERIC audit
   *  row's field diff (see payroll-audit-display.util.ts `extractActorRefIds`). */
  getUser(id: number): Observable<UsersRefDto> {
    return this.http.get<UsersRefDto>(`${this.base}/ref/users/${id}`);
  }

  // ── Administration ───────────────────────────────────────────────────────

  /** Pays configurés dans le moteur de paie, dans le périmètre de l'appelant. */
  listPayrollCountries(): Observable<PayrollCountryDto[]> {
    return this.http.get<PayrollCountryDto[]>(`${this.base}/admin/countries`);
  }

  /** Configure un nouveau pays dans le moteur (409 s'il l'est déjà). */
  createPayrollCountry(req: SavePayrollCountryRequest): Observable<PayrollCountryDto> {
    return this.http.post<PayrollCountryDto>(`${this.base}/admin/countries`, req);
  }

  /** Modifie devise, début d'exercice, sources de change et état d'un pays de paie. */
  updatePayrollCountry(id: number, req: SavePayrollCountryRequest): Observable<PayrollCountryDto> {
    return this.http.put<PayrollCountryDto>(`${this.base}/admin/countries/${id}`, req);
  }

  /** Remplace les avantages d'un jeu — jeu en brouillon uniquement (409 sinon). */
  updateBenefits(parameterSetId: number, benefits: BenefitCatalogueDto[]): Observable<ParameterSetDto> {
    return this.http.put<ParameterSetDto>(`${this.base}/parameter-sets/${parameterSetId}/benefits`, benefits);
  }

  /** Journal des modifications d'un pays, du plus récent au plus ancien. Le serveur ne
   *  renvoie que les sources que l'appelant a le droit de lire. */
  getAudit(paysId: number, limit = 200): Observable<AuditEntryDto[]> {
    const params = new HttpParams().set('paysId', paysId).set('limit', limit);
    return this.http.get<AuditEntryDto[]>(`${this.base}/admin/audit`, { params });
  }

  /** Journal ENTIER du pays (`all=true`) — Admin › Journal cherche, filtre, regroupe et
   *  compte côté navigateur, il lui faut donc toutes les entrées, pas les N dernières. */
  getFullAudit(paysId: number): Observable<AuditEntryDto[]> {
    const params = new HttpParams().set('paysId', paysId).set('all', true);
    return this.http.get<AuditEntryDto[]>(`${this.base}/admin/audit`, { params });
  }

  // ── Parameter Sets ────────────────────────────────────────────────────────

  listParameterSets(paysId: number): Observable<ParameterSetDto[]> {
    const params = new HttpParams().set('paysId', paysId);
    return this.http.get<ParameterSetDto[]>(`${this.base}/parameter-sets`, { params });
  }

  /** Un jeu par son id — p. ex. celui qui a servi à une simulation (`parameterSetId`). */
  getParameterSet(id: number): Observable<ParameterSetDto> {
    return this.http.get<ParameterSetDto>(`${this.base}/parameter-sets/${id}`);
  }

  // ── Historique de la configuration (payroll_config_history) ──────────────

  /** Onglet « Historique » d'un jeu : chaque modification, avant → après, la plus récente d'abord. */
  parameterSetHistory(id: number): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/parameter-sets/${id}/historique`);
  }

  exportParameterSetHistory(id: number, rows: HistoryExportRow[], lang: string): Observable<Blob> {
    return this.http.post(`${this.base}/parameter-sets/${id}/historique/export.xlsx`, { rows },
      { params: new HttpParams().set('lang', lang), responseType: 'blob' });
  }

  /** Historique des règles d'avance d'un pays. */
  advancePolicyHistory(paysId: number): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>(`${this.base}/salary-advances/policies/${paysId}/historique`);
  }

  exportAdvancePolicyHistory(paysId: number, rows: HistoryExportRow[], lang: string): Observable<Blob> {
    return this.http.post(`${this.base}/salary-advances/policies/${paysId}/historique/export.xlsx`, { rows },
      { params: new HttpParams().set('lang', lang), responseType: 'blob' });
  }

  getActiveParameterSet(paysId: number): Observable<ParameterSetDto> {
    const params = new HttpParams().set('paysId', paysId);
    return this.http.get<ParameterSetDto>(`${this.base}/parameter-sets/active`, { params });
  }

  /** Taux mensuels de `month` (« 2026-03 ») ; sans mois, le mois en cours. */
  getFxRates(month?: string | null): Observable<FxRateDto[]> {
    const params = month ? new HttpParams().set('month', month) : undefined;
    return this.http.get<FxRateDto[]>(`${this.base}/ref/fx-rates`, params ? { params } : {});
  }

  createParameterSet(req: Partial<ParameterSetDto>): Observable<ParameterSetDto> {
    return this.http.post<ParameterSetDto>(`${this.base}/parameter-sets`, req);
  }

  /** Modifie le barème IRPP, la convergence et les déductions (abattement, situation
   *  familiale) d'un jeu en brouillon, sans toucher ses taux/avantages/rubriques (409 sinon). */
  updateParameterSetFields(id: number, req: Partial<ParameterSetDto>): Observable<ParameterSetDto> {
    return this.http.put<ParameterSetDto>(`${this.base}/parameter-sets/${id}/fields`, req);
  }

  submitParameterSet(id: number): Observable<ParameterSetDto> {
    return this.http.post<ParameterSetDto>(`${this.base}/parameter-sets/${id}/submit`, {});
  }

  approveHr(id: number): Observable<ParameterSetDto> {
    return this.http.post<ParameterSetDto>(`${this.base}/parameter-sets/${id}/approve/hr`, {});
  }

  approveFinance(id: number): Observable<ParameterSetDto> {
    return this.http.post<ParameterSetDto>(`${this.base}/parameter-sets/${id}/approve/finance`, {});
  }

  updateSocialChargeRates(id: number, rates: SocialChargeRateDto[]): Observable<ParameterSetDto> {
    return this.http.put<ParameterSetDto>(`${this.base}/parameter-sets/${id}/social-charge-rates`, rates);
  }

  updateRubriques(id: number, rubriques: SavePayrollRubriqueRequest[]): Observable<ParameterSetDto> {
    return this.http.put<ParameterSetDto>(`${this.base}/parameter-sets/${id}/rubriques`, rubriques);
  }

  // ── Simulations ───────────────────────────────────────────────────────────

  /** `sourceSimulationId` : simulation dont celle-ci est la version modifiée (« Modifier »). */
  runIndividualSimulation(req: SimulationRequest, sourceSimulationId?: number | null,
                          draft = false): Observable<SimulationResultDto> {
    const params: Record<string, string> = {};
    if (sourceSimulationId != null) params['sourceSimulationId'] = String(sourceSimulationId);
    // Simulateur : brouillon, hors historique jusqu'à « Enregistrer ».
    if (draft) params['draft'] = 'true';
    return this.http.post<SimulationResultDto>(`${this.base}/simulations/individual`, req, { params });
  }

  /** « Activité » d'une simulation : création, versions modifiées, exports. */
  getSimulationActivity(id: number): Observable<import('../shared/history/history-table.component').HistoryEntry[]> {
    return this.http.get<import('../shared/history/history-table.component').HistoryEntry[]>(`${this.base}/simulations/${id}/activity`);
  }

  getSimulationHistory(paysId: number): Observable<SimulationResultDto[]> {
    const params = new HttpParams().set('paysId', paysId);
    return this.http.get<SimulationResultDto[]>(`${this.base}/simulations/individual/history`, { params });
  }

  /** Liste `/payroll/simulator` — simulations individuelles d'un pays, paginées côté serveur. */
  listSimulations(opts: SimulationListQuery): Observable<SimulationPageDto> {
    let params = new HttpParams()
      .set('paysId', opts.paysId)
      .set('page', opts.page)
      .set('size', opts.size);
    for (const c of Array.isArray(opts.contractType) ? opts.contractType : opts.contractType ? [opts.contractType] : []) {
      if (c) params = params.append('contractType', c);
    }
    if (opts.mode)         params = params.set('mode', opts.mode);
    if (opts.subject)      params = params.set('subject', opts.subject);
    if (opts.search?.trim()) params = params.set('search', opts.search.trim());
    if (opts.partialOnly)  params = params.set('partialOnly', true);
    if (opts.sort)         params = params.set('sort', opts.sort);
    return this.http.get<SimulationPageDto>(`${this.base}/simulations/individual`, { params });
  }

  /** Fiche `/payroll/simulator/:id`. */
  getSimulation(id: number): Observable<SimulationResultDto> {
    return this.http.get<SimulationResultDto>(`${this.base}/simulations/${id}`);
  }

  /** Calculatrice (pop-up « Nouvelle simulation ») : calcul complet, rien n'est enregistré (id null). */
  previewIndividualSimulation(req: SimulationRequest): Observable<SimulationResultDto> {
    return this.http.post<SimulationResultDto>(`${this.base}/simulations/individual/preview`, req);
  }

  /** « Enregistrer » : le brouillon du simulateur entre dans l'historique. */
  saveSimulation(id: number): Observable<SimulationResultDto> {
    return this.http.post<SimulationResultDto>(`${this.base}/simulations/${id}/save`, {});
  }

  /** « Ne pas enregistrer » : le brouillon est supprimé (refusé sur une simulation enregistrée). */
  discardSimulationDraft(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/simulations/${id}`);
  }

  downloadSimulationPdf(id: number): Observable<Blob> {
    return this.http.get(`${this.base}/simulations/${id}/export-pdf`, { responseType: 'blob' });
  }

  /** Fiche de simulation en Excel, générée par le backend (libellés selon `lang`). */
  downloadSimulationXlsx(id: number, lang: string): Observable<Blob> {
    return this.http.get(`${this.base}/simulations/${id}/export.xlsx`, { params: { lang }, responseType: 'blob' });
  }

  runCohortSimulation(req: CohortSimulationRequest): Observable<SimulationResultDto[]> {
    return this.http.post<SimulationResultDto[]>(`${this.base}/simulations/cohort`, req);
  }

  /** Tableau « Employés » d'une simulation cohorte en Excel : les simulations cohorte ne sont
   *  pas stockées côté serveur, le front envoie les lignes affichées (recherche et tri appliqués). */
  exportCohortEmployeesXlsx(req: CohortEmployeesExportRequest, lang: string, ref?: string | null): Observable<Blob> {
    return this.http.post(`${this.base}/simulations/cohort/employees/export.xlsx`, req,
      { params: ref ? { lang, ref } : { lang }, responseType: 'blob' });
  }

  /** Fiche entière d'une simulation cohorte (Excel ou PDF) : le front envoie la fiche affichée,
   *  en sections déjà traduites ; le serveur la met en forme. */
  exportCohortReport(req: CohortReportExportRequest, format: 'xlsx' | 'pdf', lang: string, ref?: string | null): Observable<Blob> {
    return this.http.post(`${this.base}/simulations/cohort/report/export.${format}`, req,
      { params: ref ? { lang, ref } : { lang }, responseType: 'blob' });
  }

  /** `ref` : référence de la simulation (journal « Activité » de sa fiche). */
  runCohortAggregate(req: CohortFilterRequest, ref?: string | null): Observable<CohortAggregateResponse> {
    return this.http.post<CohortAggregateResponse>(`${this.base}/simulations/cohort/aggregate`, req,
      { params: ref ? { ref } : {} });
  }

  runEmployeeWhatIf(req: EmployeeWhatIfRequest, ref?: string | null): Observable<EmployeeWhatIfResponse> {
    return this.http.post<EmployeeWhatIfResponse>(`${this.base}/simulations/cohort/what-if/employee`, req,
      { params: ref ? { ref } : {} });
  }

  /** « Activité » d'UNE simulation de cohorte : son calcul et ses exports. */
  getCohortActivity(ref: string): Observable<import('../shared/history/history-table.component').HistoryEntry[]> {
    return this.http.get<import('../shared/history/history-table.component').HistoryEntry[]>(
      `${this.base}/simulations/cohort/activity`, { params: { ref } });
  }

  getCohortResults(cohortId: number): Observable<SimulationResultDto[]> {
    return this.http.get<SimulationResultDto[]>(`${this.base}/simulations/cohort/${cohortId}`);
  }

  // ── Simulations cohorte enregistrées (V36) ──────────────────────────────────

  /** Tout le périmètre pays de l'utilisateur, plus récentes d'abord. */
  listSavedCohortSimulations(): Observable<SavedCohortSimulationDto[]> {
    return this.http.get<SavedCohortSimulationDto[]>(`${this.base}/simulations/cohort/saved`);
  }

  saveCohortSimulation(req: SaveCohortSimulationRequest): Observable<SavedCohortSimulationDto> {
    return this.http.post<SavedCohortSimulationDto>(`${this.base}/simulations/cohort/saved`, req);
  }

  acknowledgeSavedCohortCoverage(id: number): Observable<SavedCohortSimulationDto> {
    return this.http.post<SavedCohortSimulationDto>(`${this.base}/simulations/cohort/saved/${id}/coverage-ack`, {});
  }

  /** `all` : la simulation entière (toutes ses versions) ; sinon cette version seule. */
  deleteSavedCohortSimulation(id: number, all: boolean): Observable<void> {
    return this.http.delete<void>(`${this.base}/simulations/cohort/saved/${id}`, { params: { all } });
  }

  // ── Calibration ───────────────────────────────────────────────────────────

  getBudgetLines(paysId: number): Observable<PayrollBudgetLineDto[]> {
    const params = new HttpParams().set('paysId', paysId);
    return this.http.get<PayrollBudgetLineDto[]>(`${this.base}/calibration/budget-lines`, { params });
  }

  getForecastOutputs(paysId: number): Observable<PayrollForecastOutputDto[]> {
    const params = new HttpParams().set('paysId', paysId);
    return this.http.get<PayrollForecastOutputDto[]>(`${this.base}/calibration/forecast-outputs`, { params });
  }

  listCalibrationCycles(paysId: number): Observable<CalibrationCycleDto[]> {
    const params = new HttpParams().set('paysId', paysId);
    return this.http.get<CalibrationCycleDto[]>(`${this.base}/calibration`, { params });
  }

  openCalibrationCycle(paysId: number, period: string): Observable<CalibrationCycleDto> {
    const params = new HttpParams().set('paysId', paysId).set('period', period);
    return this.http.post<CalibrationCycleDto>(`${this.base}/calibration/open`, null, { params });
  }

  uploadActuals(cycleId: number, file: File): Observable<CalibrationCycleDto> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<CalibrationCycleDto>(`${this.base}/calibration/${cycleId}/upload-actuals`, formData);
  }

  getFormulas(parameterSetId: number): Observable<PayrollFormulasResponse> {
    return this.http.get<PayrollFormulasResponse>(`${this.base}/parameter-sets/${parameterSetId}/formulas`);
  }

  saveFormulas(parameterSetId: number, formulas: PayrollFormulaInput[]): Observable<PayrollFormulasResponse> {
    return this.http.put<PayrollFormulasResponse>(`${this.base}/parameter-sets/${parameterSetId}/formulas`, formulas);
  }

  getTrSettings(parameterSetId: number): Observable<PayrollTrSettingsResponse> {
    return this.http.get<PayrollTrSettingsResponse>(`${this.base}/parameter-sets/${parameterSetId}/tr-settings`);
  }

  saveTrSettings(parameterSetId: number, values: PayrollTrSettingsValues): Observable<PayrollTrSettingsResponse> {
    return this.http.put<PayrollTrSettingsResponse>(`${this.base}/parameter-sets/${parameterSetId}/tr-settings`, values);
  }

  previewFormulas(parameterSetId: number, formulas: PayrollFormulaInput[], cases: PayrollFormulaPreviewCase[],
                  trSettings: PayrollTrSettingsValues | null = null): Observable<PayrollFormulaPreviewResult[]> {
    return this.http.post<PayrollFormulaPreviewResult[]>(`${this.base}/parameter-sets/${parameterSetId}/formulas/preview`,
      { formulas, cases, trSettings });
  }
}

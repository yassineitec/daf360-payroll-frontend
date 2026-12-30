import { DrawerComponent, type DrawerConfig } from '@khalilrebhiitec/daf360';
import { BodyPortalDirective } from '../../shared/body-portal.directive';
import { HistoryEntry, HistoryTableComponent } from '../../shared/history/history-table.component';
import { EMPTY, Observable } from 'rxjs';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, TemplateRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { flagEntity, injectHeaderPays } from '../../core/header-pays';
import { UserStore as PayrollUserStore } from '../../core/user.store';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, filter, forkJoin, map, of, switchMap, tap } from 'rxjs';
import { HttpEventType, type HttpEvent, type HttpResponse } from '@angular/common/http';

import {
  ButtonComponent,
  CardComponent,
  DafCellDirective,
  DataTableComponent,
  FileUploadComponent,
  GaugeComponent,
  MetricCardComponent,
  ModalService,
  PageComponent,
  PageHeaderComponent,
  PaginationComponent,
  SearchToolbarComponent,
  SectionCardComponent,
  SectionTitleComponent,
  SelectComponent,
  StatusBadgeComponent,
  type AvatarCell,
  type BreadcrumbItem,
  type FilterField,
  type FilterResult,
  type SearchToolbarFilterConfig,
  type TableAction,
  type TableConfig,
  type BadgeVariant,
  type ButtonOptions,
  type MetricCardOptions,
  type MetricDelta,
  type ModalRef,
  type PageHeaderBadge,
  type SelectOption,
  type TableColumn,
  type TableRow,
  type UploadedFile,
} from '@khalilrebhiitec/daf360';
import { NotificationService } from '../../core/notification.service';
import { PayrollApiService, PaysDto } from '../../core/payroll-api.service';
import { PayslipBatchService, PayslipPageResult, type PayslipBatchResult } from '../../core/payslip-batch.service';
import { searchTableRows, tableTools } from '../../shared/table-tools';
import { saveBlob } from '../../shared/blob-download';
import { flagDataUri } from '../../shared/country-flags';
import { PaysNamesService } from '../../core/pays-names.service';
import { PayrollFxDisplayService } from '../../core/payroll-fx-display.service';
import { monthKey } from '../../core/currency.service';
import { MONTH_KEYS, PayslipHistoryEntry, PayslipHistoryStore, canDeleteBatch, isDeleted, isReplaced, batchAmounts, batchCounts, formatPayslipAmount } from './payslip-history';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';

/** Guide de la page — `target` = un `data-guide` du gabarit. */
const guideStep = (page: string, key: string, icon: string, target?: string): GuideStep => ({
  icon, titleKey: `GUIDE.${page}.${key}_TITLE`, textKey: `GUIDE.${page}.${key}_TEXT`, target,
});
const NEW_GUIDE_STEPS: GuideStep[] = [
  guideStep('PAYSLIP_NEW', 'WELCOME', 'cloud_upload',   'ps-new-header'),
  guideStep('PAYSLIP_NEW', 'PERIOD',  'calendar_month', 'ps-new-period'),
  guideStep('PAYSLIP_NEW', 'FILE',    'picture_as_pdf', 'ps-new-file'),
  guideStep('PAYSLIP_NEW', 'SUBMIT',  'send',           'ps-new-actions'),
];
const REPORT_GUIDE_STEPS: GuideStep[] = [
  guideStep('PAYSLIP_REPORT', 'WELCOME', 'summarize',    'ps-rep-header'),
  guideStep('PAYSLIP_REPORT', 'DETAILS', 'contact_page', 'ps-rep-details'),
  guideStep('PAYSLIP_REPORT', 'ACTIONS', 'bolt',         'ps-rep-actions'),
  guideStep('PAYSLIP_REPORT', 'KPIS',    'monitoring',   'ps-rep-kpis'),
  guideStep('PAYSLIP_REPORT', 'TABLE',   'table_rows',   'ps-rep-table'),
];

/** Valeurs d'un filtre multi-sélection (accepte aussi l'ancienne forme scalaire). */
const many = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).filter(x => x != null && x !== '').map(String);

const MAX_SIZE_MB = 50;

/** Ce que la page dit d'une page du PDF : son statut affiché et l'action à mener. */
type PageOutcome = 'FILED' | 'NOT_FILED' | 'UNIDENTIFIED' | 'UNKNOWN_MATRICULE' | 'TECHNICAL' | 'DUPLICATE' | 'TO_VERIFY';

/**
 * `/payroll/payslips/new` et `/payroll/payslips/:id` — une seule route, comme le simulateur.
 *
 * - `new` : import du PDF mensuel multi-fiches (une fiche par page, système de paie
 *   externe) en deux étapes — ① pays et mois, ② fichier — puis une confirmation qui
 *   rappelle que les fiches déjà déposées pour ce mois seront remplacées.
 * - `:id` : rapport d'un lot du journal ({@link PayslipHistoryStore}) — combien de fiches
 *   ont été distribuées, et pour chaque page à corriger, en clair, ce qu'il faut faire.
 *
 * Le traitement lui-même tourne entièrement sur daf360-rh-service (PayslipBatchService) :
 * découpage, rapprochement par matricule, dépôt SharePoint. Après la réponse, le lot est
 * ajouté au journal et la page bascule sur son rapport.
 *
 * Built entirely from the `@khalilrebhiitec/daf360` library.
 */
@Component({
  selector: 'app-payslip-batch',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, TranslatePipe,
    ButtonComponent, CardComponent, DafCellDirective, DataTableComponent, FileUploadComponent,
    MetricCardComponent, PageComponent, PageHeaderComponent, SectionCardComponent, SectionTitleComponent,
    GaugeComponent, PaginationComponent, SearchToolbarComponent, SelectComponent, StatusBadgeComponent,
    PageGuideComponent,
    DrawerComponent, BodyPortalDirective, HistoryTableComponent, RowActionsMenuComponent,
  ],
  templateUrl: './payslip-batch.component.html',
  styleUrl: './payslip-batch.component.scss',
})
export class PayslipBatchComponent implements OnInit {
  private readonly svc          = inject(PayslipBatchService);
  private readonly payrollApi   = inject(PayrollApiService);
  private readonly notification = inject(NotificationService);
  private readonly modalService = inject(ModalService);
  private readonly store        = inject(PayslipHistoryStore);
  private readonly router       = inject(Router);
  private readonly route        = inject(ActivatedRoute);
  protected readonly translate  = inject(TranslateService);
  private readonly paysNames    = inject(PaysNamesService);

  /** Pop-up de distribution — `ModalService` de la lib, corps = `#processingTpl` (un
   *  `daf-gauge` de 0 à 100 %). Le backend traite tout le lot en UNE requête :
   *  ① envoi du fichier, mesuré (`UploadProgress`) → 0 à {@link UPLOAD_SHARE} % ;
   *  ② traitement serveur, sans avancement renvoyé → estimé d'après le nombre de fiches,
   *     courbe qui ralentit et plafonne à {@link ESTIMATE_CAP} % ;
   *  ③ réponse + enregistrement du lot → 100 %, puis le pop-up se ferme. */
  private readonly processingTpl = viewChild<TemplateRef<unknown>>('processingTpl');
  private processingModalRef: ModalRef | null = null;
  /** Nombre de fiches du lot en cours, figé à l'envoi (le fichier est retiré ensuite). */
  readonly processingPages = signal<number | null>(null);
  /** Avancement affiché dans le cercle, 0 → 100, jamais décroissant. */
  readonly processingPct = signal(0);
  readonly processingStage = signal<'UPLOAD' | 'PROCESS' | 'DONE'>('UPLOAD');
  private static readonly UPLOAD_SHARE = 20;
  private static readonly ESTIMATE_CAP = 95;
  /** Temps estimé par fiche (découpage + lecture + dépôt SharePoint), en ms. */
  private static readonly MS_PER_PAGE = 700;
  private progressTimer: ReturnType<typeof setInterval> | null = null;

  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    // Le pop-up vit sous la racine de l'appli, hors de cette vue : on le ferme si
    // l'utilisateur quitte la page pendant le traitement.
    this.destroyRef.onDestroy(() => {
      this.stopProcessingEstimate();
      this.closeProcessingModal();
    });
  }

  /** Même pattern que les autres pages : traduction synchrone pour ce qui ne passe pas
   *  par le pipe `| translate` du template. */
  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  private numberLocale(): string {
    return this.translate.currentLang() === 'en' ? 'en-US' : 'fr-FR';
  }

  private periodLabel(year: number, month: number): string {
    return `${this.t(`PAYROLL.PAYSLIPS.MONTHS.${MONTH_KEYS[month - 1]}`)} ${year}`;
  }

  // ── Route : `new` ou id d'un lot du journal ──────────────────────────────
  readonly routeId = signal<string | null>(null);
  readonly isNew   = computed(() => this.routeId() === 'new');
  readonly entry   = computed(() => this.isNew() ? null : this.store.find(this.routeId()));
  readonly result  = computed(() => this.entry()?.result ?? null);

  // ── Devise d'affichage : sélecteur « Devise » du shell, comme les autres pages paie ──
  // Les montants lus restent ceux de la fiche (devise du pays du lot) ; seul l'affichage est
  // converti, au taux mensuel finance du MOIS DU LOT. Sans taux, le montant reste dans sa devise.
  private readonly fx = inject(PayrollFxDisplayService);

  /** Devise réelle des fiches du lot (Tunisie → TND, Égypte → EGP, sinon devise du pays). */
  private readonly sourceCurrency = computed<string | null>(() => {
    const e = this.entry();
    if (!e) return null;
    const devise = this.paysList().find(p => p.id === e.paysId)?.devise?.trim().toUpperCase();
    return this.fx.realCurrency(e.paysId, devise && /^[A-Z]{3}$/.test(devise) ? devise : null);
  });

  private readonly amountMonth = computed<string | null>(() => {
    const e = this.entry();
    return e ? monthKey(e.periodYear, e.periodMonth) : null;
  });

  /** Montant d'une fiche dans la devise d'affichage (« ≈ » si taux provisoire), avec son code. */
  private money(value: number | null | undefined): string {
    if (value == null) return '—';
    const from = this.sourceCurrency(), month = this.amountMonth();
    const to = this.fx.target(from, month);
    const text = formatPayslipAmount(this.fx.convert(value, from, month), this.numberLocale());
    return to ? `${this.fx.approxPrefix(from, month)}${text} ${to}` : text;
  }

  /** Panneau « Activité » du lot : son traitement et les exports de son rapport. */
  readonly activityRef     = computed<string | null>(() => this.entry()?.activityRef ?? null);
  readonly activityLogOpen = signal(false);
  readonly activityEntries = signal<HistoryEntry[]>([]);
  readonly activityLoading = signal(false);
  readonly activityError   = signal(false);
  readonly activityBadges = { DISTRIBUE: 'success', A_CORRIGER: 'warning', EXPORT: 'teal' } as const;
  readonly activityOrder  = ['DISTRIBUE', 'A_CORRIGER', 'EXPORT'];
  readonly noExport = (): Observable<Blob> => EMPTY;
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('PAYROLL.PAYSLIPS.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('PAYROLL.PAYSLIPS.ACTIVITY'),
      showToggle: false,
    };
  });

  openActivity(): void {
    this.activityLogOpen.set(true);
    const ref = this.activityRef();
    if (!ref) { this.activityEntries.set([]); return; }
    this.activityLoading.set(true);
    this.activityError.set(false);
    this.svc.activity(ref).subscribe({
      next:  list => { this.activityEntries.set(list); this.activityLoading.set(false); },
      error: () => { this.activityLoading.set(false); this.activityError.set(true); },
    });
  }

  private newActivityRef(): string {
    const c = globalThis.crypto as Crypto | undefined;
    return c?.randomUUID ? c.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /** Guides (« Aide & guides ») : l'import, et le rapport — réduit à la présentation quand le lot est introuvable. */
  readonly newGuideSteps = NEW_GUIDE_STEPS;
  readonly reportGuideSteps = computed(() => this.result()
    ? REPORT_GUIDE_STEPS
    : [{ ...REPORT_GUIDE_STEPS[0], target: 'ps-new-header' }]);

  ngOnInit(): void {
    this.presetFromQuery();
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.routeId.set(p.get('id'));
      this.detailSearch.set('');
      this.presetToFix();
      this.statusFilter.set([]);
      this.detailPage.set(0);
    });
    this.loading.set(true);
    forkJoin({
      pays:  this.payrollApi.listPayrollPays().pipe(catchError(() => of(null))),
      saved: this.store.load(),
    }).subscribe(({ pays }) => {
      if (pays) this.paysList.set(pays);
      // Rapport ouvert par son lien : le lot n'est connu qu'une fois les lots lus en base.
      this.presetToFix();
      this.loading.set(false);
    });
  }

  /** Ouverte depuis « Clôture de paie » : le fil d'Ariane ramène à cette page. */
  readonly fromClosure = signal(false);

  /**
   * `/payroll/payslips/new?paysId=179&year=2026&month=11&from=closure` — bouton « Importer
   * les fiches » d'un mois de la page de clôture : pays et mois pré-remplis (modifiables).
   */
  private presetFromQuery(): void {
    const q = this.route.snapshot.queryParamMap;
    this.fromClosure.set(q.get('from') === 'closure');
    const pays = Number(q.get('paysId'));
    const year = Number(q.get('year'));
    const month = Number(q.get('month'));
    if (Number.isInteger(pays) && pays > 0) this.chosenPays.set(pays);
    if (Number.isInteger(year) && year >= 2000 && year <= 2100) this.periodYear.set(year);
    if (Number.isInteger(month) && month >= 1 && month <= 12) this.periodMonth.set(month);
  }

  /** Rapport avec des pages à corriger : on les montre seules d'office (case décochable). */
  private presetToFix(): void {
    const opened = this.store.find(this.routeId());
    this.toFixOnly.set(!!opened && batchCounts(opened.result).toFix > 0);
  }

  // First-load gate for `daf-page [loading]` — the pays dropdown is unusable until this
  // resolves. Kept separate from `processing`, which must never swap the whole page for
  // the skeleton.
  readonly loading = signal(false);

  // ── En-tête ──────────────────────────────────────────────────────────────
  readonly title = computed(() => {
    if (this.isNew()) return this.t('PAYROLL.PAYSLIPS.FORM.PAGE_TITLE');
    const e = this.entry();
    return e
      ? `${this.periodLabel(e.periodYear, e.periodMonth)} · ${this.paysNames.name(e.paysId, e.paysLabel || e.paysIso)}`
      : this.t('PAYROLL.PAYSLIPS.REPORT.NOT_FOUND_TITLE');
  });

  /** Sous-titre du formulaire uniquement — le rapport n'en a pas : fichier et date sont dans
   *  sa carte « Détails », comme les autres fiches. */
  readonly subtitle = computed(() => this.isNew() ? this.t('PAYROLL.PAYSLIPS.FORM.SUBTITLE') : '');

  /** Carte « Détails » du rapport (colonne gauche) : le lot, puis son résultat. « Lot du
   *  mois » : premier envoi de ce pays + mois, ou nouvel envoi qui a remplacé des fiches. */
  readonly reportDetails = computed(() => {
    const e = this.entry();
    if (!e) return [];
    const c = batchCounts(e.result);
    const fmt = (iso: string, style: 'short' | 'long') =>
      new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: style, timeStyle: 'short' }).format(new Date(iso));
    const sameMonth = this.store.entries()
      .filter(h => h.paysId === e.paysId && h.periodYear === e.periodYear && h.periodMonth === e.periodMonth)
      .sort((a, b) => a.processedAt.localeCompare(b.processedAt));
    const rank = sameMonth.findIndex(h => h.id === e.id);
    const previous = rank > 0 ? sameMonth[rank - 1] : null;
    const pct = c.total ? Math.round(c.filed / c.total * 100) : 0;
    const R = 'PAYROLL.PAYSLIPS.REPORT.DETAIL_';
    return [
      { id: 'batch', title: this.t(`${R}BLOCK_BATCH`), rows: [
        { key: this.t(`${R}PAYS`), value: this.paysNames.name(e.paysId, e.paysLabel || e.paysIso) },
        { key: this.t(`${R}PERIOD`), value: this.periodLabel(e.periodYear, e.periodMonth) },
        { key: this.t(`${R}FILE`), value: e.fileName },
        { key: this.t(`${R}PROCESSED`), value: fmt(e.processedAt, 'short') },
        ...(isReplaced(e) && e.replacedAt
          ? [{ key: this.t(`${R}REPLACED_AT`), value: fmt(e.replacedAt, 'short') }] : []),
        ...(isDeleted(e) && e.deletedAt
          ? [{ key: this.t(`${R}DELETED_AT`), value: fmt(e.deletedAt, 'short') }] : []),
      ] },
      { id: 'result', title: this.t(`${R}BLOCK_RESULT`), rows: [
        { key: this.t(`${R}RATE`), value: `${pct} %` },
        { key: this.t(`${R}MONTH_BATCH`), value: previous
            ? this.t(`${R}MONTH_BATCH_NEXT`, { n: rank + 1, date: fmt(previous.processedAt, 'short') })
            : this.t(`${R}MONTH_BATCH_FIRST`) },
      ] },
    ];
  });

  print(): void {
    window.print();
  }

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    if (this.isNew()) return this.formBadges();
    const r = this.result();
    if (!r) return [];
    const e = this.entry();
    if (e && isDeleted(e)) {
      return [{ label: this.t('PAYROLL.PAYSLIPS.REPORT.DELETED_BADGE', { date: this.formatDate(e.deletedAt) }),
                variant: 'danger', size: 'sm', dot: true }];
    }
    if (e && isReplaced(e)) {
      return [{ label: this.t('PAYROLL.PAYSLIPS.REPORT.REPLACED_BADGE', { date: this.formatDate(e.replacedAt) }),
                variant: 'neutral', size: 'sm', dot: true }];
    }
    const toFix = batchCounts(r).toFix;
    return [toFix
      ? { label: this.t('PAYROLL.PAYSLIPS.LIST.STATUS_TO_CHECK', { count: toFix }), variant: 'warning', size: 'sm', dot: true }
      : { label: this.t('PAYROLL.PAYSLIPS.LIST.STATUS_COMPLETE'), variant: 'success', size: 'sm', dot: true }];
  });

  readonly breadcrumbs = computed((): BreadcrumbItem[] => [
    { label: this.t('PAYROLL.COMMON.BREADCRUMB_ROOT'), link: '/payroll' },
    this.fromClosure()
      ? { label: this.t('PAYROLL.PERIOD_CLOSURE.TITLE'), link: '/payroll/period-closure' }
      : { label: this.t('PAYROLL.PAYSLIPS.BREADCRUMB'), link: '/payroll/payslips' },
    { label: this.isNew() ? this.t('PAYROLL.PAYSLIPS.FORM.BREADCRUMB') : this.title() },
  ]);

  // ── Étape 1 : pays et période ────────────────────────────────────────────
  private readonly paysList = signal<PaysDto[]>([]);
  /**
   * Le pays du lot — UN seul. Par défaut, tiré des drapeaux de la barre (même règle que
   * /rh/admin : un drapeau → ce pays ; aucun → le pays de l'utilisateur ; plusieurs → le sien
   * s'il est coché, sinon le premier coché). Le champ « Pays » reste choisissable (comme
   * /payroll/simulator/new) : le choix l'emporte jusqu'au prochain changement de drapeaux.
   * null = pas encore connu.
   */
  private readonly headerPays = injectHeaderPays();
  private readonly ownPaysUser = inject(PayrollUserStore);
  private readonly chosenPays = signal<number | null>(null);
  private lastHeaderPays: string | undefined | null = null;
  private readonly resetChosenOnFlags = effect(() => {
    const h = this.headerPays();
    untracked(() => {
      if (this.lastHeaderPays !== null && h !== this.lastHeaderPays) this.chosenPays.set(null);
      this.lastHeaderPays = h;
    });
  });
  readonly paysId = computed<number | null>(() => this.chosenPays() ?? flagEntity(
    this.headerPays(),
    this.ownPaysUser.currentUser()?.paysId ?? this.paysList()[0]?.id ?? null));
  /** Tous les pays de paie (même liste que le simulateur). */
  readonly paysOptions = computed<SelectOption[]>(() =>
    this.paysList().map(p => ({
      value: String(p.id),
      label: `${this.paysNames.name(p.id, p.frenchLabel)} (${p.isoCode})`,
      imageUrl: flagDataUri(p.isoCode),
    })),
  );
  setPays(values: string[]): void {
    const id = values[0] ? Number(values[0]) : null;
    if (id != null && id !== this.paysId()) this.chosenPays.set(id);
  }

  readonly periodYear  = signal(new Date().getFullYear());
  readonly periodMonth = signal(new Date().getMonth() + 1);

  readonly monthOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return MONTH_KEYS.map((key, i) => ({
      value: String(i + 1),
      label: this.t(`PAYROLL.PAYSLIPS.MONTHS.${key}`),
    }));
  });

  /** A handful of recent years covers the payroll batches this page actually processes
   *  (current + catch-up filing). */
  readonly yearOptions = computed<SelectOption[]>(() => {
    const current = new Date().getFullYear();
    return Array.from({ length: 5 }, (_, i) => current - i)
      .map(y => ({ value: String(y), label: String(y) }));
  });

  private selectedPaysName(): string {
    const id = this.paysId();
    const p = this.paysList().find(x => x.id === id);
    return id ? this.paysNames.name(id, p?.frenchLabel ?? String(id)) : '';
  }

  /** Lot déjà traité pour ce pays et ce mois (base payroll) — bandeau d'alerte et pop-up
   *  « Garder / Changer » à l'envoi : le dépôt SharePoint REMPLACE les fiches existantes. */
  readonly existingForPeriod = computed(() => {
    const id = this.paysId();
    return id ? this.store.findPeriod(id, this.periodYear(), this.periodMonth()) : null;
  });

  readonly existingDate = computed(() => {
    const e = this.existingForPeriod();
    return e
      ? new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(e.processedAt))
      : '';
  });

  openExisting(): void {
    const e = this.existingForPeriod();
    if (e) this.router.navigate(['/payroll/payslips', e.id]);
  }

  // ── Étape 2 : fichier ────────────────────────────────────────────────────
  readonly uploadedFiles = signal<UploadedFile[]>([]);
  readonly processing    = signal(false);

  readonly maxSizeMb = MAX_SIZE_MB;
  readonly selectedFile = computed(() => this.uploadedFiles()[0] ?? null);

  /** Page count read from the PDF itself before upload, `null` when it can't be read
   *  (compressed object streams hide the page objects from a plain text scan). Only a
   *  preview for the file card and the submit label — the server's count is the truth. */
  readonly detectedPages = signal<number | null>(null);

  onFilesChange(files: UploadedFile[]): void {
    this.uploadedFiles.set(files);
    this.detectedPages.set(null);
    const f = files[0];
    if (!f || f.error) return;
    f.file.text()
      .then(text => {
        if (this.uploadedFiles()[0] !== f) return;   // replaced meanwhile
        const count = (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
        this.detectedPages.set(count > 0 ? count : null);
      })
      .catch(() => { /* preview only */ });
  }

  /** « Remplacer le fichier » — the hidden picker behind that button. Same shape and
   *  size check as `daf-file-upload`, so the rest of the page can't tell them apart. */
  onReplacePicked(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.onFilesChange([{
      name: file.name, size: file.size, type: file.type, file,
      error: file.size > MAX_SIZE_MB * 1024 * 1024 ? `Dépasse ${MAX_SIZE_MB} Mo` : undefined,
    }]);
  }

  clearFile(): void {
    this.onFilesChange([]);
  }

  formatSize(bytes: number): string {
    if (bytes < 1024)        return `${bytes} o`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  }

  readonly canSubmit = computed(() => {
    const f = this.selectedFile();
    return !this.processing() && !!this.paysId() && !!f && !f.error;
  });

  readonly submitLabel = computed(() => {
    if (this.processing()) return this.t('PAYROLL.PAYSLIPS.FORM.PROCESSING');
    const n = this.detectedPages();
    return n
      ? this.t('PAYROLL.PAYSLIPS.FORM.SUBMIT_COUNT', { count: n })
      : this.t('PAYROLL.PAYSLIPS.FORM.SUBMIT');
  });

  cancel(): void {
    this.router.navigate(['/payroll/payslips']);
  }

  // ── Formulaire : même squelette que /finance/affaires/new et le simulateur, en UNE vue ──
  // Carte de formulaire (en-tête + les deux blocs) + barre d'actions flottante, sans rail :
  // deux blocs courts ne justifient pas un parcours en étapes.

  /** La seule action dessinée de la barre — teal, pilule, comme les assistants Finance. */
  readonly submitButtonOptions = computed((): ButtonOptions => ({
    variant:  'teal',
    pill:     true,
    label:    this.submitLabel(),
    iconEnd:  'cloud_upload',
    loading:  this.processing(),
    disabled: !this.canSubmit(),
  }));

  /** Pastilles de l'en-tête du formulaire — le résumé de la saisie, comme l'assistant
   *  affaire : pays · période · fichier. Une pastille n'apparaît que quand sa donnée est connue. */
  private readonly formBadges = computed((): PageHeaderBadge[] => {
    const badges: PageHeaderBadge[] = [];
    if (this.paysId()) badges.push({ label: this.selectedPaysName(), variant: 'primary', size: 'sm' });
    badges.push({ label: this.periodLabel(this.periodYear(), this.periodMonth()), variant: 'secondary', size: 'sm' });
    const f = this.selectedFile();
    if (f && !f.error) {
      const n = this.detectedPages();
      badges.push({
        label: n ? this.t('PAYROLL.PAYSLIPS.FILE.PAGES', { count: n }) : f.name,
        variant: 'success', size: 'sm',
      });
    }
    return badges;
  });

  /** Confirmation avant l'envoi : rien n'est réversible une fois les fiches déposées.
   *  Mois déjà distribué pour ce pays → pop-up « Garder / Changer » à la place. */
  confirmSubmit(): void {
    if (!this.canSubmit()) return;
    const existing = this.existingForPeriod();
    if (existing) { this.confirmReplace(existing); return; }
    const params = {
      count:  this.detectedPages() ?? '',
      period: this.periodLabel(this.periodYear(), this.periodMonth()),
      pays:   this.selectedPaysName(),
    };
    const body = [
      this.t(this.detectedPages() ? 'PAYROLL.PAYSLIPS.CONFIRM.BODY_COUNT' : 'PAYROLL.PAYSLIPS.CONFIRM.BODY', params),
      this.t(this.existingForPeriod() ? 'PAYROLL.PAYSLIPS.CONFIRM.REPLACE_KNOWN' : 'PAYROLL.PAYSLIPS.CONFIRM.REPLACE', {
        date: this.existingDate(),
      }),
    ].join(' ');
    this.modalService.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: this.t('PAYROLL.PAYSLIPS.CONFIRM.TITLE'),
      icon: 'cloud_upload',
      size: 'sm',
      body,
      buttons: [
        { label: this.t('PAYROLL.PAYSLIPS.CONFIRM.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: this.t('PAYROLL.PAYSLIPS.CONFIRM.OK'), variant: 'primary', icon: 'cloud_upload',
          action: ref => { ref.close(); this.submit(); } },
      ],
    });
  }

  /**
   * Ce pays + ce mois a déjà un lot (en base payroll) : « Changer » distribue le nouveau
   * fichier (SharePoint remplace les fiches des mêmes collaborateurs, le lot précédent reste
   * dans l'historique) ; « Garder » ferme la pop-up sans rien envoyer.
   */
  /** Lot déjà distribué, affiché par `#existingTpl` (pop-up « Mois déjà distribué »). */
  readonly existingInfo = signal<{ period: string; date: string; file: string; count: number } | null>(null);
  private readonly existingTpl = viewChild<TemplateRef<unknown>>('existingTpl');

  private confirmReplace(existing: PayslipHistoryEntry): void {
    const C = 'PAYROLL.PAYSLIPS.CONFIRM.';
    this.existingInfo.set({
      period: `${this.periodLabel(this.periodYear(), this.periodMonth())} · ${this.selectedPaysName()}`,
      date:   this.existingDate(),
      file:   existing.fileName,
      count:  existing.result.totalPages,
    });
    this.modalService.open({
      width: '440px',
      title: this.t(`${C}EXISTING_TITLE`),
      icon: 'warning',
      body: this.existingTpl() ?? this.t(`${C}EXISTING_BODY`, {
        period: this.periodLabel(this.periodYear(), this.periodMonth()),
        pays:   this.selectedPaysName(),
        date:   this.existingDate(),
        file:   existing.fileName,
        count:  existing.result.totalPages,
      }),
      buttons: [
        { label: this.t(`${C}CANCEL`), variant: 'secondary', action: ref => ref.close() },
        { label: this.t(`${C}CHANGE`), variant: 'secondary', icon: 'swap_horiz',
          action: ref => { ref.close(); this.submit('REPLACE'); } },
        { label: this.t(`${C}APPEND`), variant: 'primary', icon: 'playlist_add',
          action: ref => { ref.close(); this.submit('APPEND'); } },
      ],
    });
  }

  // ── Lot remplacé ou supprimé : restauration ; suppression logique ─────────
  /** Lot remplacé ou supprimé : « Restaurer » est proposé. */
  readonly canRestore = computed(() => { const e = this.entry(); return !!e && (isReplaced(e) || isDeleted(e)); });
  /** Lot enregistré en base et pas encore supprimé : « Supprimer » est proposé. */
  readonly canDelete = computed(() => { const e = this.entry(); return !!e && canDeleteBatch(e); });
  readonly restoring = signal(false);
  readonly deleting = signal(false);

  private formatDate(iso: string | null | undefined): string {
    return iso
      ? new Intl.DateTimeFormat(this.numberLocale(), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso))
      : '';
  }

  /**
   * Lot remplacé : le remet en cours pour son pays et son mois ; le lot en cours passe en
   * remplacé. Lot supprimé : le remet là où il était (en cours si le mois n'en a plus, sinon
   * parmi les remplacés). Base payroll seulement : les fiches dans SharePoint restent celles
   * du dernier envoi — la pop-up le dit, et conseille de redistribuer le PDF.
   */
  confirmRestore(): void {
    const e = this.entry();
    if (!e || !this.canRestore() || this.restoring()) return;
    const R = 'PAYROLL.PAYSLIPS.RESTORE.';
    const period = `${this.periodLabel(e.periodYear, e.periodMonth)} – ${this.paysNames.name(e.paysId, e.paysLabel || e.paysIso)}`;
    this.modalService.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: this.t(`${R}TITLE`),
      icon: 'restore',
      size: 'sm',
      body: [this.t(isDeleted(e) ? `${R}BODY_DELETED` : `${R}BODY`, { period, file: e.fileName, date: this.formatDate(e.processedAt) }),
             this.t(`${R}SHAREPOINT`)].join(' '),
      buttons: [
        { label: this.t('PAYROLL.PAYSLIPS.CONFIRM.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: this.t(`${R}OK`), variant: 'primary', icon: 'restore',
          action: ref => { ref.close(); this.restore(e.id); } },
      ],
    });
  }

  /** Suppression logique : le lot reste dans l'audit payroll et peut être restauré. */
  confirmDelete(): void {
    const e = this.entry();
    if (!e || !this.canDelete() || this.deleting()) return;
    const D = 'PAYROLL.PAYSLIPS.DELETE.';
    const period = `${this.periodLabel(e.periodYear, e.periodMonth)} – ${this.paysNames.name(e.paysId, e.paysLabel || e.paysIso)}`;
    this.modalService.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: this.t(`${D}TITLE`),
      icon: 'delete',
      size: 'sm',
      body: [this.t(isReplaced(e) ? `${D}BODY_REPLACED` : `${D}BODY`, { period, file: e.fileName, date: this.formatDate(e.processedAt) }),
             this.t(`${D}SHAREPOINT`)].join(' '),
      buttons: [
        { label: this.t('PAYROLL.PAYSLIPS.CONFIRM.CANCEL'), variant: 'secondary', action: ref => ref.close() },
        { label: this.t(`${D}OK`), variant: 'primary', icon: 'delete',
          action: ref => { ref.close(); this.remove(e.id); } },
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
      error: err => {
        this.deleting.set(false);
        this.notification.error(this.extractErrorMessage(err));
      },
    });
  }

  private restore(id: string): void {
    this.restoring.set(true);
    this.store.restore(id).subscribe({
      next: () => {
        this.restoring.set(false);
        this.notification.success(this.t('PAYROLL.PAYSLIPS.RESTORE.DONE'));
      },
      error: err => {
        this.restoring.set(false);
        this.notification.error(this.extractErrorMessage(err));
      },
    });
  }

  /** {@code mode} : REPLACE — le lot devient celui du mois ; APPEND (« Compléter ») — ses
   *  fiches s'ajoutent au lot en cours du mois (le serveur fusionne). */
  private submit(mode: 'REPLACE' | 'APPEND' = 'REPLACE'): void {
    if (!this.canSubmit()) return;
    const file = this.selectedFile()!.file;
    const paysId = this.paysId()!;
    const year = this.periodYear();
    const month = this.periodMonth();

    this.processing.set(true);
    this.openProcessingModal();

    const activityRef = this.newActivityRef();
    this.svc.processBatchWithProgress(file, paysId, year, month, activityRef).pipe(
      tap(ev => this.onProcessEvent(ev)),
      filter((ev): ev is HttpResponse<PayslipBatchResult> => ev.type === HttpEventType.Response),
      map(res => res.body as PayslipBatchResult),
      catchError(err => {
        this.notification.error(this.extractErrorMessage(err));
        return of(null);
      }),
    ).pipe(
      // Résultat du service RH → enregistré dans la base payroll (payslip_batches / payslip_lines).
      switchMap(result => {
        if (!result) return of(null);
        const pays = this.paysList().find(p => p.id === paysId);
        return this.store.add({
          paysId,
          paysLabel:   pays?.frenchLabel ?? String(paysId),
          paysIso:     pays?.isoCode ?? '',
          periodYear:  year,
          periodMonth: month,
          fileName:    file.name,
          result,
          activityRef,
        }, mode).pipe(map(added => ({ ...added, sent: result.totalPages })));
      }),
    ).subscribe(added => {
      this.stopProcessingEstimate();
      if (!added) {
        this.processing.set(false);
        this.closeProcessingModal();
        return;
      }
      // 100 % visible un court instant avant de fermer le pop-up et d'ouvrir le rapport.
      this.processingPct.set(100);
      this.processingStage.set('DONE');
      setTimeout(() => {
        this.processing.set(false);
        this.closeProcessingModal();
        const { entry, saved } = added;
        this.clearFile();
        const c = batchCounts(entry.result);
        this.notification.success(mode === 'APPEND' && saved
          ? this.t('PAYROLL.PAYSLIPS.NOTIFY.APPENDED', { sent: added.sent, total: c.total })
          : this.t('PAYROLL.PAYSLIPS.NOTIFY.DONE', { success: c.filed, total: c.total }));
        if (!saved) this.notification.warning(this.t('PAYROLL.PAYSLIPS.NOTIFY.SAVE_FAILED'));
        // L'import est remplacé par le rapport : « Précédent » ramène à la liste, pas au formulaire vidé.
        this.router.navigate(['/payroll/payslips', entry.id], { replaceUrl: true });
      }, 700);
    });
  }

  /** ① Envoi du fichier : mesuré, ramené sur 0 → UPLOAD_SHARE %. Fichier parti → ②. */
  private onProcessEvent(ev: HttpEvent<PayslipBatchResult>): void {
    if (ev.type === HttpEventType.UploadProgress) {
      const share = PayslipBatchComponent.UPLOAD_SHARE;
      if (ev.total) {
        this.bumpProgress(Math.floor((ev.loaded / ev.total) * share));
        if (ev.loaded >= ev.total) this.startProcessingEstimate();
      }
    } else if (ev.type === HttpEventType.ResponseHeader || ev.type === HttpEventType.Response) {
      this.startProcessingEstimate();
    }
  }

  /** ② Traitement serveur : aucune donnée d'avancement, donc une courbe qui avance vite
   *  puis ralentit (1 − e^(−t/τ)), τ proportionnel au nombre de fiches, plafonnée à
   *  ESTIMATE_CAP % : le cercle n'atteint 100 % qu'avec la vraie réponse. */
  private startProcessingEstimate(): void {
    if (this.progressTimer) return;
    this.processingStage.set('PROCESS');
    const from = Math.max(this.processingPct(), PayslipBatchComponent.UPLOAD_SHARE);
    const cap = PayslipBatchComponent.ESTIMATE_CAP;
    const tau = Math.max(4000, (this.processingPages() ?? 20) * PayslipBatchComponent.MS_PER_PAGE);
    const start = Date.now();
    this.bumpProgress(from);
    this.progressTimer = setInterval(() => {
      const t = Date.now() - start;
      this.bumpProgress(Math.floor(from + (cap - from) * (1 - Math.exp(-t / tau))));
    }, 250);
  }

  private stopProcessingEstimate(): void {
    if (this.progressTimer) clearInterval(this.progressTimer);
    this.progressTimer = null;
  }

  private bumpProgress(pct: number): void {
    if (pct > this.processingPct()) this.processingPct.set(Math.min(pct, 100));
  }

  private openProcessingModal(): void {
    const tpl = this.processingTpl();
    if (!tpl) return;
    this.processingPages.set(this.detectedPages());
    this.processingPct.set(0);
    this.processingStage.set('UPLOAD');
    this.processingModalRef = this.modalService.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title:           this.t('PAYROLL.PAYSLIPS.PROCESSING_MODAL.TITLE'),
      icon:            'cloud_upload',
      size:            'sm',
      body:            tpl,
      // Rien à annuler côté serveur : un clic à côté ne doit pas faire croire que le
      // traitement s'est arrêté.
      closeOnBackdrop: false,
    });
  }

  private closeProcessingModal(): void {
    this.processingModalRef?.close();
    this.processingModalRef = null;
  }

  // ── Rapport du lot ───────────────────────────────────────────────────────
  readonly counts = computed(() => {
    const r = this.result();
    return r ? batchCounts(r) : null;
  });

  private kpiOptions(icon: string, tone: 'primary' | 'secondary' | 'warning' | 'danger' | 'info', value: number,
                     help: string, last = false): MetricCardOptions {
    // Classes écrites en entier (pas `bg-${tone}`) pour que Tailwind les détecte.
    const TONES = {
      primary:   { bg: 'bg-primary/10',   text: 'text-primary' },
      secondary: { bg: 'bg-secondary/10', text: 'text-secondary' },
      warning:   { bg: 'bg-warning/10',   text: 'text-warning' },
      danger:    { bg: 'bg-danger/10',    text: 'text-danger' },
      info:      { bg: 'bg-tertiary/10',  text: 'text-tertiary' },
    };
    const active = tone === 'primary' || tone === 'secondary' || value > 0;
    return {
      icon,
      iconBg:     active ? TONES[tone].bg : 'bg-surface-container',
      iconColor:  active ? TONES[tone].text : 'text-on-surface-variant',
      valueColor: active && tone !== 'primary' ? TONES[tone].text : undefined,
      help: this.t(`PAYROLL.PAYSLIPS.SUMMARY.${help}`),
      ...(last ? { helpPlacement: 'top' as const } : {}),
    };
  }

  /** Quatre tuiles dont la somme fait toujours le total : Distribuées + Problèmes dans le
   *  fichier (non identifiées, erreurs, doublons — à corriger dans le PDF ou la fiche RH) +
   *  Non déposées (collaborateur reconnu, dépôt SharePoint impossible — à corriger dans la
   *  configuration) = Pages. La tuile « Non déposées » remplace l'ancien bandeau. */
  readonly kpis = computed(() => {
    const c = this.counts();
    if (!c) return [];
    const fileProblems = c.unidentified + c.errors + c.duplicates + c.toVerify;
    const pct = c.total
      ? new Intl.NumberFormat(this.numberLocale(), { maximumFractionDigits: 0 }).format(c.filed / c.total * 100)
      : '0';
    const parts = [
      c.unidentified ? this.t('PAYROLL.PAYSLIPS.SUMMARY.PART_UNIDENTIFIED', { count: c.unidentified }) : null,
      c.errors       ? this.t('PAYROLL.PAYSLIPS.SUMMARY.PART_ERROR',        { count: c.errors })       : null,
      c.duplicates   ? this.t('PAYROLL.PAYSLIPS.SUMMARY.PART_DUPLICATE',    { count: c.duplicates })   : null,
      c.toVerify     ? this.t('PAYROLL.PAYSLIPS.SUMMARY.PART_TO_VERIFY',    { count: c.toVerify })     : null,
    ].filter(Boolean).join(' · ');
    const delta = (value: string): MetricDelta => ({ value, direction: 'neutral' });
    return [
      { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.TOTAL'), value: c.total,
        delta: delta(this.t('PAYROLL.PAYSLIPS.SUMMARY.TOTAL_SUB')),
        options: this.kpiOptions('description', 'primary', c.total, 'TOTAL_HELP') },
      { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.FILED'), value: c.filed,
        delta: delta(this.t('PAYROLL.PAYSLIPS.SUMMARY.FILED_SUB', { pct })),
        options: this.kpiOptions('cloud_done', 'secondary', c.filed, 'FILED_HELP') },
      { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.FILE_PROBLEMS'), value: fileProblems,
        delta: delta(parts || this.t('PAYROLL.PAYSLIPS.SUMMARY.NONE')),
        options: this.kpiOptions('error', 'danger', fileProblems, 'FILE_PROBLEMS_HELP') },
      { label: this.t('PAYROLL.PAYSLIPS.SUMMARY.NOT_FILED'), value: c.notFiled,
        delta: delta(this.t(c.notFiled ? 'PAYROLL.PAYSLIPS.SUMMARY.NOT_FILED_SUB' : 'PAYROLL.PAYSLIPS.SUMMARY.NONE')),
        options: this.kpiOptions('cloud_off', 'warning', c.notFiled, 'NOT_FILED_HELP', true) },
    ].map(k => ({ ...k, value: String(k.value) }));
  });

  /** Trois tuiles de montants, sous les quatre de comptage : brut, cotisations et net lus
   *  sur les fiches et additionnés (doublons exclus). La ligne dessous dit sur combien de
   *  fiches, et combien n'ont pas livré tous leurs montants. Vide pour un lot traité avant
   *  la lecture des montants. */
  readonly amountKpis = computed(() => {
    const r = this.result();
    if (!r) return [];
    const a = batchAmounts(r);
    if (!a.read) return [];
    const sub = a.missing
      ? this.t('PAYROLL.PAYSLIPS.AMOUNTS.SUB_MISSING', { count: a.pages - a.missing, total: a.pages, missing: a.missing })
      : this.t('PAYROLL.PAYSLIPS.AMOUNTS.SUB_ALL', { count: a.pages });
    const delta: MetricDelta = { value: sub, direction: 'neutral' };
    return [
      { label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.GROSS_TOTAL'), value: this.money(a.gross), delta,
        options: this.kpiOptions('payments', 'primary', 1, 'GROSS_HELP') },
      { label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.CONTRIBUTIONS_TOTAL'), value: this.money(a.contributions), delta,
        options: this.kpiOptions('account_balance', 'info', a.contributions, 'CONTRIBUTIONS_HELP') },
      { label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.NET_TOTAL'), value: this.money(a.net), delta,
        options: this.kpiOptions('account_balance_wallet', 'secondary', 1, 'NET_HELP', true) },
    ];
  });

  private outcome(d: PayslipPageResult): PageOutcome {
    switch (d.status) {
      case 'SUCCESS':      return d.sharePointUrl ? 'FILED' : 'NOT_FILED';
      case 'UNIDENTIFIED': return 'UNIDENTIFIED';
      case 'DUPLICATE':    return 'DUPLICATE';
      // Matricule lu par OCR, mais le nom du collaborateur trouvé n'est pas sur la page.
      case 'TO_VERIFY':    return 'TO_VERIFY';
      // Le service RH renvoie « Matricule 'X' non trouve… » pour un matricule inconnu,
      // « Erreur inattendue : … » pour tout le reste.
      case 'ERROR':        return d.matricule && !(d.errorMessage ?? '').startsWith('Erreur inattendue')
                             ? 'UNKNOWN_MATRICULE' : 'TECHNICAL';
    }
  }

  private outcomeVariant(o: PageOutcome): BadgeVariant {
    switch (o) {
      case 'FILED':             return 'success';
      case 'NOT_FILED':         return 'warning';
      case 'UNIDENTIFIED':      return 'warning';
      case 'UNKNOWN_MATRICULE': return 'danger';
      case 'TECHNICAL':         return 'danger';
      case 'DUPLICATE':         return 'info';
      case 'TO_VERIFY':         return 'warning';
    }
  }

  /** Explication d'une page (petite ligne sous l'action). Doublon : la page qui a été
   *  distribuée à sa place (première page du même matricule). */
  private guidance(d: PayslipPageResult, o: PageOutcome): string {
    if (o === 'FILED') return this.t('PAYROLL.PAYSLIPS.GUIDE.FILED');
    const message = (d.errorMessage ?? '').replace(/^Erreur inattendue\s*:\s*/, '');
    const first = o === 'DUPLICATE'
      ? (this.result()?.details ?? []).find(x => x.matricule === d.matricule && x.pageNumber < d.pageNumber)?.pageNumber
      : undefined;
    return this.t(`PAYROLL.PAYSLIPS.GUIDE.${o}`, { matricule: d.matricule ?? '', message, page: first ?? '—' });
  }

  /** Action courte, en gras dans la colonne « Action ». */
  private action(o: PageOutcome): string {
    return this.t(`PAYROLL.PAYSLIPS.TABLE.ACTION_${o}`);
  }

  /** Ordre du tableau : les problèmes d'abord, du plus bloquant au moins bloquant, puis les
   *  pages distribuées — chacun par numéro de page. */
  private static readonly RANK: Record<PageOutcome, number> = {
    UNKNOWN_MATRICULE: 0, TECHNICAL: 1, TO_VERIFY: 2, UNIDENTIFIED: 3, DUPLICATE: 4, NOT_FILED: 5, FILED: 6,
  };

  /** Seulement les pages à corriger — case du panneau Filtres (cochée d'office quand le lot
   *  a des pages à corriger, voir `ngOnInit`). */
  readonly toFixOnly = signal(false);
  /** Statuts cochés dans le panneau Filtres (vide = tous). */
  readonly statusFilter = signal<PageOutcome[]>([]);

  /** Tableau de la lib, comme les listes Finance et le simulateur : nu (il porte son propre
   *  cadre), sans en-tête de carte, lignes survolées, outils communs (`tableTools`). Les
   *  actions de ligne sont dans le menu ⋮ (`detailActions`). Tri local : le détail d'un
   *  import arrive entier. */
  readonly detailConfig = computed((): TableConfig => ({
    showHeader: false,
    hoverable: true,
    emptyMessage: this.t(this.toFixOnly() ? 'PAYROLL.PAYSLIPS.TABLE.EMPTY_TO_FIX' : 'PAYROLL.PAYSLIPS.TABLE.EMPTY'),
    ...tableTools(this.translate),
  }));

  /** Menu ⋮ d'une ligne : ouvrir la fiche, seulement si elle est déposée. */
  readonly detailActions = computed<TableAction[]>(() => [{
    id: 'open',
    icon: 'open_in_new',
    tooltip: this.t('PAYROLL.PAYSLIPS.TABLE.OPEN_PAYSLIP'),
    hidden: row => !row['sharePointUrl'],
    onClick: row => window.open(row['sharePointUrl'] as string, '_blank', 'noopener'),
  }]);

  /** Colonnes de la lib : page, collaborateur (avatar : nom + matricule dessous), statut
   *  (pastille), fichier SharePoint (modèle Prénom_NOM_Mois_Année.pdf), et ce qu'il faut faire
   *  — seule colonne « custom » : action en gras + explication dessous. */
  readonly detailColumns = computed<TableColumn[]>(() => [
    { key: 'pageNumber', label: this.t('PAYROLL.PAYSLIPS.TABLE.PAGE'), type: 'number', width: '80px', sortable: true },
    { key: 'employee',   label: this.t('PAYROLL.PAYSLIPS.TABLE.EMPLOYEE'), type: 'avatar', sortable: true,
      sortAccessor: row => `${(row['employee'] as AvatarCell).name} ${(row['employee'] as AvatarCell).subtitle ?? ''}` },
    { key: 'status',     label: this.t('PAYROLL.PAYSLIPS.TABLE.STATUS'), type: 'badge', sortable: true,
      sortAccessor: row => row['_rank'] as number },
    // Montants lus sur la fiche — texte formaté (« — » si non lu), trié sur le nombre.
    { key: 'gross',         label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.GROSS'), align: 'right', sortable: true,
      sortAccessor: row => row['_gross'] as number },
    { key: 'contributions', label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.CONTRIBUTIONS'), align: 'right', sortable: true,
      sortAccessor: row => row['_contributions'] as number },
    { key: 'net',           label: this.t('PAYROLL.PAYSLIPS.AMOUNTS.NET'), align: 'right', sortable: true,
      sortAccessor: row => row['_net'] as number },
    { key: 'spName',     label: this.t('PAYROLL.PAYSLIPS.TABLE.SP_NAME'), sortable: true },
    { key: 'action',     label: this.t('PAYROLL.PAYSLIPS.TABLE.ACTION'), type: 'custom', sortable: true,
      sortAccessor: row => `${row['actionLabel'] ?? ''} ${row['actionDetail'] ?? ''}` },
    rowMenuColumn(),
  ]);

  /**
   * Nom du fichier de la fiche dans SharePoint. Déposée : lu dans son lien. Reconnue mais non
   * déposée : le nom qu'elle AURAIT eu, même règle que le service RH (`buildFileName` +
   * `SharePointPaths.safeFileName`) — `Prénom_NOM_Mois_Année.pdf`, mois en français. Sans
   * collaborateur reconnu : aucun nom.
   */
  private spFileName(d: PayslipPageResult, o: PageOutcome): { name: string | null; planned: boolean } {
    if (o === 'FILED' && d.sharePointUrl) {
      try {
        const last = new URL(d.sharePointUrl).pathname.split('/').filter(Boolean).pop() ?? '';
        const name = decodeURIComponent(last);
        if (name) return { name, planned: false };
      } catch { /* lien illisible : on retombe sur le nom calculé */ }
    }
    const e = this.entry();
    if (!d.employeeFullName || !e || (o !== 'FILED' && o !== 'NOT_FILED')) return { name: null, planned: false };
    const month = new Intl.DateTimeFormat('fr-FR', { month: 'long' }).format(new Date(2000, e.periodMonth - 1, 1));
    const raw = `${d.employeeFullName.trim().replace(/\s+/g, '_')}_${month.charAt(0).toUpperCase()}${month.slice(1)}_${e.periodYear}.pdf`;
    const name = raw.replace(/[\\/:*?"<>|#%]+/g, '_').replace(/^[.\s]+/, '');
    return { name, planned: o !== 'FILED' };
  }

  private readonly detailRows = computed<TableRow[]>(() =>
    (this.result()?.details ?? [])
      .filter(d => {
        const o = this.outcome(d);
        return (!this.toFixOnly() || o !== 'FILED') && (this.statusFilter().length === 0 || this.statusFilter().includes(o));
      })
      .map(d => {
        const o = this.outcome(d);
        const sp = this.spFileName(d, o);
        const name = d.employeeFullName ?? '—';
        return {
          id:           d.pageNumber,
          pageNumber:   d.pageNumber,
          employee:     {
            name,
            initials: d.employeeFullName ? initials(d.employeeFullName) : '?',
            subtitle: d.matricule
              ? this.t(d.readBy === 'OCR' ? 'PAYROLL.PAYSLIPS.TABLE.MATRICULE_VALUE_OCR' : 'PAYROLL.PAYSLIPS.TABLE.MATRICULE_VALUE', { value: d.matricule })
              : this.t('PAYROLL.PAYSLIPS.TABLE.NO_MATRICULE'),
          } satisfies AvatarCell,
          status:       { label: this.t(`PAYROLL.PAYSLIPS.OUTCOME.${o}`), options: { variant: this.outcomeVariant(o), size: 'sm' as const, dot: true } },
          gross:          this.money(d.grossSalary),
          contributions:  this.money(d.totalContributions),
          net:            this.money(d.netPay),
          _gross:         d.grossSalary ?? -1,
          _contributions: d.totalContributions ?? -1,
          _net:           d.netPay ?? -1,
          spName:       sp.name
            ? (sp.planned ? this.t('PAYROLL.PAYSLIPS.TABLE.SP_PLANNED_NAME', { name: sp.name }) : sp.name)
            : '—',
          sharePointUrl: o === 'FILED' ? d.sharePointUrl : null,
          actionLabel:  this.action(o),
          actionDetail: o === 'FILED' ? null : this.guidance(d, o),
          _rank:        PayslipBatchComponent.RANK[o],
        };
      })
      .sort((a, b) => a._rank - b._rank || a.pageNumber - b.pageNumber),
  );

  /** Recherche de la barre au-dessus du détail du lot. */
  readonly detailSearch = signal('');

  /** Détail filtré par la recherche (nom, matricule, statut, fichier, action). */
  readonly filteredDetailRows = computed<TableRow[]>(() =>
    searchTableRows(this.detailRows(), this.detailColumns().map(c =>
      c.key === 'status' ? { ...c, sortAccessor: (row: TableRow) => (row['status'] as { label: string }).label } : c),
      this.detailSearch()),
  );

  // ── Panneau Filtres de la barre (comme les listes) ─────────────────────────
  /** Statuts proposés : seulement ceux présents dans le lot, dans l'ordre de gravité. */
  readonly detailFilterFields = computed<FilterField[]>(() => {
    const present = new Set((this.result()?.details ?? []).map(d => this.outcome(d)));
    const outcomes = (Object.keys(PayslipBatchComponent.RANK) as PageOutcome[])
      .filter(o => present.has(o))
      .sort((a, b) => PayslipBatchComponent.RANK[a] - PayslipBatchComponent.RANK[b]);
    return [
      { name: 'toFix', label: this.t('PAYROLL.PAYSLIPS.REPORT.TO_FIX_ONLY'), type: 'checkbox' },
      { name: 'status', label: this.t('PAYROLL.PAYSLIPS.TABLE.STATUS'), type: 'multiselect',
        placeholder: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_ALL'),
        options: outcomes.map(o => ({ value: o, label: this.t(`PAYROLL.PAYSLIPS.OUTCOME.${o}`) })) },
    ];
  });

  readonly detailFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    title:        this.t('PAYROLL.PAYSLIPS.TABLE.FILTER_TITLE'),
    triggerLabel: this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_TRIGGER'),
    applyLabel:   this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_APPLY'),
    cancelLabel:  this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_CANCEL'),
    resetLabel:   this.t('PAYROLL.PAYSLIPS.HISTORY.FILTER_RESET'),
    align:        'right',
    initialValues: {
      toFix:  this.toFixOnly(),
      status: this.statusFilter(),
    },
  }));

  applyDetailFilter(result: FilterResult): void {
    this.toFixOnly.set(result['toFix'] === true);
    this.statusFilter.set(many(result['status']) as PageOutcome[]);
    this.detailPage.set(0);
  }

  resetDetailFilter(): void {
    this.toFixOnly.set(false);
    this.statusFilter.set([]);
    this.detailPage.set(0);
  }

  onDetailSearch(value: string): void {
    this.detailSearch.set(value);
    this.detailPage.set(0);
  }

  // ── Pagination de la lib (`daf-pagination`), comme les listes ──────────────
  readonly detailPage = signal(0);
  readonly detailPageSize = signal(20);
  readonly detailTotalPages = computed(() => Math.max(1, Math.ceil(this.filteredDetailRows().length / this.detailPageSize())));
  readonly pagedDetailRows = computed(() => {
    const size = this.detailPageSize();
    const page = Math.min(this.detailPage(), this.detailTotalPages() - 1);
    return this.filteredDetailRows().slice(page * size, page * size + size);
  });

  onDetailPageSize(size: number): void {
    this.detailPageSize.set(size);
    this.detailPage.set(0);
  }

  newBatch(): void {
    this.router.navigate(['/payroll/payslips', 'new']);
  }

  /** Rapport page par page en CSV (séparateur `;`, BOM UTF-8) — s'ouvre tel quel dans
   *  Excel. Fait dans le navigateur : le service RH ne garde pas les lots. */
  exportReport(): void {
    const e = this.entry();
    if (!e) return;
    const header = ['TABLE.PAGE', 'TABLE.MATRICULE', 'TABLE.EMPLOYEE', 'TABLE.STATUS',
      'AMOUNTS.GROSS', 'AMOUNTS.CONTRIBUTIONS', 'AMOUNTS.NET',
      'TABLE.SP_NAME', 'TABLE.SHAREPOINT_URL', 'TABLE.GUIDANCE']
      .map(k => this.t(`PAYROLL.PAYSLIPS.${k}`));
    // Montants au format du poste (virgule décimale en français), sans séparateur de milliers :
    // Excel les lit comme des nombres.
    const amount = (v: number | null | undefined) => v == null ? ''
      : new Intl.NumberFormat(this.numberLocale(), { useGrouping: false, maximumFractionDigits: 3 }).format(v);
    const lines = e.result.details.map(d => {
      const o = this.outcome(d);
      const what = o === 'FILED' ? this.guidance(d, o) : `${this.action(o)} : ${this.guidance(d, o)}`;
      const sp = this.spFileName(d, o);
      const spName = sp.name ? (sp.planned ? `${sp.name} (${this.t('PAYROLL.PAYSLIPS.TABLE.SP_PLANNED')})` : sp.name) : '';
      return [String(d.pageNumber), d.matricule ?? '', d.employeeFullName ?? '',
        this.t(`PAYROLL.PAYSLIPS.OUTCOME.${o}`),
        amount(d.grossSalary), amount(d.totalContributions), amount(d.netPay),
        spName, d.sharePointUrl ?? '', what];
    });
    const csv = [header, ...lines]
      .map(cols => cols.map(v => `"${v.replace(/"/g, '""')}"`).join(';'))
      .join('\r\n');
    const name = `fiches-de-paie-${e.paysIso || e.paysId}-${e.periodYear}-${String(e.periodMonth).padStart(2, '0')}.csv`;
    saveBlob(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), name);
    if (e.activityRef) this.svc.logExport(e.activityRef, e.paysId, name).subscribe({ error: () => { /* journal seulement */ } });
  }


  private extractErrorMessage(err: unknown): string {
    const httpErr = err as { error?: { message?: string } };
    return httpErr?.error?.message ?? this.t('PAYROLL.PAYSLIPS.NOTIFY.ERROR');
  }
}

/** Initiales de l'avatar : premières lettres des deux premiers mots du nom. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

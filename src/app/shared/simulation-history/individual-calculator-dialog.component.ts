import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, TemplateRef, afterNextRender, computed, effect, inject, output, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subject, catchError, debounceTime, forkJoin, map, of, switchMap, tap } from 'rxjs';
import {
  ButtonComponent,
  CheckboxComponent,
  FormFieldComponent,
  ModalService,
  RadioGroupComponent,
  SelectComponent,
  type ModalRef,
  type RadioOption,
  type SelectOption,
} from '@khalilrebhiitec/daf360';
import {
  PayrollApiService,
  type ParameterSetDto,
  type PaysDto,
  type SimulationMode,
  type SimulationRequest,
  type SimulationResultDto,
} from '../../core/payroll-api.service';
import { HrRefApiService, type RefDataItemDto } from '../../core/hr-ref-api.service';
import { HrProfileService, type HrContractType } from '../../core/hr-profile.service';
import { injectHeaderPays } from '../../core/header-pays';
import { PaysNamesService } from '../../core/pays-names.service';
import { NotificationService } from '../../core/notification.service';

/**
 * Pop-up « Nouvelle simulation › Individuelle » — une calculatrice de paie : les paramètres à
 * gauche (composants de la lib : daf-select, daf-form-field, daf-radio-group, daf-chip-group),
 * le résultat à droite, recalculé à chaque changement par `POST /simulations/individual/preview`
 * (rien n'est écrit). En bas du résultat, « Terminer » (ou ✕) ouvre une 2e pop-up « Enregistrer
 * cette simulation ? » : « Enregistrer » la crée (elle entre dans l'historique), « Annuler » ferme
 * tout sans rien garder, ✕ ramène à la calculatrice. Sans résultat, on ferme directement.
 *
 * Candidats seulement, comme /payroll/simulator/new (option « Un collaborateur » retirée le
 * 2026-12-23 à la demande de l'utilisateur).
 */
@Component({
  selector: 'app-individual-calculator-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, ButtonComponent, CheckboxComponent, FormFieldComponent,
            RadioGroupComponent, SelectComponent],
  styleUrl: './calculator.scss',
  template: `
<!-- Corps de la pop-up de la lib (ModalService) : titre, icône, ✕, agrandir et poignées de
     redimensionnement viennent de daf-modal-host, comme les autres pop-ups de l'app. -->
<ng-template #body>
  <div class="calc-modal">
    <!-- ══ Paramètres ══════════════════════════════════════════════════════ -->
    <section class="calc-form">
      <!-- Pays et contrat côte à côte : la pop-up tient sans défilement. -->
      <div class="calc-row">
        <daf-select
          [options]="paysOptions()"
          [config]="{ label: 'PAYROLL.CALC.PAYS' | translate, searchable: true, required: true }"
          [selected]="paysSelection()"
          (selectedChange)="setPays($event[0])" />
        <daf-select
          [options]="contractOptions()"
          [config]="{
            label: 'PAYROLL.SIMULATOR.STEP2.CONTRACT_LABEL' | translate,
            required: true, fullWidth: true, disabled: !ps(),
            placeholder: (ps() ? 'PAYROLL.SIMULATOR.STEP2.CONTRACT_PLACEHOLDER_CANDIDATE' : 'PAYROLL.SIMULATOR.STEP2.CONTRACT_PLACEHOLDER_NO_PAYS') | translate,
          }"
          [selected]="contractType() ? [contractType()] : []"
          (selectedChange)="contractType.set($event[0] || '')" />
      </div>

      <div class="calc-row">
        <daf-form-field
          [options]="{ label: 'PAYROLL.CALC.IND.CANDIDATE_NAME' | translate, required: true }"
          [value]="candidateLabel()"
          (valueChange)="candidateLabel.set(text($event))" />
        <daf-form-field
          [options]="{ label: 'PAYROLL.CALC.IND.POSTE' | translate,
                       placeholder: 'PAYROLL.CALC.IND.POSTE_PH' | translate, required: true }"
          [value]="poste()"
          (valueChange)="poste.set(text($event))" />
      </div>

      @if (gradeOptions().length || disciplineOptions().length) {
        <div class="calc-row">
          @if (gradeOptions().length) {
            <daf-select
              [options]="gradeOptions()"
              [config]="{ label: 'PAYROLL.CALC.GRADE' | translate, placeholder: '—', searchable: true }"
              [selected]="grade() ? [grade()] : []"
              (selectedChange)="grade.set($event[0] || '')" />
          }
          @if (disciplineOptions().length) {
            <daf-select
              [options]="disciplineOptions()"
              [config]="{ label: 'PAYROLL.CALC.DISCIPLINE' | translate, placeholder: '—', searchable: true }"
              [selected]="discipline() ? [discipline()] : []"
              (selectedChange)="discipline.set($event[0] || '')" />
          }
        </div>
      }

      <!-- Rémunération : mêmes champs que l'étape 2 de /payroll/simulator/new. -->
      <div class="calc-row">
        <daf-radio-group
          [options]="modeOptions()"
          [config]="{ label: 'PAYROLL.SIMULATOR.STEP2.DIRECTION_LABEL' | translate, layout: 'horizontal' }"
          [selected]="mode()"
          (selectedChange)="mode.set($any($event))" />
        <daf-radio-group
          [options]="periodOptions()"
          [config]="{ label: 'PAYROLL.SIMULATOR.STEP2.PERIOD_LABEL' | translate, layout: 'horizontal' }"
          [selected]="period()"
          (selectedChange)="period.set($any($event))" />
      </div>

      <div class="calc-row">
        <daf-form-field class="calc-no-spinner" (keydown)="blockSign($event)"
          [options]="{
            label: (mode() === 'NET_TO_BRUT' ? 'PAYROLL.SIMULATOR.STEP2.NET_LABEL' : 'PAYROLL.SIMULATOR.STEP2.GROSS_LABEL')
                   | translate: { period: periodAdjective() },
            type: 'number', required: true, align: 'end',
            placeholder: (mode() === 'NET_TO_BRUT' ? 'PAYROLL.SIMULATOR.STEP2.NET_PLACEHOLDER' : 'PAYROLL.SIMULATOR.STEP2.GROSS_PLACEHOLDER') | translate,
            hint: (mode() === 'NET_TO_BRUT' ? '' : ('PAYROLL.SIMULATOR.STEP2.GROSS_BASE_HINT' | translate) + ' ')
                  + ((period() === 'YEARLY' ? 'PAYROLL.SIMULATOR.STEP2.AMOUNT_HINT_YEARLY' : 'PAYROLL.SIMULATOR.STEP2.AMOUNT_HINT_MONTHLY') | translate),
          }"
          [value]="amount()"
          (valueChange)="setAmount($event)" />
        <daf-form-field class="calc-no-spinner" (keydown)="blockSign($event)"
          [options]="{ label: 'PAYROLL.SIMULATOR.STEP2.WORKING_DAYS' | translate, type: 'number', align: 'end',
                       suffixText: 'PAYROLL.SIMULATOR.STEP2.WORKING_DAYS_SUFFIX' | translate }"
          [value]="workingDays()"
          (valueChange)="setWorkingDays($event)" />
      </div>

      <div class="calc-row">
        <div class="calc-check">
          <daf-checkbox
            [options]="{ label: 'PAYROLL.SIMULATOR.STEP2.IS_MARRIED' | translate }"
            [checked]="married()"
            (checkedChange)="married.set(!!$event)" />
        </div>
        <daf-form-field class="calc-no-spinner" (keydown)="blockSign($event)"
          [options]="{ label: 'PAYROLL.SIMULATOR.STEP2.CHILDREN_COUNT' | translate, type: 'number', align: 'end' }"
          [value]="children()"
          (valueChange)="setChildren($event)" />
      </div>
    </section>

    <!-- ══ Résultat ═════════════════════════════════════════════════════════ -->
    <section class="calc-result" aria-live="polite">
      <div class="calc-head">
        <span class="calc-head__icon"><span class="material-symbols-outlined">payments</span></span>
        <p>{{ 'PAYROLL.CALC.IND.PANEL' | translate }}</p>
        @if (computing()) { <span class="calc-busy"><i></i>{{ 'PAYROLL.CALC.COMPUTING' | translate }}</span> }
      </div>
      <div class="calc-body">

      @if (result(); as r) {
        <div class="calc-hero">
          <p class="calc-hero__label">{{ (mode() === 'NET_TO_BRUT' ? 'PAYROLL.CALC.IND.HERO_GROSS' : 'PAYROLL.CALC.IND.HERO_NET') | translate }}</p>
          <p class="calc-hero__value">{{ fmt(mode() === 'NET_TO_BRUT' ? r.gross : r.inputNet) }}</p>
          <p class="calc-hero__unit">{{ r.localCurrency }} / {{ 'PAYROLL.CALC.MONTH' | translate }}</p>
        </div>

        <div class="calc-lines">
          <div class="calc-line is-strong"><span>{{ 'PAYROLL.CALC.IND.L_GROSS' | translate }}</span><b>{{ fmt(r.gross) }}</b></div>
          <div class="calc-line is-minus"><span>− {{ 'PAYROLL.CALC.IND.L_EMPLOYEE_CHARGES' | translate }} ({{ pct(r.employeeCharges, r.gross) }})</span><b>−{{ fmt(r.employeeCharges) }}</b></div>
          <div class="calc-line is-strong"><span>= {{ 'PAYROLL.CALC.IND.L_TAXABLE' | translate }}</span><b>{{ fmt(r.netTaxable) }}</b></div>
          <div class="calc-line is-minus"><span>− {{ 'PAYROLL.CALC.IND.L_IRPP' | translate }}</span><b>−{{ fmt(r.irppAmount) }}</b></div>
          @if (otherDeductions(r); as o) {
            <div class="calc-line is-sub"><span>{{ o > 0 ? '−' : '+' }} {{ 'PAYROLL.CALC.IND.L_OTHER' | translate }}</span><b>{{ o > 0 ? '−' : '+' }}{{ fmt(abs(o)) }}</b></div>
          }
          <div class="calc-line is-total"><span>= {{ 'PAYROLL.CALC.IND.L_NET' | translate }}</span><b>{{ fmt(r.inputNet) }}</b></div>
        </div>

        <div class="calc-cost">
          <div class="calc-cost__head">
            <span>{{ 'PAYROLL.CALC.IND.EMPLOYER_COST' | translate }}</span>
            <b>{{ fmt(r.loadedCost) }} {{ r.localCurrency }}</b>
          </div>
          <p>{{ 'PAYROLL.CALC.IND.EMPLOYER_COST_TEXT' | translate: { charges: fmt(r.employerCharges), cur: r.localCurrency ?? '' } }}</p>
          @if (r.loadedCostEur != null || r.loadedCostUsd != null) {
            <p class="calc-cost__fx">{{ 'PAYROLL.CALC.IND.EMPLOYER_COST_FX' | translate: { eur: fmt(r.loadedCostEur), usd: fmt(r.loadedCostUsd) } }}</p>
          }
        </div>

        <div class="calc-tiles">
          <div class="calc-tile"><span>{{ 'PAYROLL.CALC.IND.T_CHARGES' | translate }}</span><b>{{ pct(r.employeeCharges, r.gross) }}</b></div>
          <div class="calc-tile is-amber"><span>{{ 'PAYROLL.CALC.IND.T_IRPP' | translate }}</span><b>{{ pct(r.irppAmount, r.gross) }}</b></div>
          <div class="calc-tile is-green"><span>{{ 'PAYROLL.CALC.IND.T_NET_GROSS' | translate }}</span><b>{{ pct(r.inputNet, r.gross) }}</b></div>
        </div>

        @if (!r.convergenceOk) {
          <div class="calc-msg"><span class="material-symbols-outlined">warning</span>{{ 'PAYROLL.CALC.IND.PARTIAL' | translate }}</div>
        }
      } @else if (error()) {
        <div class="calc-empty">
          <span class="material-symbols-outlined">error</span>
          <p>{{ error() }}</p>
        </div>
      } @else {
        <div class="calc-empty">
          <span class="material-symbols-outlined">calculate</span>
          <p>{{ 'PAYROLL.CALC.IND.EMPTY' | translate }}</p>
        </div>
      }

      <!-- Règles appliquées / jeu manquant : sous le résultat, pour garder le formulaire court. -->
      @if (ps(); as set) {
        <div class="calc-rules">
          <strong>{{ 'PAYROLL.CALC.IND.RULES_TITLE' | translate: { year: set.fiscalYear, version: set.version } }}</strong>
          <p>{{ 'PAYROLL.CALC.IND.RULES_TEXT' | translate }}</p>
        </div>
      } @else if (psMissing()) {
        <div class="calc-msg is-error"><span class="material-symbols-outlined">error</span>{{ 'PAYROLL.CALC.IND.NO_PARAMSET' | translate }}</div>
      }

      <!-- « Terminer » : avec un résultat, ouvre la pop-up « Enregistrer cette simulation ? ». -->
      <div class="calc-actions calc-actions--single">
        <daf-button
          [options]="{ variant: 'teal', fullWidth: true, iconStart: 'check',
                       label: ('PAYROLL.SIMULATION_SAVE.FINISH' | translate) }"
          (onClick)="finish()" />
      </div>
      </div>
    </section>
  </div>
</ng-template>

<!-- Pop-up de confirmation (ModalService, taille sm) : Annuler / Enregistrer. Boutons dans le
     corps, pas dans \`buttons\` : ceux de la lib ne suivent ni le chargement ni le grisage. -->
<ng-template #confirm>
  <div class="calc-confirm">
    <p>{{ 'PAYROLL.SIMULATION_SAVE.TEXT' | translate }}</p>
    @if (saveBlocking(); as why) { <p class="calc-confirm__error">{{ why }}</p> }
    <div class="calc-confirm__actions">
      <daf-button
        [options]="{ variant: 'secondary', iconStart: 'close', disabled: saving(),
                     label: ('PAYROLL.SIMULATION_SAVE.CANCEL' | translate) }"
        (onClick)="discard()" />
      <daf-button
        [options]="{ variant: 'teal', iconStart: 'save', disabled: !canSave(), loading: saving(),
                     label: ((saving() ? 'PAYROLL.SIMULATION_SAVE.SAVING' : 'PAYROLL.SIMULATION_SAVE.SAVE') | translate) }"
        (onClick)="save()" />
    </div>
  </div>
</ng-template>
  `,
})
export class IndividualCalculatorDialogComponent implements OnInit {
  /** Fermée sans rien enregistrer (✕, Échap, fond, « Ne pas enregistrer »). */
  readonly closed = output<void>();
  /** Simulation enregistrée — elle est dans l'historique. */
  readonly saved = output<SimulationResultDto>();

  private readonly api        = inject(PayrollApiService);
  private readonly hrRef      = inject(HrRefApiService);
  private readonly hrProfiles = inject(HrProfileService);
  private readonly translate  = inject(TranslateService);
  private readonly paysNames  = inject(PaysNamesService);
  private readonly notify     = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly headerPays = injectHeaderPays();
  private readonly modal      = inject(ModalService);

  // ── Pop-up de la lib ─────────────────────────────────────────────────────
  private readonly bodyTpl = viewChild.required<TemplateRef<unknown>>('body');
  private readonly confirmTpl = viewChild.required<TemplateRef<unknown>>('confirm');
  /** Calculatrice. */
  private modalRef: ModalRef | null = null;
  /** `_destroy` d'origine du ModalRef (retrait du DOM sans animation). */
  private destroyModal: (() => void) | null = null;
  /** Pop-up « Enregistrer cette simulation ? ». */
  private confirmRef: ModalRef | null = null;
  private destroyConfirm: (() => void) | null = null;
  /** Simulation enregistrée : émise par `saved` une fois les pop-ups fermées. */
  private savedResult: SimulationResultDto | null = null;
  /** « Annuler » choisi dans la confirmation : on ferme tout sans enregistrer. */
  private discarded = false;
  private ended = false;
  private destroyed = false;

  constructor() {
    afterNextRender(() => this.openModal());
    // Hôte retiré sans passer par les pop-ups (navigation…) : on les retire tout de suite.
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      const destroys = [this.destroyConfirm, this.destroyModal];
      this.modalRef = null; this.destroyModal = null;
      this.confirmRef = null; this.destroyConfirm = null;
      destroys.forEach(d => d?.());
    });
  }

  /**
   * La lib n'expose pas d'événement de fermeture : ✕, `close()` et l'enregistrement passent
   * tous par `_destroy` (après l'animation de sortie). On l'enveloppe pour être prévenu.
   */
  private watchClose(ref: ModalRef, gone: () => void): () => void {
    const destroy = ref._destroy.bind(ref);
    ref._destroy = () => { destroy(); if (!this.destroyed) gone(); };
    return destroy;
  }

  /** Fin du parcours : prévient la page (qui retire ce composant). */
  private end(): void {
    if (this.ended || this.destroyed) return;
    this.ended = true;
    const res = this.savedResult;
    if (res) this.saved.emit(res); else this.closed.emit();
  }

  /** Même configuration que les autres pop-ups de l'app (redimensionnable, plein écran). */
  private openModal(): void {
    const ref = this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      width: '1120px',
      title: this.t('PAYROLL.CALC.IND.TITLE'),
      subtitle: this.t('PAYROLL.CALC.IND.SUBTITLE'),
      icon: 'calculate',
      size: 'xl',
      closeOnBackdrop: false,
      body: this.bodyTpl(),
      buttons: [],
    });
    this.modalRef = ref;
    this.destroyModal = this.watchClose(ref, () => {
      if (this.modalRef !== ref) return;
      this.modalRef = null; this.destroyModal = null;
      // ✕ de la calculatrice avec un résultat non enregistré : on demande avant de le perdre.
      if (!this.savedResult && !this.discarded && this.result()) {
        if (!this.confirmRef) this.openConfirm();
      } else {
        this.end();
      }
    });
  }

  /** Pop-up « Enregistrer cette simulation ? » — Annuler / Enregistrer. */
  private openConfirm(): void {
    const ref = this.modal.open({
      title: this.t('PAYROLL.SIMULATION_SAVE.TITLE'),
      icon: 'save',
      // Plus large que `sm` : le titre « Enregistrer cette simulation ? » s'affiche en entier.
      width: '520px',
      closeOnBackdrop: false,
      body: this.confirmTpl(),
      buttons: [],
    });
    this.confirmRef = ref;
    this.destroyConfirm = this.watchClose(ref, () => {
      if (this.confirmRef !== ref) return;
      this.confirmRef = null; this.destroyConfirm = null;
      if (this.savedResult || this.discarded) {
        // Décidé : on ferme aussi la calculatrice (sa fermeture termine le parcours).
        if (this.modalRef) this.modalRef.close(); else this.end();
      } else if (!this.modalRef) {
        // ✕ de la confirmation alors que la calculatrice était fermée : on la rouvre, saisie intacte.
        this.openModal();
      }
      // ✕ avec la calculatrice ouverte : on y revient simplement.
    });
  }

  /** « Terminer » : avec un résultat, demande s'il faut l'enregistrer ; sinon ferme. */
  finish(): void {
    if (this.result()) {
      if (!this.confirmRef) this.openConfirm();
    } else if (this.modalRef) {
      this.modalRef.close();
    } else {
      this.end();
    }
  }

  /** « Annuler » de la confirmation : tout se ferme, rien n'est enregistré. */
  discard(): void {
    if (this.saving()) return;
    this.discarded = true;
    if (this.confirmRef) this.confirmRef.close();
    else if (this.modalRef) this.modalRef.close();
    else this.end();
  }

  // ── Saisie ────────────────────────────────────────────────────────────────
  readonly paysList  = signal<PaysDto[]>([]);
  readonly paysId    = signal<number | null>(null);
  readonly candidateLabel = signal('');
  readonly poste     = signal('');
  readonly grade     = signal('');
  readonly discipline = signal('');
  readonly mode      = signal<SimulationMode>('NET_TO_BRUT');
  readonly married   = signal(false);
  readonly children  = signal(0);
  readonly contractType = signal('');
  readonly amount    = signal<number | null>(null);
  readonly period    = signal<'MONTHLY' | 'YEARLY'>('MONTHLY');
  readonly workingDays = signal<number | null>(22);

  // ── Référentiels du pays ──────────────────────────────────────────────────
  readonly ps          = signal<ParameterSetDto | null>(null);
  readonly psMissing   = signal(false);
  private readonly grades      = signal<RefDataItemDto[]>([]);
  private readonly disciplines = signal<RefDataItemDto[]>([]);
  private readonly contractLabels = signal<HrContractType[]>([]);

  /** Contrats que le jeu de paramètres actif sait chiffrer. */
  private readonly contractTypes = computed(() =>
    [...new Set((this.ps()?.socialChargeRates ?? []).map(r => r.contractType))].sort());

  // ── Options des composants de la lib ──────────────────────────────────────
  readonly paysOptions = computed((): SelectOption[] =>
    this.paysList().map(p => ({ value: String(p.id), label: `${this.paysNames.name(p.id, p.frenchLabel)} (${p.isoCode})` })));
  readonly paysSelection = computed(() => this.paysId() != null ? [String(this.paysId())] : []);
  readonly gradeOptions = computed((): SelectOption[] =>
    this.grades().map(g => ({ value: g.code, label: this.refLabel(g) })));
  readonly disciplineOptions = computed((): SelectOption[] =>
    this.disciplines().map(d => ({ value: d.code, label: this.refLabel(d) })));
  readonly contractOptions = computed((): SelectOption[] =>
    this.contractTypes().map(c => ({ value: c, label: this.contractLabel(c) })));
  readonly modeOptions = computed((): RadioOption[] => [
    { value: 'NET_TO_BRUT', label: this.t('PAYROLL.SIMULATOR.MODE.NET_TO_BRUT'),        hint: this.t('PAYROLL.SIMULATOR.MODE.NET_TO_BRUT_HINT') },
    { value: 'BRUT_TO_NET', label: this.t('PAYROLL.SIMULATOR.MODE.BRUT_TO_NET_OPTION'), hint: this.t('PAYROLL.SIMULATOR.MODE.BRUT_TO_NET_HINT') },
  ]);
  readonly periodOptions = computed((): RadioOption[] => [
    { value: 'MONTHLY', label: this.t('PAYROLL.SIMULATOR.PERIOD.MONTHLY') },
    { value: 'YEARLY',  label: this.t('PAYROLL.SIMULATOR.PERIOD.YEARLY'), hint: this.t('PAYROLL.SIMULATOR.PERIOD.YEARLY_HINT') },
  ]);
  /** « mensuel » / « annuel », accolé au libellé du montant (comme l'ancienne page). */
  readonly periodAdjective = computed(() =>
    this.t(`PAYROLL.SIMULATOR.PERIOD.${this.period() === 'MONTHLY' ? 'MONTHLY_ADJ' : 'YEARLY_ADJ'}`));

  readonly currency = computed(() =>
    this.result()?.localCurrency ?? this.paysList().find(p => p.id === this.paysId())?.devise ?? '');

  // ── Résultat ──────────────────────────────────────────────────────────────
  readonly result    = signal<SimulationResultDto | null>(null);
  readonly computing = signal(false);
  readonly error     = signal<string | null>(null);
  readonly saving    = signal(false);

  private readonly request = computed((): SimulationRequest | null => {
    const paysId = this.paysId();
    const amount = this.amount();
    if (paysId == null || this.ps() == null || amount == null || !(amount > 0)) return null;
    const net = this.mode() === 'NET_TO_BRUT';
    // Montant annuel saisi : le moteur calcule un mois (comme l'ancienne page).
    const monthly = this.period() === 'YEARLY' ? amount / 12 : amount;
    return {
      paysId,
      mode: this.mode(),
      inputNet:   net ? monthly : undefined,
      inputGross: net ? undefined : monthly,
      joursTravailes: this.workingDays() ?? 22,
      profileUserId: null,
      contractType: this.contractType() || undefined,
      isMarried: this.married(),
      children:  this.children(),
      candidateLabel: this.candidateLabel().trim() || undefined,
      poste:      this.poste().trim() || undefined,
      grade:      this.grade() || undefined,
      discipline: this.discipline() || undefined,
    };
  });

  /** Ce qui empêche d'enregistrer (le calcul, lui, tourne dès qu'il y a un montant). */
  readonly saveBlocking = computed((): string | null => {
    if (!this.result()) return null;
    if (!this.candidateLabel().trim()) return this.t('PAYROLL.SIMULATOR.BLOCKING.NO_CANDIDATE_LABEL');
    if (!this.poste().trim())          return this.t('PAYROLL.SIMULATOR.BLOCKING.NO_POSTE');
    return null;
  });
  readonly canSave = computed(() => !!this.result() && !this.computing() && !this.saving() && !this.saveBlocking());

  private readonly run$ = new Subject<SimulationRequest | null>();

  /** Toute modification de la saisie relance le calcul (après une courte pause de frappe). */
  private readonly follow = effect(() => {
    const req = this.request();
    untracked(() => this.run$.next(req));
  });

  ngOnInit(): void {
    this.run$.pipe(
      debounceTime(350),
      tap(req => { if (!req) { this.result.set(null); this.error.set(null); } }),
      switchMap(req => {
        if (!req) return of(null);
        this.computing.set(true);
        return this.api.previewIndividualSimulation(req).pipe(
          map(r => ({ r, err: null as string | null })),
          catchError(err => of({ r: null, err: this.errorText(err) })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(out => {
      this.computing.set(false);
      if (!out) return;
      this.result.set(out.r);
      this.error.set(out.err);
    });

    this.api.listPayrollPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(list => {
      this.paysList.set(list);
      const header = Number((this.headerPays() ?? '').split(',')[0]);
      const pick = list.find(p => p.id === header) ?? list[0];
      if (pick) this.setPays(String(pick.id));
    });
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  setPays(raw: string | undefined): void {
    const id = Number(raw) || null;
    if (id === this.paysId()) return;
    this.paysId.set(id);
    this.ps.set(null); this.psMissing.set(false);
    this.grade.set(''); this.discipline.set(''); this.contractType.set('');
    this.grades.set([]); this.disciplines.set([]);
    if (id == null) return;
    forkJoin({
      ps: this.api.getActiveParameterSet(id).pipe(catchError(() => of(null))),
      grades: this.hrRef.listGrades(id).pipe(catchError(() => of([] as RefDataItemDto[]))),
      disciplines: this.hrRef.listDisciplines(id).pipe(catchError(() => of([] as RefDataItemDto[]))),
      contracts: this.hrProfiles.getContractTypes(id).pipe(catchError(() => of([] as HrContractType[]))),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({ ps, grades, disciplines, contracts }) => {
      if (this.paysId() !== id) return;
      this.ps.set(ps);
      this.psMissing.set(!ps);
      this.grades.set(grades.filter(g => g.isActive !== false));
      this.disciplines.set(disciplines.filter(d => d.isActive !== false));
      this.contractLabels.set(contracts);
      const types = this.contractTypes();
      this.contractType.set(types.includes('CDI') ? 'CDI' : types[0] ?? '');
    });
  }

  /** `daf-form-field` rend string | number | null : un champ texte garde une chaîne. */
  text(v: string | number | null): string { return v == null ? '' : String(v); }

  setAmount(v: string | number | null): void {
    const n = v == null || v === '' ? null : Number(v);
    this.amount.set(n == null || Number.isNaN(n) || n < 0 ? null : n);
  }

  setWorkingDays(v: string | number | null): void {
    const n = v == null || v === '' ? null : Math.round(Number(v));
    this.workingDays.set(n == null || Number.isNaN(n) ? null : Math.min(31, Math.max(1, n)));
  }

  setChildren(v: string | number | null): void {
    const n = v == null || v === '' ? 0 : Math.round(Number(v));
    this.children.set(Number.isNaN(n) ? 0 : Math.min(20, Math.max(0, n)));
  }

  /** Champs chiffrés : pas de signe ni d'exposant (les flèches ↑ / ↓ sont bloquées partout dans
   *  les pop-ups payroll, voir shared/number-arrow-keys). */
  blockSign(e: KeyboardEvent): void {
    if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') e.preventDefault();
  }

  save(): void {
    const req = this.request();
    if (!req || !this.canSave()) return;
    this.saving.set(true);
    // Enregistrée d'emblée (pas de brouillon) : elle entre tout de suite dans l'historique.
    this.api.runIndividualSimulation(req, null, false).subscribe({
      next: res => {
        this.saving.set(false);
        this.notify.success(this.t('PAYROLL.SIMULATION_SAVE.SAVED'));
        this.savedResult = res;
        if (this.confirmRef) this.confirmRef.close();
        else if (this.modalRef) this.modalRef.close();
        else this.end();
      },
      error: () => {
        this.saving.set(false);
        this.notify.error(this.t('PAYROLL.SIMULATION_SAVE.SAVE_ERROR'));
      },
    });
  }

  // ── Affichage ─────────────────────────────────────────────────────────────
  private refLabel(r: RefDataItemDto): string {
    return (this.isEn() ? r.labelEn : null) || r.labelFr || r.code;
  }

  private contractLabel(code: string): string {
    const c = this.contractLabels().find(x => x.code === code);
    return (c && ((this.isEn() ? c.labelEn : c.labelFr) || c.labelFr)) || code;
  }

  /** Retenues autres que cotisations et IRPP (CSS, avantages en nature…), pour que la cascade tombe juste. */
  otherDeductions(r: SimulationResultDto): number | null {
    const o = (r.gross ?? 0) - (r.employeeCharges ?? 0) - (r.irppAmount ?? 0) - (r.inputNet ?? 0);
    return Math.abs(o) >= 0.005 ? o : null;
  }

  abs(v: number): number { return Math.abs(v); }

  fmt(v: number | null | undefined, dec = 3): string {
    if (v == null || Number.isNaN(v)) return '—';
    return new Intl.NumberFormat(this.isEn() ? 'en-US' : 'fr-FR',
      { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
  }

  pct(part: number | null | undefined, whole: number | null | undefined): string {
    if (part == null || !whole) return '—';
    return `${this.fmt((part / whole) * 100, 2)} %`;
  }

  private errorText(err: unknown): string {
    const e = (err as { error?: { detail?: string; message?: string } })?.error;
    return e?.detail ?? e?.message ?? this.t('PAYROLL.CALC.ERROR');
  }

  private isEn(): boolean { return (this.translate.currentLang() ?? 'fr').startsWith('en'); }

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }
}

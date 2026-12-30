import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, forkJoin, of } from 'rxjs';
import {
  ButtonComponent,
  FormFieldComponent,
  RadioGroupComponent,
  SelectComponent,
  TabsComponent,
  type TabItem,
  type RadioOption,
  type SelectOption,
} from '@khalilrebhiitec/daf360';
import { BodyPortalDirective } from '../body-portal.directive';
import { SelectDropDownDirective } from '../select-drop-down.directive';
import {
  PayrollApiService,
  type CohortAggregateResponse,
  type CohortMessage,
  type EmployeeWhatIfResponse,
  type PaysDto,
} from '../../core/payroll-api.service';
import { HrRefApiService, type RefDataItemDto } from '../../core/hr-ref-api.service';
import { HrProfileService, type EmployeeListItem, type HrContractType } from '../../core/hr-profile.service';
import { injectHeaderPays } from '../../core/header-pays';
import { PaysNamesService } from '../../core/pays-names.service';
import { NotificationService } from '../../core/notification.service';
import { UserStore } from '../../core/user.store';
import { CohortHistoryService, type CohortHistoryEntry } from '../../modules/cohort/cohort-history.service';

type Scope = 'GROUP' | 'EMPLOYEE';

/**
 * Pop-up « Nouvelle simulation › Cohorte » — même calculatrice que l'individuelle : le
 * périmètre et la révision à gauche, l'impact sur la masse salariale à droite. Le calcul
 * porte sur tout un groupe (lourd, et inscrit au journal d'activité) : il part sur
 * « Calculer », pas à chaque frappe. « Enregistrer » range la simulation dans l'historique
 * (serveur), « Ne pas enregistrer » ferme sans rien garder.
 */
@Component({
  selector: 'app-cohort-calculator-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, BodyPortalDirective, ButtonComponent, FormFieldComponent,
            RadioGroupComponent, SelectComponent, SelectDropDownDirective, TabsComponent],
  styleUrl: './calculator.scss',
  template: `
<div class="calc-backdrop" appBodyPortal (click)="onBackdrop($event)" (keydown.escape)="close()">
  <div class="calc-dialog" role="dialog" aria-modal="true" [attr.aria-label]="'PAYROLL.CALC.COH.TITLE' | translate">
    <button type="button" class="calc-close" (click)="close()" [attr.aria-label]="'PAYROLL.CALC.CLOSE' | translate">
      <span class="material-symbols-outlined">close</span>
    </button>

    <!-- ══ Paramètres (composants de la lib) ════════════════════════════════ -->
    <section class="calc-form">
      <div class="calc-title">
        <span class="calc-title__icon"><span class="material-symbols-outlined">groups</span></span>
        <div>
          <h2>{{ 'PAYROLL.CALC.COH.TITLE' | translate }}</h2>
          <p>{{ 'PAYROLL.CALC.COH.SUBTITLE' | translate }}</p>
        </div>
      </div>

      <daf-select
        [options]="paysOptions()"
        [config]="{ label: 'PAYROLL.CALC.PAYS' | translate, searchable: true, required: true }"
        [selected]="paysId() != null ? [paysId() + ''] : []"
        (selectedChange)="setPays($event[0])" />

      @if (canSeeIndividuals()) {
        <daf-radio-group
          [options]="scopeOptions()"
          [config]="{ label: 'PAYROLL.COHORT.SCOPE_LABEL' | translate, layout: 'horizontal' }"
          [selected]="scope()"
          (selectedChange)="setScope($any($event))" />
      }

      @if (scope() === 'GROUP') {
        <!-- Choix multiples, comme /payroll/cohort/new : rien de coché = tous. -->
        <div class="calc-row">
          <daf-select dropDown
            [options]="gradeOptions()"
            [config]="{ label: 'PAYROLL.COHORT.GRADE_LABEL' | translate, placeholder: 'PAYROLL.COHORT.ALL' | translate,
                        multiple: true, searchable: true, fullWidth: true, disabled: !paysId() }"
            [selected]="codesOf(grade())"
            (selectedChange)="edit(grade, joinCodes($event))" />
          <daf-select dropDown
            [options]="disciplineOptions()"
            [config]="{ label: 'PAYROLL.COHORT.DISCIPLINE_LABEL' | translate, placeholder: 'PAYROLL.COHORT.ALL' | translate,
                        multiple: true, searchable: true, fullWidth: true, disabled: !paysId() }"
            [selected]="codesOf(discipline())"
            (selectedChange)="edit(discipline, joinCodes($event))" />
        </div>
        <daf-select dropDown
          [options]="contractOptions()"
          [config]="{ label: 'PAYROLL.COHORT.CONTRACT_TYPE_LABEL' | translate, placeholder: 'PAYROLL.COHORT.ALL' | translate,
                      multiple: true, fullWidth: true, disabled: !paysId(), hint: 'PAYROLL.COHORT.FILTERS_HINT' | translate }"
          [selected]="codesOf(contractType())"
          (selectedChange)="edit(contractType, joinCodes($event))" />
      } @else {
        <daf-select
          [options]="employeeOptions()"
          [config]="{ label: 'PAYROLL.COHORT.EMPLOYEE_LABEL' | translate, placeholder: 'PAYROLL.COHORT.EMPLOYEE_PLACEHOLDER' | translate,
                      searchable: true, fullWidth: true, required: true, triggerIcon: 'badge', disabled: !paysId() }"
          [selected]="employeeId() != null ? [employeeId() + ''] : []"
          (selectedChange)="setEmployee($event[0])" />
      }

      <!-- Modification : mêmes champs que l'étape 2 de /payroll/cohort/new. -->
      <div class="calc-row">
        <div>
          <span class="calc-label">{{ 'PAYROLL.COHORT.CHANGE_TYPE_LABEL' | translate }}</span>
          <daf-tabs
            variant="pill"
            [tabs]="changeTypeTabs()"
            [active]="changeType()"
            (activeChange)="setChangeType($event)"
            [tabsLabel]="'PAYROLL.COHORT.CHANGE_TYPE_LABEL' | translate"
            idPrefix="calc-change-type" />
        </div>
        <daf-radio-group
          [options]="baseOptions()"
          [config]="{ label: 'PAYROLL.COHORT.BASE_LABEL' | translate, layout: 'horizontal' }"
          [selected]="salaryBase()"
          (selectedChange)="edit(salaryBase, $any($event))" />
      </div>

      <daf-form-field class="calc-no-spinner"
        [options]="{ label: (changeType() === 'PERCENT' ? 'PAYROLL.COHORT.VALUE_PCT_LABEL' : 'PAYROLL.COHORT.VALUE_AMOUNT_LABEL') | translate,
                     type: 'number', fullWidth: true, placeholder: 'PAYROLL.COHORT.MODIFIER_VALUE_PLACEHOLDER' | translate }"
        [value]="isFinite(changeValue()) ? changeValue() : null"
        (valueChange)="setValue($event)" />

      <p class="calc-hint">
        <span class="material-symbols-outlined">info</span>
        <span>{{ changeHint() }}</span>
      </p>

      <div class="calc-note">
        <strong>{{ 'PAYROLL.CALC.COH.NOTE_TITLE' | translate }}</strong>
        <p>{{ 'PAYROLL.CALC.COH.NOTE_TEXT' | translate }}</p>
      </div>
    </section>

    <!-- ══ Résultat ═════════════════════════════════════════════════════════ -->
    <section class="calc-result" aria-live="polite">
      <div class="calc-head">
        <span class="calc-head__icon"><span class="material-symbols-outlined">monitoring</span></span>
        <p>{{ 'PAYROLL.CALC.COH.PANEL' | translate }}</p>
        @if (computing()) { <span class="calc-busy"><i></i>{{ 'PAYROLL.CALC.COMPUTING' | translate }}</span> }
      </div>
      <div class="calc-body">

      @if (group(); as r) {
        <div class="calc-hero">
          <p class="calc-hero__label">{{ 'PAYROLL.CALC.COH.HERO' | translate }}</p>
          <p class="calc-hero__value" [class.is-red]="(r.deltaMonthly ?? 0) > 0">{{ signed(r.deltaMonthly) }}</p>
          <p class="calc-hero__unit">{{ r.localCurrency }} / {{ 'PAYROLL.CALC.MONTH' | translate }}
            @if (r.deltaPct != null) { · {{ signedPct(r.deltaPct) }} }</p>
        </div>
        <div class="calc-lines">
          <div class="calc-line is-strong"><span>{{ 'PAYROLL.CALC.COH.L_HEADCOUNT' | translate }}</span>
            <b>{{ r.headcount }}@if (r.matched != null && r.matched !== r.headcount) { / {{ r.matched }} }</b></div>
          <div class="calc-line"><span>{{ 'PAYROLL.CALC.COH.L_CURRENT' | translate }}</span><b>{{ fmt(r.currentMonthlyCost) }}</b></div>
          <div class="calc-line"><span>{{ 'PAYROLL.CALC.COH.L_PROJECTED' | translate }}</span><b>{{ fmt(r.projectedMonthlyCost) }}</b></div>
          @if (r.avgNetBefore != null) {
            <div class="calc-line is-sub"><span>{{ 'PAYROLL.CALC.COH.L_AVG_NET' | translate }}</span><b>{{ fmt(r.avgNetBefore) }} → {{ fmt(r.avgNetAfter) }}</b></div>
          }
          @if (r.avgGrossBefore != null) {
            <div class="calc-line is-sub"><span>{{ 'PAYROLL.CALC.COH.L_AVG_GROSS' | translate }}</span><b>{{ fmt(r.avgGrossBefore) }} → {{ fmt(r.avgGrossAfter) }}</b></div>
          }
          <div class="calc-line is-total"><span>{{ 'PAYROLL.CALC.COH.L_ANNUAL' | translate }}</span><b>{{ signed(r.deltaAnnual) }}</b></div>
        </div>
        @if (r.currentMonthlyCostEur != null) {
          <div class="calc-cost">
            <div class="calc-cost__head">
              <span>{{ 'PAYROLL.CALC.COH.EUR' | translate }}</span>
              <b>{{ fmt(r.currentMonthlyCostEur, 2) }} → {{ fmt(r.projectedMonthlyCostEur, 2) }} €</b>
            </div>
          </div>
        }
      } @else if (single(); as r) {
        <div class="calc-hero">
          <p class="calc-hero__label">{{ 'PAYROLL.CALC.COH.HERO' | translate }}</p>
          <p class="calc-hero__value" [class.is-red]="r.employee.deltaLoadedCost > 0">{{ signed(r.employee.deltaLoadedCost) }}</p>
          <p class="calc-hero__unit">{{ r.localCurrency }} / {{ 'PAYROLL.CALC.MONTH' | translate }}
            @if (r.employee.deltaLoadedCostPct != null) { · {{ signedPct(r.employee.deltaLoadedCostPct) }} }</p>
        </div>
        <div class="calc-lines">
          <div class="calc-line"><span>{{ 'PAYROLL.CALC.IND.L_NET' | translate }}</span><b>{{ fmt(r.employee.current.netInHand) }} → {{ fmt(r.employee.projected.netInHand) }}</b></div>
          <div class="calc-line"><span>{{ 'PAYROLL.CALC.IND.L_GROSS' | translate }}</span><b>{{ fmt(r.employee.current.gross) }} → {{ fmt(r.employee.projected.gross) }}</b></div>
          <div class="calc-line is-sub"><span>{{ 'PAYROLL.CALC.IND.L_IRPP' | translate }}</span><b>{{ fmt(r.employee.current.irppAmount) }} → {{ fmt(r.employee.projected.irppAmount) }}</b></div>
          <div class="calc-line is-total"><span>{{ 'PAYROLL.CALC.IND.EMPLOYER_COST' | translate }}</span><b>{{ fmt(r.employee.projected.loadedCost) }}</b></div>
        </div>
        <div class="calc-tiles">
          <div class="calc-tile"><span>{{ 'PAYROLL.CALC.COH.T_NET' | translate }}</span><b>{{ signed(r.employee.deltaNet) }}</b></div>
          <div class="calc-tile is-amber"><span>{{ 'PAYROLL.CALC.COH.T_GROSS' | translate }}</span><b>{{ signed(r.employee.deltaGross) }}</b></div>
          <div class="calc-tile is-green"><span>{{ 'PAYROLL.CALC.COH.T_COST' | translate }}</span><b>{{ signed(r.employee.deltaLoadedCost) }}</b></div>
        </div>
      } @else if (error()) {
        <div class="calc-empty"><span class="material-symbols-outlined">error</span><p>{{ error() }}</p></div>
      } @else {
        <div class="calc-empty">
          <span class="material-symbols-outlined">groups</span>
          <p>{{ 'PAYROLL.CALC.COH.EMPTY' | translate }}</p>
        </div>
      }

      @if (messages().length) {
        <div class="calc-msgs">
          @for (m of messages(); track $index) {
            <div class="calc-msg" [class.is-error]="m.level === 'ERROR'">
              <span class="material-symbols-outlined">{{ m.level === 'ERROR' ? 'error' : 'info' }}</span>{{ m.text }}
            </div>
          }
        </div>
      }

      <div class="calc-actions">
        <div class="calc-span">
          <daf-button
            [options]="{ variant: 'primary', fullWidth: true, iconStart: 'play_arrow', disabled: !canCompute(), loading: computing(),
                         label: ((stale() && hasResult() ? 'PAYROLL.CALC.COH.RECOMPUTE' : 'PAYROLL.CALC.COH.COMPUTE') | translate) }"
            (onClick)="compute()" />
        </div>
        <daf-button
          [options]="{ variant: 'secondary', fullWidth: true, iconStart: 'close', disabled: saving(),
                       label: ('PAYROLL.SIMULATION_SAVE.DISCARD' | translate) }"
          (onClick)="close()" />
        <daf-button
          [options]="{ variant: 'teal', fullWidth: true, iconStart: 'save', disabled: !canSave(), loading: saving(),
                       label: ((saving() ? 'PAYROLL.SIMULATION_SAVE.SAVING' : 'PAYROLL.SIMULATION_SAVE.SAVE') | translate) }"
          (onClick)="save()" />
      </div>
      </div>
    </section>
  </div>
</div>
  `,
})
export class CohortCalculatorDialogComponent implements OnInit {
  readonly closed = output<void>();
  readonly saved  = output<CohortHistoryEntry>();

  private readonly api        = inject(PayrollApiService);
  private readonly hrRef      = inject(HrRefApiService);
  private readonly hrProfiles = inject(HrProfileService);
  private readonly translate  = inject(TranslateService);
  private readonly paysNames  = inject(PaysNamesService);
  private readonly notify     = inject(NotificationService);
  private readonly userStore  = inject(UserStore);
  private readonly history    = inject(CohortHistoryService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly headerPays = injectHeaderPays();

  readonly canSeeIndividuals = computed(() => {
    this.userStore.permissions();
    return this.userStore.hasPermission('PAYROLL_VIEW_INDIVIDUAL');
  });

  // ── Saisie ────────────────────────────────────────────────────────────────
  readonly paysList     = signal<PaysDto[]>([]);
  readonly paysId       = signal<number | null>(null);
  readonly scope        = signal<Scope>('GROUP');
  readonly grade        = signal('');
  readonly discipline   = signal('');
  readonly contractType = signal('');
  readonly employeeId   = signal<number | null>(null);
  readonly changeType   = signal<'PERCENT' | 'AMOUNT'>('PERCENT');
  readonly changeValue  = signal<number>(5);
  readonly salaryBase   = signal<'NET' | 'GROSS'>('NET');

  readonly grades      = signal<RefDataItemDto[]>([]);
  readonly disciplines = signal<RefDataItemDto[]>([]);
  readonly contracts   = signal<HrContractType[]>([]);
  readonly employees   = signal<EmployeeListItem[]>([]);

  readonly isFinite = Number.isFinite;

  // ── Options des composants de la lib ──────────────────────────────────────
  readonly paysOptions = computed((): SelectOption[] =>
    this.paysList().map(p => ({ value: String(p.id), label: this.paysLabel(p) })));
  readonly gradeOptions = computed((): SelectOption[] =>
    this.grades().map(g => ({ value: g.code, label: `${this.refLabel(g)} (${g.code})` })));
  readonly disciplineOptions = computed((): SelectOption[] =>
    this.disciplines().map(d => ({ value: d.code, label: this.refLabel(d) })));
  readonly contractOptions = computed((): SelectOption[] =>
    this.contracts().map(c => ({ value: c.code, label: this.contractLabel(c) })));
  readonly employeeOptions = computed((): SelectOption[] =>
    this.employees().map(e => ({ value: String(e.userId), label: e.fullName + (e.employeeId ? ' · ' + e.employeeId : '') })));
  readonly scopeOptions = computed((): RadioOption[] => [
    { value: 'GROUP',    label: this.t('PAYROLL.COHORT.SCOPE_GROUP') },
    { value: 'EMPLOYEE', label: this.t('PAYROLL.COHORT.SCOPE_EMPLOYEE') },
  ]);
  /** Pourcentage / Montant en daf-tabs « pill », comme l'ancienne page. */
  readonly changeTypeTabs = computed((): TabItem[] => [
    { id: 'PERCENT', label: this.t('PAYROLL.COHORT.CHANGE_PERCENT') },
    { id: 'AMOUNT',  label: this.t('PAYROLL.COHORT.CHANGE_AMOUNT') },
  ]);
  readonly baseOptions = computed((): RadioOption[] => [
    { value: 'NET',   label: this.t('PAYROLL.COHORT.BASE_NET'),          hint: this.t('PAYROLL.COHORT.BASE_NET_HINT') },
    { value: 'GROSS', label: this.t('PAYROLL.COHORT.BASE_GROSS_OPTION'), hint: this.t('PAYROLL.COHORT.BASE_GROSS_HINT') },
  ]);
  /** « +5 % du salaire net actuel » : ce qui est appliqué, et à quoi. */
  readonly changeHint = computed(() => {
    const v = Number.isFinite(this.changeValue()) ? this.changeValue() : 0;
    const sign = v > 0 ? '+' : v < 0 ? '−' : '';
    const abs = Math.abs(v);
    const base = this.t(this.salaryBase() === 'NET' ? 'PAYROLL.COHORT.BASE_NET_OF' : 'PAYROLL.COHORT.BASE_GROSS_OF');
    const amount = this.changeType() === 'PERCENT'
      ? `${sign}${this.fmt(abs, 2)} %`
      : `${sign}${this.fmt(abs, 2)} ${this.currency()}`.trim();
    return this.t(this.changeType() === 'PERCENT' ? 'PAYROLL.COHORT.HINT_PERCENT' : 'PAYROLL.COHORT.HINT_AMOUNT', { amount, base });
  });
  readonly currency = computed(() => this.paysList().find(p => p.id === this.paysId())?.devise ?? '');

  // ── Résultat ──────────────────────────────────────────────────────────────
  readonly group     = signal<CohortAggregateResponse | null>(null);
  readonly single    = signal<EmployeeWhatIfResponse | null>(null);
  readonly computing = signal(false);
  readonly saving    = signal(false);
  readonly error     = signal<string | null>(null);
  /** La saisie a changé depuis le dernier calcul : le résultat affiché ne lui correspond plus. */
  readonly stale     = signal(false);
  private ref: string | null = null;

  readonly hasResult = computed(() => !!this.group() || !!this.single());
  readonly messages = computed((): CohortMessage[] =>
    (this.single()?.messages ?? this.group()?.messages ?? [])
      .filter(m => m.code !== 'BENEFITS_NONE_SELECTED' && m.level !== 'INFO'));

  readonly canCompute = computed(() =>
    this.paysId() != null && !this.computing() && !this.saving()
    && Number.isFinite(this.changeValue())
    && (this.scope() === 'GROUP' || this.employeeId() != null));
  readonly canSave = computed(() => this.hasResult() && !this.stale() && !this.computing() && !this.saving());

  ngOnInit(): void {
    this.api.listPayrollPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(list => {
      this.paysList.set(list);
      const header = Number((this.headerPays() ?? '').split(',')[0]);
      const pick = list.find(p => p.id === header) ?? list[0];
      if (pick) this.setPays(String(pick.id));
    });
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  /** Toute modification rend le résultat affiché périmé (« Recalculer »). */
  edit<T>(sig: { set(v: T): void }, value: T): void {
    sig.set(value);
    this.stale.set(true);
  }

  setPays(raw: string | undefined): void {
    const id = Number(raw) || null;
    if (id === this.paysId()) return;
    this.paysId.set(id);
    this.grade.set(''); this.discipline.set(''); this.contractType.set(''); this.employeeId.set(null);
    this.grades.set([]); this.disciplines.set([]); this.contracts.set([]); this.employees.set([]);
    this.clearResult();
    if (id == null) return;
    forkJoin({
      grades: this.hrRef.listGrades(id).pipe(catchError(() => of([] as RefDataItemDto[]))),
      disciplines: this.hrRef.listDisciplines(id).pipe(catchError(() => of([] as RefDataItemDto[]))),
      contracts: this.hrProfiles.getContractTypes(id).pipe(catchError(() => of([] as HrContractType[]))),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({ grades, disciplines, contracts }) => {
      if (this.paysId() !== id) return;
      this.grades.set(grades.filter(g => g.isActive !== false));
      this.disciplines.set(disciplines.filter(d => d.isActive !== false));
      this.contracts.set(contracts);
    });
    if (this.canSeeIndividuals()) {
      this.hrProfiles.listEmployees({ paysId: id, page: 0, size: 1000, sort: 'fullName,asc' })
        .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
        .subscribe(p => { if (this.paysId() === id) this.employees.set(p?.content ?? []); });
    }
  }

  setChangeType(id: string): void {
    if (id === 'PERCENT' || id === 'AMOUNT') this.edit(this.changeType, id);
  }

  /** Choix multiples : codes triés, séparés par des virgules (« '' » = tous), le format de l'API. */
  codesOf(v: string | null | undefined): string[] {
    return (v ?? '').split(',').map(c => c.trim()).filter(Boolean);
  }
  joinCodes(codes: string[]): string {
    return [...new Set(codes.map(c => c.trim()).filter(Boolean))].sort().join(',');
  }

  setScope(s: Scope): void {
    if (this.scope() === s) return;
    this.scope.set(s === 'EMPLOYEE' && this.canSeeIndividuals() ? 'EMPLOYEE' : 'GROUP');
    this.clearResult();
  }

  setEmployee(raw: string | undefined): void { this.edit(this.employeeId, raw ? Number(raw) : null); }

  setValue(raw: string | number | null): void {
    const v = raw == null || raw === '' ? NaN : Number(raw);
    this.edit(this.changeValue, v);
  }

  compute(): void {
    const paysId = this.paysId();
    if (paysId == null || !this.canCompute()) return;
    this.computing.set(true);
    this.error.set(null);
    this.ref = this.newRef();
    const done = () => { this.computing.set(false); this.stale.set(false); };
    const fail = (err: unknown) => {
      const e = (err as { error?: { detail?: string; message?: string } })?.error;
      this.group.set(null); this.single.set(null);
      this.error.set(e?.detail ?? e?.message ?? this.t('PAYROLL.CALC.ERROR'));
      done();
    };
    if (this.scope() === 'EMPLOYEE') {
      this.api.runEmployeeWhatIf({
        paysId, profileUserId: this.employeeId()!,
        modifierType: this.changeType(), modifierValue: this.changeValue(), salaryBase: this.salaryBase(),
      }, this.ref).subscribe({ next: r => { this.group.set(null); this.single.set(r); done(); }, error: fail });
      return;
    }
    this.api.runCohortAggregate({
      paysId,
      grade: this.grade() || null, discipline: this.discipline() || null, contractType: this.contractType() || null,
      modifierType: this.changeType(), modifierValue: this.changeValue(), salaryBase: this.salaryBase(),
      includeEmployees: this.canSeeIndividuals(),
    }, this.ref).subscribe({ next: r => { this.single.set(null); this.group.set(r); done(); }, error: fail });
  }

  save(): void {
    const paysId = this.paysId();
    if (paysId == null || !this.canSave()) return;
    this.saving.set(true);
    this.history.saveNew({
      paysId,
      scopeMode: this.scope(), scopeLabel: this.scopeLabel(),
      grade: this.grade(), discipline: this.discipline(), contractType: this.contractType(),
      employeeId: this.scope() === 'EMPLOYEE' ? this.employeeId() : null,
      changeType: this.changeType(), changeValue: this.changeValue(), salaryBase: this.salaryBase(),
      result: this.group(), employeeResult: this.single(),
      activityRef: this.ref ?? undefined,
    }).subscribe({
      next: entry => {
        this.saving.set(false);
        this.notify.success(this.t('PAYROLL.SIMULATION_SAVE.SAVED'));
        this.saved.emit(entry);
      },
      error: () => {
        this.saving.set(false);
        this.notify.error(this.t('PAYROLL.SIMULATION_SAVE.SAVE_ERROR'));
      },
    });
  }

  close(): void { if (!this.saving()) this.closed.emit(); }

  onBackdrop(e: MouseEvent): void { if (e.target === e.currentTarget) this.close(); }

  // ── Affichage ─────────────────────────────────────────────────────────────
  /** Libellé du périmètre gardé avec la simulation (cartes de l'historique). */
  private scopeLabel(): string {
    if (this.scope() === 'EMPLOYEE') {
      return this.employees().find(e => e.userId === this.employeeId())?.fullName ?? this.t('PAYROLL.COHORT.SCOPE_EMPLOYEE');
    }
    const disc = this.codesOf(this.discipline())
      .map(code => { const d = this.disciplines().find(x => x.code === code); return d ? this.refLabel(d) : code; }).join(', ');
    const parts = [this.codesOf(this.grade()).join(', ') || null, disc || null,
                   this.codesOf(this.contractType()).join(', ') || null].filter(Boolean);
    return parts.length ? parts.join(' · ') : this.t('PAYROLL.COHORT.GROUP_ALL');
  }

  private paysLabel(p: PaysDto): string { return `${this.paysNames.name(p.id, p.frenchLabel)} (${p.isoCode})`; }
  refLabel(r: RefDataItemDto): string { return (this.isEn() ? r.labelEn : null) || r.labelFr || r.code; }
  contractLabel(c: HrContractType): string { return (this.isEn() ? c.labelEn : c.labelFr) || c.labelFr || c.code; }

  fmt(v: number | null | undefined, dec = 3): string {
    if (v == null || Number.isNaN(v)) return '—';
    return new Intl.NumberFormat(this.isEn() ? 'en-US' : 'fr-FR',
      { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);
  }
  signed(v: number | null | undefined): string {
    if (v == null) return '—';
    return `${v > 0 ? '+' : ''}${this.fmt(v)}`;
  }
  signedPct(v: number): string { return `${v > 0 ? '+' : ''}${this.fmt(v, 2)} %`; }

  private clearResult(): void {
    this.group.set(null); this.single.set(null); this.error.set(null); this.stale.set(false);
  }

  private newRef(): string {
    const c = globalThis.crypto as Crypto | undefined;
    return c?.randomUUID ? c.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  private isEn(): boolean { return (this.translate.currentLang() ?? 'fr').startsWith('en'); }

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }
}

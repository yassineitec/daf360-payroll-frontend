import { ChangeDetectionStrategy, Component, OnInit, TemplateRef, computed, inject, signal, viewChild, untracked, input } from '@angular/core';
import { catchError, of } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, ModalService, SearchToolbarComponent, SelectComponent,
  type ActionMenuItem, type BadgeCell, type FilterField, type FilterResult, type ModalRef, type SearchToolbarFilterConfig, type SelectOption,
  type TableColumn, type TableConfig, type TableRow,
} from '@khalilrebhiitec/daf360';
import { PayrollApiService, type PaysDto } from '../../../core/payroll-api.service';
import { SalaryAdvancesService, type AdvancePolicy } from '../../salary-advances/salary-advances.service';
import { pickValue } from '../../../shared/filter-utils';
import { delegatedSort, tableTools } from '../../../shared/table-tools';
import { ADMIN_SECTION_STYLES, AdminSectionHeaderComponent } from './admin-section-header.component';
import {
  AdminModalFooterComponent, AdminPager, AdminSpinnerComponent, AdminTableFooterComponent,
} from './admin-section-kit';
import { rememberAdminState } from './admin-section-state';
import { PaysNamesService } from '../../../core/pays-names.service';

import { flagDataUri } from '../../../shared/country-flags';
import { ConfigHistoryComponent } from '../../../shared/history/config-history.component';
const CURRENCIES = ['TND', 'EGP', 'EUR', 'USD'];

/**
 * Section « Règles des avances » de l'administration paie (/payroll/admin) : par
 * pays, la durée maximale de remboursement, l'ancienneté minimale, l'ouverture, le seuil
 * au-delà duquel un directeur valide avant le DAF et l'obligation du contrat signé avant
 * versement (V39). Mêmes
 * endpoints (`GET/PUT /salary-advances/policies`), mêmes libellés et même pop-up que
 * l'onglet « Règles » de /payroll/salary-advances — ici rangés avec le reste du paramétrage.
 */
@Component({
  selector: 'app-advance-rules-admin',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslatePipe, AdminModalFooterComponent, AdminSectionHeaderComponent, AdminSpinnerComponent,
    AdminTableFooterComponent, ActionMenuComponent, ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, SearchToolbarComponent,
    SelectComponent, ConfigHistoryComponent,
  ],
  // Comme une section de /rh/admin : en-tête (titre, aide, bouton vert « Ajouter » à
  // droite), bandeau blanc recherche + filtre pleine largeur, puis le tableau — modifier
  // une règle : action de ligne.
  template: `
    <div class="admin-section">
      <app-admin-section-header
        [title]="'PAYROLL.ADMIN_HOME.CARDS.ADVANCE_RULES' | translate"
        [subtitle]="'PAYROLL.SALARY_ADVANCES.RULES.HINT' | translate">
        @if (freePaysOptions().length) {
          <daf-button class="admin-desktop-only"
            [label]="'PAYROLL.SALARY_ADVANCES.RULES.ADD' | translate"
            variant="teal"
            [options]="{ iconStart: 'add' }"
            (onClick)="openPolicy(null)" />
          <daf-button class="admin-mobile-only"
            [title]="'PAYROLL.SALARY_ADVANCES.RULES.ADD' | translate"
            variant="teal"
            [options]="{ iconStart: 'add', size: 'sm' }"
            (onClick)="openPolicy(null)" />
        }
      </app-admin-section-header>

      <!-- Recherche + filtre sur toute la largeur, dans un bandeau blanc. -->
      <div class="admin-toolbar">
        <daf-search-toolbar
          [card]="false"
          [placeholder]="'PAYROLL.SALARY_ADVANCES.SEARCH_RULES' | translate"
          [value]="search()" [debounce]="200" (valueChange)="search.set($event)"
          [filterFields]="filterFields()"
          [filterConfig]="filterConfig()"
          (filterApply)="filters.set($event)"
          [table]="table() ?? null" />
      </div>

      <!-- Comme les sections RH : indicateur pendant le chargement, message centré si vide,
           sinon le tableau (5 lignes par page) + « N éléments » et la pagination. -->
      @if (loading()) {
        <app-admin-spinner />
      } @else if (loadError()) {
        <div class="admin-error-banner" role="alert">{{ 'PAYROLL.ADMIN_HOME.LOAD_ERROR' | translate }}</div>
      } @else if (!rows().length) {
        <div class="admin-empty">
          <p>{{ (scopedPolicies().length ? 'PAYROLL.ADMIN_HOME.NO_RESULT' : 'PAYROLL.SALARY_ADVANCES.EMPTY.RULES') | translate }}</p>
          @if (!scopedPolicies().length && freePaysOptions().length) {
            <daf-button [label]="'PAYROLL.SALARY_ADVANCES.RULES.ADD' | translate" variant="ghost" (onClick)="openPolicy(null)" />
          }
        </div>
      } @else {
        <div class="admin-table-scroll">
          <daf-data-table [columns]="columns()" [rows]="pager.rows()" [config]="tableConfig()"
            (sortChange)="pager.onSort($event)" (resetClick)="pager.onSort(null)">
            <!-- Actions de la ligne regroupées dans un menu (⋮) : Modifier, Activité, Fermer / Rouvrir. -->
            <ng-template dafCell="actions" let-row>
              <div class="flex justify-end">
                <daf-action-menu [items]="row['_menu']"
                  [config]="{ label: ('PAYROLL.SALARY_ADVANCES.RULES.ACTIONS' | translate) }"
                  (itemClick)="onRowMenu(row['_source'], $event.id)" />
              </div>
            </ng-template>
          </daf-data-table>
        </div>
        <app-admin-table-footer
          [total]="pager.total()" [page]="pager.current()" [totalPages]="pager.totalPages()"
          [unit]="'PAYROLL.ADMIN_HOME.COUNT.RULES' | translate"
          (pageChange)="pager.go($event)" />
      }
    </div>

    <ng-template #policyTpl>
      <!-- Aucune valeur négative : « - », « + » et l'exposant « e » ne se tapent pas. -->
      <div class="policy-form" (keydown)="blockSignKeys($event)">
        <div class="policy-form__grid">
          @if (isNew()) {
            <daf-select
              [options]="freePaysOptions()"
              [config]="{ label: ('PAYROLL.SALARY_ADVANCES.RULES.PAYS' | translate), required: true, searchable: true, disabled: singlePaysId() != null, error: fieldError('paysId') }"
              [selected]="form().paysId ? ['' + form().paysId] : []"
              (selectedChange)="selectPays($event[0])" />
          }
          <daf-select
            [options]="currencyOptions()"
            [config]="{ label: ('PAYROLL.SALARY_ADVANCES.RULES.CURRENCY' | translate), required: true, error: fieldError('currency') }"
            [selected]="[form().currency]"
            (selectedChange)="patch({ currency: $event[0] || form().currency })" />
          <daf-form-field
            [value]="form().maxInstallments"
            (valueChange)="patch({ maxInstallments: toNumber($event) })"
            [options]="{
              type: 'number', fullWidth: true, align: 'end', required: true,
              label: ('PAYROLL.SALARY_ADVANCES.RULES.MAX_MONTHS' | translate),
              hint: ('PAYROLL.SALARY_ADVANCES.RULES.MAX_MONTHS_HINT' | translate),
              error: fieldError('maxInstallments')
            }" />
          <daf-form-field
            [value]="form().minSeniorityMonths"
            (valueChange)="patch({ minSeniorityMonths: toNumber($event) })"
            [options]="{
              type: 'number', fullWidth: true, align: 'end', required: true,
              label: ('PAYROLL.SALARY_ADVANCES.RULES.SENIORITY' | translate),
              hint: ('PAYROLL.SALARY_ADVANCES.RULES.SENIORITY_HINT' | translate),
              error: fieldError('minSeniorityMonths')
            }" />
          <daf-select
            [options]="stateOptions()"
            [config]="{ label: ('PAYROLL.SALARY_ADVANCES.RULES.STATE' | translate), required: true }"
            [selected]="[form().isActive ? 'open' : 'closed']"
            (selectedChange)="patch({ isActive: $event[0] === 'open' })" />
          <daf-form-field
            [value]="form().directorThreshold"
            (valueChange)="patch({ directorThreshold: toNumber($event) })"
            [options]="{
              type: 'number', fullWidth: true, align: 'end',
              suffixText: form().currency,
              label: ('PAYROLL.SALARY_ADVANCES.RULES.THRESHOLD' | translate),
              hint: ('PAYROLL.SALARY_ADVANCES.RULES.THRESHOLD_HINT' | translate),
              error: fieldError('directorThreshold')
            }" />
          <daf-select
            [options]="contractOptions()"
            [config]="{ label: ('PAYROLL.SALARY_ADVANCES.RULES.CONTRACT' | translate), required: true }"
            [selected]="[form().requireSignedContract ? 'required' : 'optional']"
            (selectedChange)="patch({ requireSignedContract: $event[0] !== 'optional' })" />
          <daf-form-field
            [value]="form().maxDeductionPct"
            (valueChange)="patch({ maxDeductionPct: toNumber($event) })"
            [options]="{
              type: 'number', fullWidth: true, align: 'end',
              suffixText: '%',
              label: ('PAYROLL.SALARY_ADVANCES.RULES.MAX_DEDUCTION' | translate),
              hint: ('PAYROLL.SALARY_ADVANCES.RULES.MAX_DEDUCTION_HINT' | translate),
              error: fieldError('maxDeductionPct')
            }" />
        </div>
        @if (error()) {
          <div class="admin-error-banner" role="alert">{{ error() }}</div>
        }
        <app-admin-modal-footer
          [saveLabel]="'PAYROLL.SALARY_ADVANCES.RULES.SAVE' | translate"
          [cancelLabel]="'PAYROLL.SALARY_ADVANCES.CANCEL' | translate"
          [saving]="saving()"
          (save)="submit()"
          (cancel)="modalRef?.close()" />
      </div>
    </ng-template>

    <!-- Historique des règles d'avance d'un pays (payroll_config_history), ouvert par l'action de ligne. -->
    <ng-template #historyTpl>
      @if (historyPays(); as h) {
        <app-config-history mode="feed" [source]="{ kind: 'advance-policy', paysId: h.paysId, fileStem: 'regles_avance_' + h.name }" />
      }
    </ng-template>
  `,
  styles: [ADMIN_SECTION_STYLES, `
    .policy-form { display: flex; flex-direction: column; gap: 20px; }
    .policy-form__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
    /* Pas de flèches +/- sur les champs numériques de la pop-up. */
    .policy-form ::ng-deep input[type='number']::-webkit-outer-spin-button,
    .policy-form ::ng-deep input[type='number']::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .policy-form ::ng-deep input[type='number'] { appearance: textfield; -moz-appearance: textfield; }
  `],
})
export class AdvanceRulesAdminComponent implements OnInit {
  /** Le tableau (absent pendant le chargement / liste vide) — passé au `[table]` de la barre pour
   *  placer réinitialiser + choix des colonnes à droite de Filtres, au lieu d'au-dessus. */
  readonly table = viewChild(DataTableComponent);

  private readonly svc        = inject(SalaryAdvancesService);
  private readonly payrollApi = inject(PayrollApiService);
  private readonly modal      = inject(ModalService);
  private readonly translate  = inject(TranslateService);
  private readonly paysNames = inject(PaysNamesService);

  private readonly policyTpl = viewChild.required<TemplateRef<unknown>>('policyTpl');
  private readonly historyTpl = viewChild.required<TemplateRef<unknown>>('historyTpl');

  /** Le pays dont l'historique est ouvert. */
  readonly historyPays = signal<{ paysId: number; name: string } | null>(null);

  /** Historique des règles d'un pays : chaque modification, avant → après. */
  openHistory(p: AdvancePolicy): void {
    const name = this.paysName(p.paysId);
    this.historyPays.set({ paysId: p.paysId, name: name.replace(/[^\p{L}\p{N}]+/gu, '_') });
    this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: this.t('PAYROLL.CONFIG_HISTORY.RULES_TITLE'),
      subtitle: name,
      icon: 'history',
      body: this.historyTpl(),
      size: 'xl',
      buttons: [{ label: this.t('PAYROLL.SALARY_ADVANCES.CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }
  modalRef: ModalRef | null = null;

  readonly policies = signal<AdvancePolicy[]>([]);
  readonly pays     = signal<PaysDto[]>([]);
  /** Pays actifs de « Pays de paie » — `pays` garde tout le référentiel pour les libellés. */
  readonly payrollPays = signal<PaysDto[]>([]);
  readonly loading  = signal(true);
  /** Échec du chargement des règles : bandeau d'erreur plutôt qu'une liste vide trompeuse. */
  readonly loadError = signal(false);
  readonly search   = signal('');
  readonly filters  = signal<FilterResult>({});

  readonly form  = signal<PolicyForm>(blankPolicy());
  /** Erreurs par champ affichées après la première tentative d'enregistrement (comme la page 1). */
  readonly submitted = signal(false);
  readonly isNew = signal(false);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);

  /** Devises proposées : celles des pays connus, plus les devises usuelles. */
  readonly currencyOptions = computed<SelectOption[]>(() =>
    [...new Set([...CURRENCIES, ...this.pays().map(p => p.devise), this.form().currency])]
      .filter(c => !!c).sort().map(c => ({ value: c, label: c })));

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  ngOnInit(): void {
    this.payrollApi.listPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(p => this.pays.set(p));
    this.payrollApi.listPayrollPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(p => this.payrollPays.set(p));
    this.svc.policies().subscribe({
      next: list => { this.policies.set(list); this.loading.set(false); },
      error: () => { this.loadError.set(true); this.loading.set(false); },
    });
  }

  private paysName(id: number): string {
    return this.paysNames.name(id, this.pays().find(p => p.id === id)?.frenchLabel ?? `#${id}`);
  }

  /**
   * Pays affichés, passés par la page (`listPaysIds`, même règle que « Jeux de paramètres ») :
   * un ou plusieurs drapeaux → ces pays ; aucun (« Tous les pays ») → tous les pays du
   * sélecteur ; sans droit de changer d'entité → la sienne. Vide = tous les pays.
   */
  readonly paysIds = input<number[]>([]);

  /** Un seul pays affiché : l'ajout se fait pour lui (champ verrouillé). */
  readonly singlePaysId = computed<number | null>(() => {
    const ids = this.paysIds();
    return ids.length === 1 ? ids[0] : null;
  });

  private inScope(paysId: number): boolean {
    const ids = this.paysIds();
    return !ids.length || ids.includes(paysId);
  }

  /** Règles des pays affichés (toutes si aucun). */
  readonly scopedPolicies = computed(() => this.policies().filter(p => this.inScope(p.paysId)));

  /** Pays de paie actifs affichés et sans règle encore — les seuls proposés à l'ajout. */
  readonly freePaysOptions = computed<SelectOption[]>(() => {
    const taken = new Set(this.policies().map(p => p.paysId));
    return this.payrollPays().filter(p => !taken.has(p.id) && this.inScope(p.id)).map(p => ({ value: String(p.id), label: this.paysNames.name(p.id, p.frenchLabel), imageUrl: flagDataUri(p.isoCode) }));
  });

  readonly stateOptions = computed<SelectOption[]>(() => [
    { value: 'open',   label: this.t('PAYROLL.SALARY_ADVANCES.RULES.OPEN') },
    { value: 'closed', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.CLOSED') },
  ]);

  readonly contractOptions = computed<SelectOption[]>(() => [
    { value: 'required', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.CONTRACT_REQUIRED') },
    { value: 'optional', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.CONTRACT_OPTIONAL') },
  ]);

  readonly filterFields = computed<FilterField[]>(() => {
    const all = this.t('PAYROLL.SALARY_ADVANCES.FILTER.ALL');
    return [
      { name: 'state', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.STATE'), type: 'select', placeholder: all, options: this.stateOptions() },
      {
        name: 'currency', label: this.t('PAYROLL.SALARY_ADVANCES.FILTER.CURRENCY'), type: 'multiselect', placeholder: all,
        options: [...new Set(this.scopedPolicies().map(p => p.currency))].sort().map(c => ({ value: c, label: c })),
      },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => ({
    title: this.t('PAYROLL.SALARY_ADVANCES.FILTER.TITLE'),
    triggerLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.TRIGGER'),
    applyLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.APPLY'),
    cancelLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.CANCEL'),
    resetLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.RESET'),
    align: 'right',
    // Amorçage de `daf-filter` (lu une fois), à sa forme interne : un `select` y est un `string[]`.
    initialValues: {
      state:    seedSelect(this.filters(), 'state'),
      currency: many(this.filters()['currency']),
    },
  }));

  readonly columns = computed<TableColumn[]>(() => [
    // Valeurs brutes : les durées sont écrites en toutes lettres (« 6 mois »).
    { key: 'pays',      label: this.t('PAYROLL.SALARY_ADVANCES.RULES.PAYS'), sortable: true },
    { key: 'months',    label: this.t('PAYROLL.SALARY_ADVANCES.RULES.MAX_MONTHS'), sortable: true,
      sortAccessor: row => (row['_source'] as AdvancePolicy).maxInstallments },
    { key: 'seniority', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.SENIORITY'), sortable: true,
      sortAccessor: row => (row['_source'] as AdvancePolicy).minSeniorityMonths },
    { key: 'threshold', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.THRESHOLD'), align: 'right', sortable: true,
      sortAccessor: row => (row['_source'] as AdvancePolicy).directorThreshold ?? Number.MAX_SAFE_INTEGER },
    { key: 'maxDeduction', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.MAX_DEDUCTION_COL'), align: 'right', sortable: true,
      sortAccessor: row => (row['_source'] as AdvancePolicy).maxDeductionPct ?? Number.MAX_SAFE_INTEGER },
    { key: 'state',    label: this.t('PAYROLL.SALARY_ADVANCES.RULES.STATE'), type: 'badge', sortable: true },
    { key: 'actions',  label: '', type: 'custom', width: '4rem' },
  ]);

  readonly rows = computed<TableRow[]>(() => {
    const q = this.search().trim().toLowerCase();
    const state = pickValue(this.filters(), 'state');
    const currencies = many(this.filters()['currency']);
    return this.scopedPolicies()
      .filter(p => (!q || this.paysName(p.paysId).toLowerCase().includes(q))
        && (!state || p.isActive === (state === 'open'))
        && (currencies.length === 0 || currencies.includes(p.currency)))
      .map(p => ({
        pays: `${this.paysName(p.paysId)} · ${p.currency}`,
        months: this.t('PAYROLL.SALARY_ADVANCES.N_MONTHS', { count: p.maxInstallments }),
        seniority: p.minSeniorityMonths
          ? this.t('PAYROLL.SALARY_ADVANCES.N_MONTHS', { count: p.minSeniorityMonths })
          : this.t('PAYROLL.SALARY_ADVANCES.RULES.NONE'),
        threshold: p.directorThreshold != null
          ? `${new Intl.NumberFormat(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR', { maximumFractionDigits: 3 }).format(p.directorThreshold)} ${p.currency}`
          : this.t('PAYROLL.SALARY_ADVANCES.RULES.NO_THRESHOLD'),
        maxDeduction: p.maxDeductionPct != null
          ? `${new Intl.NumberFormat(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR', { maximumFractionDigits: 2 }).format(p.maxDeductionPct)} %`
          : this.t('PAYROLL.SALARY_ADVANCES.RULES.NO_LIMIT'),
        state: {
          label: this.t(p.isActive ? 'PAYROLL.SALARY_ADVANCES.RULES.OPEN' : 'PAYROLL.SALARY_ADVANCES.RULES.CLOSED'),
          options: { variant: p.isActive ? 'success' : 'neutral', size: 'sm', dot: true },
        } satisfies BadgeCell,
        _menu: this.rowMenu(p),
        _source: p,
      }));
  });

  /** Pages de 5 lignes, comme les sections de /rh/admin. */
  readonly pager = new AdminPager(() => this.rows(), () => this.columns());

  // ── Mémoire de la section ──────────────────────────────────────────────────
  /** Recherche, filtres, tri et page gardés tant qu'on reste dans l'administration paie (voir `rememberAdminState`). */
  private readonly memory = rememberAdminState('advance-rules', {
    search: this.search, filters: this.filters, page: this.pager.page, sort: this.pager.sort,
  });

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false, hoverable: true,
    ...tableTools(this.translate),
    ...delegatedSort(untracked(this.pager.sort)),
    rowId: row => (row['_source'] as AdvancePolicy).paysId,
    emptyMessage: this.t('PAYROLL.SALARY_ADVANCES.EMPTY.RULES'),
  }));

  /** Entrées du menu ⋮ d'une règle — Fermer (en rouge) ou Rouvrir selon l'état. */
  private rowMenu(p: AdvancePolicy): ActionMenuItem[] {
    return [
      { id: 'edit', icon: 'edit', label: this.t('PAYROLL.SALARY_ADVANCES.RULES.EDIT') },
      { id: 'history', icon: 'history', label: this.t('PAYROLL.CONFIG_HISTORY.OPEN') },
      p.isActive
        ? { id: 'close', icon: 'block', label: this.t('PAYROLL.ADMIN_HOME.ADVANCE_CLOSE'), variant: 'danger' }
        : { id: 'reopen', icon: 'check_circle', label: this.t('PAYROLL.ADMIN_HOME.ADVANCE_OPEN') },
    ];
  }

  onRowMenu(p: AdvancePolicy, id: string): void {
    if (id === 'edit') this.openPolicy(p);
    else if (id === 'history') this.openHistory(p);
    else if (id === 'close' || id === 'reopen') this.toggle(p);
  }

  openPolicy(p: AdvancePolicy | null): void {
    this.isNew.set(!p);
    this.form.set(p ? { ...p } : blankPolicy());
    // Ajout : un seul pays affiché → ce pays (champ verrouillé) ; plusieurs → le seul pays
    // encore libre s'il n'y en a qu'un, sinon au choix parmi les pays affichés sans règle.
    if (!p) {
      const free = this.freePaysOptions();
      const preset = this.singlePaysId() ?? (free.length === 1 ? Number(free[0].value) : null);
      if (preset != null) this.selectPays(String(preset));
    }
    this.error.set(null);
    this.submitted.set(false);
    this.modalRef = this.modal.open({
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      minHeight: '260px',
      title: this.t(p ? 'PAYROLL.SALARY_ADVANCES.RULES.EDIT' : 'PAYROLL.SALARY_ADVANCES.RULES.ADD'),
      icon: 'tune',
      body: this.policyTpl(),
      size: 'md',
      closeOnBackdrop: false,
    });
  }

  patch(change: Partial<PolicyForm>): void {
    this.form.update(f => ({ ...f, ...change }));
  }

  /** Choix du pays : la devise suit celle du pays (modifiable ensuite). */
  selectPays(value: string | undefined): void {
    const id = value ? Number(value) : 0;
    const devise = this.pays().find(p => p.id === id)?.devise;
    this.patch({ paysId: id, ...(devise ? { currency: devise } : {}) });
  }

  /** Champ vide → null (erreur « obligatoire ») au lieu d'un 0 silencieux. Jamais négatif :
   *  une valeur collée avec un « - » est remise en positif. */
  toNumber(value: unknown): number | null {
    if (value === '' || value == null) return null;
    const n = Number(value);
    return isNaN(n) ? null : Math.abs(n);
  }

  /** Champs numériques de la pop-up : bloque le signe et l'exposant à la frappe. */
  blockSignKeys(event: KeyboardEvent): void {
    const target = event.target as HTMLInputElement | null;
    if (target?.type === 'number' && ['-', '+', 'e', 'E'].includes(event.key)) event.preventDefault();
  }

  /** Mêmes bornes que le serveur (PolicyDto) : durée 1 à 24 mois, ancienneté ≥ 0. */
  private validate(f: PolicyForm): Partial<Record<keyof PolicyForm, string>> {
    const e: Partial<Record<keyof PolicyForm, string>> = {};
    const int = (v: number | null, min: number, max?: number): string | undefined => {
      if (v == null) return this.t('PAYROLL.ADMIN.ERR.REQUIRED');
      if (!Number.isInteger(v)) return this.t('PAYROLL.ADMIN.ERR.INTEGER');
      if (v < min) return this.t('PAYROLL.ADMIN.ERR.MIN', { min });
      if (max != null && v > max) return this.t('PAYROLL.ADMIN.ERR.MAX', { max });
      return undefined;
    };
    if (!(f.paysId > 0)) e.paysId = this.t('PAYROLL.ADMIN.ERR.REQUIRED');
    if (!/^[A-Z]{3}$/.test(f.currency ?? '')) e.currency = this.t('PAYROLL.ADMIN.ERR.INVALID');
    const m = int(f.maxInstallments, 1, 24);
    if (m) e.maxInstallments = m;
    const sn = int(f.minSeniorityMonths, 0);
    if (sn) e.minSeniorityMonths = sn;
    // Optional: empty = no director step. When set, strictly positive (as the server's check).
    if (f.directorThreshold != null && !(f.directorThreshold > 0)) {
      e.directorThreshold = this.t('PAYROLL.ADMIN.ERR.MIN', { min: 0.001 });
    }
    // Facultatif : vide = pas de limite ; sinon 1 à 100 (comme le CHECK de V46).
    if (f.maxDeductionPct != null) {
      if (f.maxDeductionPct < 1) e.maxDeductionPct = this.t('PAYROLL.ADMIN.ERR.MIN', { min: 1 });
      else if (f.maxDeductionPct > 100) e.maxDeductionPct = this.t('PAYROLL.ADMIN.ERR.MAX', { max: 100 });
    }
    return e;
  }

  fieldError(key: keyof PolicyForm): string | undefined {
    return this.submitted() ? this.validate(this.form())[key] : undefined;
  }

  /** Ferme / rouvre les avances d'un pays sans passer par la pop-up. */
  toggle(p: AdvancePolicy): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.svc.savePolicy({ ...p, isActive: !p.isActive }).subscribe({
      next: saved => { this.saving.set(false); this.store(saved); },
      error: () => this.saving.set(false),
    });
  }

  private store(saved: AdvancePolicy): void {
    this.policies.update(list =>
      [...list.filter(p => p.paysId !== saved.paysId), saved].sort((x, y) => x.paysId - y.paysId));
  }

  /** Mêmes contrôles que l'onglet « Règles » (et que le serveur) : durée 1 à 24 mois. */
  submit(): void {
    if (this.saving()) return;
    const f = this.form();
    this.submitted.set(true);
    if (Object.keys(this.validate(f)).length) {
      this.error.set(this.t('PAYROLL.SALARY_ADVANCES.RULES.INVALID'));
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.svc.savePolicy(f as AdvancePolicy).subscribe({
      next: saved => {
        this.saving.set(false);
        this.modalRef?.close();
        this.store(saved);
      },
      error: err => {
        const body = (err as { error?: { detail?: string; message?: string } } | null)?.error;
        this.saving.set(false);
        this.error.set(body?.detail ?? body?.message ?? this.t('PAYROLL.ADMIN.ERROR'));
      },
    });
  }
}

/** Formulaire de la pop-up : les nombres peuvent être vides pendant la saisie. */
type PolicyForm = Omit<AdvancePolicy, 'maxInstallments' | 'minSeniorityMonths'> & {
  maxInstallments: number | null;
  minSeniorityMonths: number | null;
};

/** Amorce d'un `select` de `daf-filter` (`string[]`) depuis le filtre appliqué. */
function seedSelect(applied: FilterResult, name: string): string[] {
  const v = pickValue(applied, name);
  return v ? [v] : [];
}

/** Valeurs d'un `multiselect` appliqué — ou d'un ancien `select` mémorisé (`string`). */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter(x => x != null && x !== '').map(String);
  return v == null || v === '' ? [] : [String(v)];
}

function blankPolicy(): PolicyForm {
  return {
    paysId: 0, currency: 'TND', maxInstallments: 3, minSeniorityMonths: 3, isActive: true,
    directorThreshold: null, requireSignedContract: true, maxDeductionPct: 40,
  };
}

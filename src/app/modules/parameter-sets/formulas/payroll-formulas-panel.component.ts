import {
  ChangeDetectionStrategy, Component, DestroyRef, Injector, TemplateRef, afterNextRender, computed, effect, inject, input, output,
  signal, viewChild,
} from '@angular/core';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeCell, BadgeVariant, ButtonComponent, DafCellDirective, DataTableComponent, FieldMessageComponent, FormFieldComponent, ModalRef, ModalService,
  SearchToolbarComponent, TabsComponent, SkeletonComponent, TabItem, TableAction, TableColumn, TableConfig, TableRow, ToggleComponent,
} from '@khalilrebhiitec/daf360';
import { catchError, forkJoin, of } from 'rxjs';
import {
  PayrollApiService, PayrollFormulaVariable, PayrollFormulaView, PayrollTrSettingsResponse, PayrollTrSettingsValues,
} from '../../../core/payroll-api.service';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { AdminModalFooterComponent } from '../admin/admin-section-kit';
import { checkFormula, tokenize } from './formula-text';
import { EMPTY_TR, normalizeTr, retenueDefault, sameTr } from './tr-settings';
import { TrSettingsCardComponent } from './tr-settings-card.component';

type ConfigLink = 'charges' | 'rubriques' | 'benefits' | 'irpp';
type Token = ReturnType<typeof tokenize>[number];
interface EditState { code: string; text: string; }

/**
 * Onglet « Formules » d'un jeu de paramètres, sur le modèle des autres onglets : recherche +
 * `daf-data-table` (une ligne par formule, menu ⋮), édition d'une formule dans une pop-up
 * de la lib (`ModalService`) qui l'enregistre directement.
 */
@Component({
  selector: 'app-payroll-formulas-panel',
  standalone: true,
  imports: [TranslatePipe, NgTemplateOutlet, TrSettingsCardComponent, ButtonComponent, FieldMessageComponent, FormFieldComponent, TabsComponent,
    SkeletonComponent, ToggleComponent, SearchToolbarComponent, DataTableComponent, DafCellDirective, RowActionsMenuComponent,
    AdminModalFooterComponent],
  templateUrl: './payroll-formulas-panel.component.html',
  styleUrl: './payroll-formulas-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PayrollFormulasPanelComponent {
  private readonly api = inject(PayrollApiService);
  private readonly i18n = inject(TranslateService);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly modalService = inject(ModalService);
  private readonly editorTpl = viewChild<TemplateRef<unknown>>('editorTpl');
  private editorRef: ModalRef | null = null;
  private loadSeq = 0;
  private loadedId: number | null = null;

  readonly set = input.required<{ id: number; status: string; version: number }>();
  readonly openConfig = output<ConfigLink>();

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly formulas = signal<PayrollFormulaView[]>([]);
  readonly variables = signal<PayrollFormulaVariable[]>([]);
  readonly search = signal('');
  /** Sous-onglet affiché : formules d'assemblage du simulateur, ou ticket restaurant. */
  readonly subTab = signal<string>('assembly');
  /** Afficher les codes techniques à la place des noms lisibles. */
  readonly showCodes = signal(false);

  /** Formule ouverte dans la pop-up d'édition. */
  readonly editing = signal<EditState | null>(null);
  readonly editError = signal<string | null>(null);
  readonly saving = signal(false);

  /** Réglages du ticket restaurant du jeu (valeurs enregistrées, effectives, défauts). */
  readonly trSettings = signal<PayrollTrSettingsResponse | null>(null);
  /** Vrai quand /tr-settings a échoué au chargement. */
  readonly trUnavailable = signal(false);
  /** Réglages TR en cours ; null = inchangés. */
  readonly trDraft = signal<PayrollTrSettingsValues | null>(null);
  readonly trSaving = signal(false);

  readonly setId = computed(() => this.set().id);
  readonly isActive = computed(() => this.set().status === 'ACTIVE');
  readonly varByCode = computed(() => new Map(this.variables().map(v => [v.code, v])));
  readonly assemblyFormulas = computed(() => this.formulas().filter(f => f.group !== 'TR'));
  readonly trFormulas = computed(() => this.formulas().filter(f => f.group === 'TR'));
  readonly trValue = computed(() => this.trDraft() ?? this.trSettings()?.saved ?? EMPTY_TR);
  readonly trChanged = computed(() => {
    const d = this.trDraft(), s = this.trSettings();
    return !!d && !!s && !sameTr(d, s.saved);
  });
  /** Méthode TR en vigueur : brouillon, sinon enregistrée, sinon défaut du moteur. */
  readonly trMethod = computed(() => this.trValue().grossUpMethod ?? this.trSettings()?.defaults.grossUpMethod ?? null);
  readonly brutCustom = computed(() => !!this.formulas().find(f => f.code === 'BRUT_MENSUEL')?.custom);

  /** Formule de la pop-up, ses erreurs de saisie et son état. */
  readonly editFormula = computed(() => this.formulas().find(f => f.code === this.editing()?.code) ?? null);
  readonly editIssues = computed(() => {
    const e = this.editing(), f = this.editFormula();
    return e && f ? checkFormula(e.text, f.allowedNames) : [];
  });
  readonly editTokens = computed(() => tokenize(this.editing()?.text ?? ''));
  readonly editIsDefault = computed(() => {
    const e = this.editing(), f = this.editFormula();
    return !!e && !!f && e.text.trim() === this.effectiveDefault(f).trim();
  });

  // ── Tableaux ────────────────────────────────────────────────────────────────
  readonly columns = computed<TableColumn[]>(() => [
    { key: 'name', label: this.t('PAYROLL.FORMULAS.COL_NAME'), sortable: true, width: '14rem' },
    { key: 'expression', label: this.t('PAYROLL.FORMULAS.COL_EXPRESSION'), type: 'custom' },
    { key: 'status', label: this.t('PAYROLL.FORMULAS.COL_STATUS'), type: 'badge', width: '9rem' },
    rowMenuColumn(),
  ]);

  readonly assemblyRows = computed(() =>
    searchTableRows([...this.assemblyFormulas().map(f => this.row(f)), this.salaireBaseRow()], this.columns(), this.search()));
  readonly trRows = computed(() => searchTableRows(this.trFormulas().map(f => this.row(f)), this.columns(), this.search()));

  readonly subTabs = computed<TabItem[]>(() => [
    { id: 'assembly', label: this.t('PAYROLL.FORMULAS.TAB_ASSEMBLY'), icon: 'function', count: this.assemblyFormulas().length + 1 },
    { id: 'tr', label: this.t('PAYROLL.FORMULAS.TR_TITLE'), icon: 'restaurant', count: this.trFormulas().length },
  ]);

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false,
    emptyMessage: this.t(this.search().trim() ? 'PAYROLL.ADMIN_HOME.NO_RESULT' : 'PAYROLL.FORMULAS.EMPTY'),
    ...tableTools(this.i18n),
  }));

  readonly rowActions = computed<TableAction[]>(() => [
    { id: 'edit', icon: 'edit', label: this.t('PAYROLL.FORMULAS.EDIT'),
      hidden: r => !r['_editable'], onClick: r => this.openEditor(r['id'] as string) },
    { id: 'reset', icon: 'restart_alt', label: this.t('PAYROLL.FORMULAS.RESET'),
      hidden: r => !r['_editable'] || !r['_custom'], onClick: r => this.resetFormula(r['id'] as string) },
  ]);

  constructor() {
    effect(() => { const id = this.setId(); this.load(id); });
    inject(DestroyRef).onDestroy(() => this.editorRef?.close());
  }

  private row(f: PayrollFormulaView): TableRow {
    const text = this.textOf(f);
    const tokens = tokenize(text);
    return {
      id: f.code,
      name: this.nameOf(f.code),
      expression: this.readable(tokens),
      _tokens: tokens,
      _note: this.retenueNote(f),
      status: this.badge(f.custom ? 'PAYROLL.FORMULAS.CUSTOM' : 'PAYROLL.FORMULAS.DEFAULT', f.custom ? 'teal' : 'neutral'),
      _editable: true,
      _custom: f.custom,
    };
  }

  /** Salaire de base : calculé à partir du brut, jamais modifiable directement. */
  private salaireBaseRow(): TableRow {
    const tokens = this.brutCustom() ? null : tokenize('BRUT_MENSUEL - GAINS_SOUMIS_COTIS - TR_BRUT');
    return {
      id: 'SALAIRE_BASE',
      name: this.nameOf('SALAIRE_BASE'),
      expression: tokens ? this.readable(tokens) : this.t('PAYROLL.FORMULAS.BASE_SOLVED'),
      _tokens: tokens,
      _note: tokens ? this.t('PAYROLL.FORMULAS.BASE_HINT') : null,
      status: this.badge('PAYROLL.FORMULAS.COMPUTED', 'secondary'),
      _editable: false,
      _custom: false,
    };
  }

  private badge(key: string, variant: BadgeVariant): BadgeCell {
    return { label: this.t(key), options: { variant, size: 'sm', pill: true } };
  }

  private readable(tokens: Token[]): string {
    return tokens.map(t => t.kind === 'name' ? this.nameOf(t.text) : t.text).join(' ');
  }

  tokensOf(row: TableRow): Token[] | null { return row['_tokens'] as Token[] | null; }

  // ── Libellés ───────────────────────────────────────────────────────────────
  private static readonly FORMULA_CODES = ['BRUT_MENSUEL', 'BASE_IMPOSABLE', 'NET', 'COUT_CHARGE', 'SALAIRE_BASE',
    'TR_NET', 'TR_RETENUE', 'TR_BASE_EXCEDENT', 'TR_BRUT_LIGNE'];
  private static readonly TR_EXTRA = ['TR_IRPP_PART', 'TR_CSS_PART', 'TR_CNSS_EXC_SAL_CALC', 'TR_CNSS_EXC_PAT_CALC'];

  label(v: PayrollFormulaVariable): string { return this.i18n.currentLang() === 'en' ? v.labelEn : v.labelFr; }

  /** Nom lisible d'une variable ou d'une formule (le code reste ce qui est enregistré). */
  nameOf(code: string): string {
    if (this.showCodes()) return code;
    const v = this.varByCode().get(code);
    if (v) return this.label(v);
    if (PayrollFormulasPanelComponent.TR_EXTRA.includes(code)) return this.t('PAYROLL.FORMULAS.' + code);
    if (PayrollFormulasPanelComponent.FORMULA_CODES.includes(code)) return this.t('PAYROLL.FORMULAS.CODE.' + code);
    return code;
  }

  /** Bulle au survol : description + code technique. */
  hintOf(code: string): string {
    const v = this.varByCode().get(code);
    if (v) return `${v.definitionFr} — ${code}`;
    if (PayrollFormulasPanelComponent.TR_EXTRA.includes(code)) return this.t('PAYROLL.FORMULAS.' + code) + ` — ${code}`;
    if (PayrollFormulasPanelComponent.FORMULA_CODES.includes(code))
      return this.t('PAYROLL.FORMULAS.FORMULA_HINT', { name: this.t('PAYROLL.FORMULAS.CODE.' + code) }) + ` — ${code}`;
    return code;
  }

  private t(key: string, params?: Record<string, unknown>): string { return this.i18n.instant(key, params); }

  // ── Formules ───────────────────────────────────────────────────────────────
  /** Défaut réel d'une formule : TR_RETENUE suit la méthode TR en vigueur (même changée, non enregistrée). */
  effectiveDefault(f: PayrollFormulaView): string {
    return f.code === 'TR_RETENUE' && this.trSettings() ? retenueDefault(this.trMethod()) : f.defaultExpression;
  }

  private textOf(f: PayrollFormulaView): string { return f.custom ? f.expression : this.effectiveDefault(f); }

  /** Note sous TR_RETENUE quand un changement de méthode TR déplace son défaut. */
  private retenueNote(f: PayrollFormulaView): string | null {
    if (f.code !== 'TR_RETENUE' || !this.trChanged()) return null;
    const d = this.effectiveDefault(f);
    return d !== f.defaultExpression ? this.t('PAYROLL.FORMULAS.TR_RETENUE_DEFAULT_NOTE', { expr: this.readable(tokenize(d)) }) : null;
  }

  openEditor(code: string): void {
    const f = this.formulas().find(x => x.code === code);
    const tpl = this.editorTpl();
    if (!f || !tpl) return;
    this.editorRef?.close();
    this.editing.set({ code, text: this.textOf(f) });
    this.editError.set(null);
    this.editorRef = this.modalService.open({
      title: this.t('PAYROLL.FORMULAS.EDIT_TITLE', { name: this.nameOf(code) }),
      subtitle: this.t('PAYROLL.FORMULAS.EDITOR_SUBTITLE'),
      icon: 'function',
      size: 'lg',
      resizable: true,
      maximizable: true,
      minWidth: '360px',
      body: tpl,
      closeOnBackdrop: false,
    });
  }

  closeEditor(): void {
    this.editorRef?.close();
    this.editorRef = null;
    this.editing.set(null);
  }

  onEditText(text: string): void {
    const e = this.editing();
    if (e) this.editing.set({ ...e, text });
  }

  /** Insère une variable à l'endroit du curseur (la pop-up est rendue hors de l'onglet). */
  insert(name: string): void {
    const e = this.editing();
    if (!e) return;
    const area = this.document.querySelector<HTMLTextAreaElement>('.pf-editor textarea');
    const start = area?.selectionStart ?? e.text.length, end = area?.selectionEnd ?? e.text.length;
    const before = e.text.slice(0, start), after = e.text.slice(end);
    const pad = before && !before.endsWith(' ') ? ' ' : '';
    this.onEditText(before + pad + name + after);
    const caret = start + pad.length + name.length;
    if (area) afterNextRender(() => { area.focus(); area.selectionStart = area.selectionEnd = caret; }, { injector: this.injector });
  }

  resetEditorToDefault(): void {
    const f = this.editFormula();
    if (f) this.onEditText(this.effectiveDefault(f));
  }

  saveEditor(): void {
    const e = this.editing(), f = this.editFormula();
    if (!e || !f || this.saving() || this.editIssues().length) return;
    const text = e.text.trim();
    this.saveOne(f.code, text === this.effectiveDefault(f).trim() ? null : text, () => this.closeEditor(), m => this.editError.set(m));
  }

  /** Menu ⋮ « Revenir au défaut » : enregistre directement la formule par défaut. */
  resetFormula(code: string): void {
    this.error.set(null);
    this.saveOne(code, null, () => undefined, m => this.error.set(m));
  }

  private saveOne(code: string, expression: string | null, done: () => void, fail: (m: string) => void): void {
    const id = this.setId();
    this.saving.set(true);
    this.api.saveFormulas(id, [{ code, expression }]).subscribe({
      next: () => { this.saving.set(false); done(); this.load(id); },
      error: err => { this.saving.set(false); fail(this.message(err)); },
    });
  }

  /** Clic sur une variable : sa définition dans une petite pop-up, avec un lien vers sa configuration. */
  showVar(code: string): void {
    const v = this.varByCode().get(code);
    if (!v) return;
    const linked = v.configLink !== 'input' && v.configLink !== 'tr';
    this.modalService.open({
      title: this.label(v),
      subtitle: v.code,
      icon: 'info',
      size: 'sm',
      body: v.definitionFr,
      buttons: [
        { label: this.t('PAYROLL.FORMULAS.CLOSE'), variant: 'secondary', action: ref => ref.close() },
        ...(linked ? [{ label: this.t('PAYROLL.FORMULAS.SEE_CONFIG'), variant: 'primary' as const, icon: 'open_in_new',
          action: (ref: ModalRef) => { ref.close(); this.openConfig.emit(v.configLink as ConfigLink); } }] : []),
      ],
    });
  }

  // ── Réglages TR ────────────────────────────────────────────────────────────
  onTrChange(v: PayrollTrSettingsValues): void { this.trDraft.set(normalizeTr(v)); }

  cancelTr(): void { this.trDraft.set(null); }

  saveTr(): void {
    const draft = this.trDraft();
    if (!draft || this.trSaving()) return;
    const id = this.setId();
    this.error.set(null);
    this.trSaving.set(true);
    this.api.saveTrSettings(id, draft).subscribe({
      // Le défaut de TR_RETENUE dépend de la méthode enregistrée : on recharge tout.
      next: () => { this.trSaving.set(false); this.load(id); },
      error: err => { this.trSaving.set(false); this.error.set(this.message(err)); },
    });
  }

  // ── Chargement ─────────────────────────────────────────────────────────────
  private load(id: number): void {
    this.error.set(null);
    // Spinner au premier chargement d'un jeu ; un rechargement après enregistrement garde le tableau.
    if (id !== this.loadedId) this.loading.set(true);
    const seq = ++this.loadSeq;
    forkJoin({ f: this.api.getFormulas(id), tr: this.api.getTrSettings(id).pipe(catchError(() => of(null))) }).subscribe({
      next: ({ f, tr }) => {
        if (seq !== this.loadSeq) return;
        this.formulas.set(f.formulas); this.variables.set(f.variables);
        this.trSettings.set(tr); this.trUnavailable.set(tr === null); this.trDraft.set(null);
        this.loadedId = id; this.loading.set(false);
      },
      error: err => { if (seq !== this.loadSeq) return; this.error.set(this.message(err)); this.loading.set(false); },
    });
  }

  private message(err: unknown): string {
    const e = err as { error?: { message?: string; detail?: string }; message?: string };
    return e?.error?.message ?? e?.error?.detail ?? e?.message ?? this.t('PAYROLL.FORMULAS.ERROR');
  }
}

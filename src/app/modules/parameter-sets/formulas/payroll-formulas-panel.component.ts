import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, catchError, forkJoin, of, switchMap, tap } from 'rxjs';
import {
  PayrollApiService, PayrollFormulaInput, PayrollFormulaPreviewCase, PayrollFormulaPreviewResult,
  PayrollFormulaVariable, PayrollFormulaView, PayrollTrSettingsResponse, PayrollTrSettingsValues,
} from '../../../core/payroll-api.service';
import { checkFormula, FormulaIssue, tokenize } from './formula-text';
import { EMPTY_TR, normalizeTr, retenueDefault, sameTr } from './tr-settings';
import { TrSettingsCardComponent } from './tr-settings-card.component';

type ConfigLink = 'charges' | 'rubriques' | 'benefits' | 'irpp';
interface EditState { code: string; text: string; }

@Component({
  selector: 'app-payroll-formulas-panel',
  standalone: true,
  imports: [FormsModule, TranslatePipe, DecimalPipe, NgTemplateOutlet, TrSettingsCardComponent],
  templateUrl: './payroll-formulas-panel.component.html',
  styleUrl: './payroll-formulas-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PayrollFormulasPanelComponent {
  private readonly api = inject(PayrollApiService);
  private readonly i18n = inject(TranslateService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private loadSeq = 0;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  /** Une modification est arrivée pendant un aperçu en cours : le relancer à la fin. */
  private previewPending = false;
  private previewSeq = 0;

  readonly set = input.required<{ id: number; status: string; version: number }>();
  readonly openConfig = output<ConfigLink>();

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly formulas = signal<PayrollFormulaView[]>([]);
  readonly variables = signal<PayrollFormulaVariable[]>([]);
  /** code → texte en cours (formules modifiées seulement). */
  readonly drafts = signal<Record<string, string>>({});
  readonly editing = signal<EditState | null>(null);
  readonly selectedVar = signal<PayrollFormulaVariable | null>(null);
  readonly preview = signal<PayrollFormulaPreviewResult[] | null>(null);
  readonly previewStale = signal(true);
  readonly previewing = signal(false);
  readonly saving = signal(false);
  readonly freeCase = signal<PayrollFormulaPreviewCase>({
    label: 'LIBRE', direction: 'BRUT_TO_NET', amount: 2000, contractType: 'CDI', married: false, children: 0,
  });

  readonly setId = computed(() => this.set().id);
  readonly varByCode = computed(() => new Map(this.variables().map(v => [v.code, v])));
  readonly isActive = computed(() => this.set().status === 'ACTIVE');
  /** Réglages du ticket restaurant du jeu (valeurs enregistrées, effectives, défauts). */
  readonly trSettings = signal<PayrollTrSettingsResponse | null>(null);
  /** Réglages TR en cours ; null = inchangés. */
  /** Vrai quand /tr-settings a échoué au chargement. */
  readonly trUnavailable = signal(false);
  readonly trDraft = signal<PayrollTrSettingsValues | null>(null);

  readonly assemblyFormulas = computed(() => this.formulas().filter(f => f.group !== 'TR'));
  readonly trFormulas = computed(() => this.formulas().filter(f => f.group === 'TR'));
  readonly trValue = computed(() => this.trDraft() ?? this.trSettings()?.saved ?? EMPTY_TR);
  readonly trChanged = computed(() => {
    const d = this.trDraft(), s = this.trSettings();
    return !!d && !!s && !sameTr(d, s.saved);
  });
  /** Méthode TR en vigueur : brouillon, sinon enregistrée, sinon défaut du moteur. */
  readonly trMethod = computed(() => this.trValue().grossUpMethod ?? this.trSettings()?.defaults.grossUpMethod ?? null);
  readonly changed = computed(() => Object.keys(this.drafts()).length > 0 || this.trChanged());
  readonly issues = computed<Record<string, FormulaIssue[]>>(() => {
    const out: Record<string, FormulaIssue[]> = {};
    for (const f of this.formulas()) {
      const text = this.drafts()[f.code];
      if (text !== undefined) out[f.code] = checkFormula(text, f.allowedNames);
    }
    return out;
  });
  readonly hasIssues = computed(() => Object.values(this.issues()).some(l => l.length > 0));
  readonly canSave = computed(() => this.changed() && !this.hasIssues() && !this.previewStale() && !this.saving());
  readonly brutCustom = computed(() => {
    const brut = this.formulas().find(f => f.code === 'BRUT_MENSUEL');
    const draft = this.drafts()['BRUT_MENSUEL'];
    return draft !== undefined ? draft.trim() !== brut?.defaultExpression : !!brut?.custom;
  });

  constructor() {
    effect(() => { const id = this.setId(); this.load(id); });
    // Aperçu automatique (plus de bouton) : relancé 500 ms après chaque modification des formules, des réglages TR ou du cas libre.
    effect(() => {
      if (this.loading() || this.hasIssues()) return;
      JSON.stringify([this.setId(), this.inputs(), this.trChanged() ? this.trDraft() : null, this.freeCase()]);
      untracked(() => this.schedulePreview());
    });
    inject(DestroyRef).onDestroy(() => { if (this.previewTimer) clearTimeout(this.previewTimer); });
  }

  private schedulePreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => { this.previewTimer = null; this.runPreview(); }, 500);
  }

  /** Défaut réel d'une formule : TR_RETENUE suit la méthode TR en vigueur (même changée, non enregistrée). */
  effectiveDefault(f: PayrollFormulaView): string {
    return f.code === 'TR_RETENUE' && this.trSettings() ? retenueDefault(this.trMethod()) : f.defaultExpression;
  }

  textOf(f: PayrollFormulaView): string {
    return this.drafts()[f.code] ?? (f.custom ? f.expression : this.effectiveDefault(f));
  }

  /** Note sous TR_RETENUE quand un changement de méthode déplace son défaut. */
  retenueNote(f: PayrollFormulaView): string | null {
    if (f.code !== 'TR_RETENUE' || !this.trChanged()) return null;
    const d = this.effectiveDefault(f);
    return d !== f.defaultExpression ? d : null;
  }
  tokens(f: PayrollFormulaView) { return tokenize(this.textOf(f)); }
  label(v: PayrollFormulaVariable): string { return this.i18n.currentLang() === 'en' ? v.labelEn : v.labelFr; }

  /** Afficher les codes techniques à la place des noms lisibles (case à cocher de l'écran). */
  readonly showCodes = signal(false);

  private static readonly FORMULA_CODES = ['BRUT_MENSUEL', 'BASE_IMPOSABLE', 'NET', 'COUT_CHARGE', 'SALAIRE_BASE',
    'TR_NET', 'TR_RETENUE', 'TR_BASE_EXCEDENT', 'TR_BRUT_LIGNE'];
  private static readonly TR_EXTRA = ['TR_IRPP_PART', 'TR_CSS_PART', 'TR_CNSS_EXC_SAL_CALC', 'TR_CNSS_EXC_PAT_CALC'];
  private static readonly TR_ROWS = ['TR_NET', 'TR_RETENUE', 'TR_BASE_EXCEDENT', 'TR_PART_IMPOSABLE',
    'TR_CNSS_EXC_SAL', 'TR_CNSS_EXC_PAT', 'TR_BRUT_LIGNE'];

  /** Nom lisible d'une variable ou d'une formule (le code reste ce qui est enregistré). */
  nameOf(code: string): string {
    if (this.showCodes()) return code;
    const v = this.varByCode().get(code);
    if (v) return this.label(v);
    if (PayrollFormulasPanelComponent.TR_EXTRA.includes(code)) return this.i18n.instant('PAYROLL.FORMULAS.' + code);
    if (PayrollFormulasPanelComponent.FORMULA_CODES.includes(code)) return this.i18n.instant('PAYROLL.FORMULAS.CODE.' + code);
    return code;
  }

  /** Bulle au survol : description + code technique. */
  hintOf(code: string): string {
    const v = this.varByCode().get(code);
    if (v) return `${v.definitionFr} — ${code}`;
    if (PayrollFormulasPanelComponent.TR_EXTRA.includes(code)) return this.i18n.instant('PAYROLL.FORMULAS.' + code) + ` — ${code}`;
    if (PayrollFormulasPanelComponent.FORMULA_CODES.includes(code))
      return this.i18n.instant('PAYROLL.FORMULAS.FORMULA_HINT', { name: this.i18n.instant('PAYROLL.FORMULAS.CODE.' + code) }) + ` — ${code}`;
    return code;
  }

  startEdit(f: PayrollFormulaView): void { this.editing.set({ code: f.code, text: this.textOf(f) }); }

  onEditText(text: string): void {
    const e = this.editing();
    if (!e) return;
    this.editing.set({ ...e, text });
    this.setDraft(e.code, text);
  }

  insert(name: string, area: HTMLTextAreaElement): void {
    const e = this.editing();
    if (!e) return;
    const start = area.selectionStart ?? e.text.length, end = area.selectionEnd ?? e.text.length;
    const text = e.text.slice(0, start) + name + e.text.slice(end);
    this.onEditText(text);
    // Après le rendu : ngModel réécrit la valeur du textarea, ce qui ramènerait le curseur à la fin.
    afterNextRender(() => { area.focus(); area.selectionStart = area.selectionEnd = start + name.length; }, { injector: this.injector });
  }

  resetToDefault(f: PayrollFormulaView): void {
    const d = this.effectiveDefault(f);
    this.editing.set({ code: f.code, text: d });
    this.setDraft(f.code, d);
  }

  closeEdit(): void { this.editing.set(null); }

  onTrChange(v: PayrollTrSettingsValues): void { this.trDraft.set(normalizeTr(v)); this.previewStale.set(true); }

  cancelAll(): void {
    this.drafts.set({}); this.trDraft.set(null); this.editing.set(null); this.preview.set(null); this.previewStale.set(true);
  }

  showVar(name: string): void {
    const v = this.varByCode().get(name) ?? null;
    this.selectedVar.set(v);
    if (v) afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.pf-var')?.focus(), { injector: this.injector });
  }

  closeVar(): void { this.selectedVar.set(null); }

  goToConfig(v: PayrollFormulaVariable): void {
    if (v.configLink !== 'input' && v.configLink !== 'tr') this.openConfig.emit(v.configLink as ConfigLink);
  }

  updateFreeCase(patch: Partial<PayrollFormulaPreviewCase>): void {
    // Ne rend pas l'aperçu périmé : le cas libre n'influe pas sur ce qui est enregistré.
    this.freeCase.update(c => ({ ...c, ...patch }));
  }

  private runPreview(): void {
    const cases: PayrollFormulaPreviewCase[] = [
      { label: 'REF_A', direction: 'BRUT_TO_NET', amount: 462, contractType: 'CDI', married: false, children: 0 },
      { label: 'REF_B', direction: 'BRUT_TO_NET', amount: 15278.572, contractType: 'CDI', married: true, children: 2 },
      this.freeCase(),
    ];
    if (this.previewing()) { this.previewPending = true; return; }
    this.error.set(null);
    this.previewing.set(true);
    const inputs = this.inputs();
    const tr = this.trChanged() ? this.trDraft() : null;
    const snapshot = JSON.stringify([inputs, tr]);
    const id = this.set().id;
    this.api.previewFormulas(id, inputs, cases, tr).subscribe({
      next: r => {
        if (id !== this.setId()) { this.previewing.set(false); return; }
        this.preview.set(r);
        // Périmé si les formules ont encore changé pendant l'appel.
        if (JSON.stringify([this.inputs(), this.trChanged() ? this.trDraft() : null]) === snapshot) this.previewStale.set(false);
        this.previewing.set(false);
        this.afterPreview();
      },
      error: err => { this.error.set(this.message(err)); this.previewing.set(false); this.afterPreview(); },
    });
  }

  private afterPreview(): void {
    if (this.previewPending) { this.previewPending = false; this.runPreview(); }
  }

  save(): void {
    if (!this.canSave()) return;
    this.error.set(null);
    this.saving.set(true);
    const id = this.set().id;
    const inputs = this.inputs();
    // Réglages d'abord : la valeur par défaut de TR_RETENUE dépend de la méthode enregistrée.
    let trSaved = false;
    const tr$: Observable<unknown> = this.trChanged()
      ? this.api.saveTrSettings(id, this.trDraft()!).pipe(tap(() => { trSaved = true; })) : of(null);
    tr$.pipe(switchMap((): Observable<unknown> => inputs.length ? this.api.saveFormulas(id, inputs) : of(null))).subscribe({
      next: () => { this.saving.set(false); this.load(id); },
      error: err => {
        this.error.set(this.message(err)); this.saving.set(false);
        // Les réglages TR sont déjà enregistrés : l'écran doit le refléter (l'erreur reste affichée).
        if (trSaved) this.api.getTrSettings(id).subscribe({
          next: tr => { if (id === this.setId()) { this.trSettings.set(tr); this.trDraft.set(null); } },
        });
      },
    });
  }

  delta(before: number | undefined, after: number | undefined): number {
    return (after ?? 0) - (before ?? 0);
  }

  resultRows(r: PayrollFormulaPreviewResult): { key: string; before?: number; after?: number }[] {
    const main = [
      { key: 'BRUT_MENSUEL', before: r.before?.brutMensuel, after: r.after?.brutMensuel },
      { key: 'BASE_IMPOSABLE', before: r.before?.baseImposable, after: r.after?.baseImposable },
      { key: 'NET', before: r.before?.net, after: r.after?.net },
      { key: 'COUT_CHARGE', before: r.before?.coutCharge, after: r.after?.coutCharge },
      { key: 'SALAIRE_BASE', before: r.before?.salaireBase, after: r.after?.salaireBase },
    ];
    const vars = this.variables().filter(v => v.code !== 'SALAIRE_BASE' && v.group !== 'TR').map(v => ({
      key: v.code, before: r.before?.variables[v.code], after: r.after?.variables[v.code],
    }));
    return [...main, ...vars];
  }

  /** Détail ticket restaurant : un tableau par rubrique (lignes avant/après appariées par code). */
  trTables(r: PayrollFormulaPreviewResult): { code: string | null; rows: { key: string; before?: number; after?: number }[] }[] {
    const before = r.before?.tr ?? [], after = r.after?.tr ?? [];
    const codes: (string | null)[] = [];
    for (const l of [...before, ...after]) if (!codes.includes(l.rubriqueCode)) codes.push(l.rubriqueCode);
    return codes.map(code => {
      const b = before.find(l => l.rubriqueCode === code), a = after.find(l => l.rubriqueCode === code);
      return {
        code,
        rows: [
          ...PayrollFormulasPanelComponent.TR_ROWS.map(k => ({ key: k, before: b?.variables[k], after: a?.variables[k] })),
          { key: 'TR_CNSS_EXC_SAL_CALC', before: b?.cnssExcessEmployee, after: a?.cnssExcessEmployee },
          { key: 'TR_CNSS_EXC_PAT_CALC', before: b?.cnssExcessEmployer, after: a?.cnssExcessEmployer },
          { key: 'TR_IRPP_PART', before: b?.irppPart, after: a?.irppPart },
          { key: 'TR_CSS_PART', before: b?.cssPart, after: a?.cssPart },
        ],
      };
    });
  }

  private setDraft(code: string, text: string): void {
    const f = this.formulas().find(x => x.code === code);
    this.drafts.update(d => {
      const next = { ...d };
      // Inchangé : texte enregistré, ou défaut effectif pour une formule non personnalisée.
      const tx = text.trim(), def = f ? this.effectiveDefault(f) : '';
      if (f && (f.custom ? tx === f.expression.trim() && tx !== def : tx === def)) delete next[code]; else next[code] = text;
      return next;
    });
    this.previewStale.set(true);
  }

  private inputs(): PayrollFormulaInput[] {
    return Object.entries(this.drafts()).map(([code, text]) => {
      const f = this.formulas().find(x => x.code === code);
      return { code, expression: f && text.trim() === this.effectiveDefault(f) ? null : text.trim() };
    });
  }

  private load(id: number): void {
    this.loading.set(true); this.error.set(null);
    const seq = ++this.loadSeq;
    forkJoin({ f: this.api.getFormulas(id), tr: this.api.getTrSettings(id).pipe(catchError(() => of(null))) }).subscribe({
      next: ({ f, tr }) => {
        if (seq !== this.loadSeq) return;
        this.formulas.set(f.formulas); this.variables.set(f.variables); this.trSettings.set(tr); this.trUnavailable.set(tr === null);
        this.cancelAll(); this.loading.set(false);
      },
      error: err => { if (seq !== this.loadSeq) return; this.error.set(this.message(err)); this.loading.set(false); },
    });
  }

  private message(err: unknown): string {
    const e = err as { error?: { message?: string; detail?: string } ; message?: string };
    return e?.error?.message ?? e?.error?.detail ?? e?.message ?? this.i18n.instant('PAYROLL.FORMULAS.ERROR');
  }
}

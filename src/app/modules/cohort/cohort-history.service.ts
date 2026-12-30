import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, finalize, map, of, shareReplay, tap } from 'rxjs';
import {
  PayrollApiService,
  type CohortAggregateResponse,
  type EmployeeWhatIfResponse,
  type SavedCohortSimulationDto,
} from '../../core/payroll-api.service';
import { UserStore } from '../../core/user.store';

/** Une simulation cohorte lancée — saisie + réponse du serveur, telles quelles. */
export interface CohortHistoryEntry {
  id: number;
  createdAt: string;
  paysId: number;
  scopeMode: 'GROUP' | 'EMPLOYEE';
  /** « BC1 · Génie Civil · CDI », « Tous les employés » ou le nom de l'employé, au moment du calcul. */
  scopeLabel: string;
  grade: string;
  discipline: string;
  contractType: string;
  employeeId: number | null;
  changeType: 'PERCENT' | 'AMOUNT';
  changeValue: number;
  salaryBase: 'NET' | 'GROSS';
  result: CohortAggregateResponse | null;
  employeeResult: EmployeeWhatIfResponse | null;
  /** Couverture faible acceptée (« Afficher quand même ») : la pop-up ne revient plus. */
  coverageAck?: boolean;
  /** Référence envoyée au serveur avec le calcul et les exports : clé de son « Activité ». */
  activityRef?: string;
  /**
   * Calcul pas encore enregistré : gardé en mémoire seulement, absent de l'historique. La fiche
   * propose « Enregistrer » (→ serveur) ou « Ne pas enregistrer » (→ oublié).
   */
  draft?: boolean;
}

/** Chiffres d'une entrée, communs aux deux modes (groupe / un employé). */
export interface CohortEntryFigures {
  currency: string | null;
  current: number | null;
  projected: number | null;
  deltaMonthly: number | null;
  deltaAnnual: number | null;
  deltaPct: number | null;
  headcount: number;
  matched: number;
  /** Une partie du groupe est hors totaux, ou le calcul n'a pas convergé. */
  partial: boolean;
}

/**
 * Historique des simulations cohorte. Depuis V36 (2026-12-28) les simulations ENREGISTRÉES
 * sont sur le serveur (`/simulations/cohort/saved`), partagées dans le périmètre pays comme
 * les simulations individuelles ; avant, elles vivaient dans le localStorage du navigateur.
 *
 * Un calcul donne d'abord un BROUILLON (`draft: true`), gardé en mémoire : il a sa fiche
 * (`/payroll/cohort/:id`, id provisoire) mais n'apparaît pas dans la liste. « Enregistrer »
 * l'envoie au serveur, qui lui donne son vrai id ; « Ne pas enregistrer » l'oublie.
 */
@Injectable({ providedIn: 'root' })
export class CohortHistoryService {
  private readonly api       = inject(PayrollApiService);
  private readonly userStore = inject(UserStore);

  /** Enregistrées + brouillons, plus récentes d'abord. */
  readonly entries = signal<CohortHistoryEntry[]>([]);
  /** Ce que montre l'historique : les simulations enregistrées seulement. */
  readonly savedEntries = computed(() => this.entries().filter(e => !e.draft));
  readonly loading = signal(false);
  readonly loadError = signal(false);

  private loadedFor: string | null = null;
  private load$: Observable<void> | null = null;
  /** Ids provisoires des brouillons : hors de portée des ids serveur. */
  private draftSeq = Date.now();

  private userKey(): string {
    return String(this.userStore.currentUser()?.userId ?? 'anon');
  }

  /**
   * Charge l'historique du serveur (une fois par utilisateur), sans attendre. Les brouillons
   * en mémoire sont gardés. Rend la liste courante.
   */
  refresh(): CohortHistoryEntry[] {
    this.ensureLoaded().subscribe();
    return this.entries();
  }

  /** Se termine quand l'historique du serveur est en main (tout de suite s'il l'est déjà). */
  ensureLoaded(force = false): Observable<void> {
    const key = this.userKey();
    if (!force && key === this.loadedFor) return of(undefined);
    if (!force && this.load$) return this.load$;
    this.loading.set(true);
    this.loadError.set(false);
    this.load$ = this.api.listSavedCohortSimulations().pipe(
      map(list => list.map(dto => CohortHistoryService.fromDto(dto))),
      tap(saved => {
        this.loadedFor = key;
        const drafts = this.entries().filter(e => e.draft);
        this.entries.set([...drafts, ...saved]);
      }),
      map(() => undefined),
      catchError(() => { this.loadError.set(true); return of(undefined); }),
      finalize(() => { this.loading.set(false); this.load$ = null; }),
      shareReplay(1),
    );
    return this.load$;
  }

  get(id: number): CohortHistoryEntry | null {
    return this.entries().find(e => e.id === id) ?? null;
  }

  /** Un calcul réussi : brouillon en mémoire, en tête de liste. */
  addDraft(entry: Omit<CohortHistoryEntry, 'id' | 'createdAt' | 'draft'>): CohortHistoryEntry {
    const full: CohortHistoryEntry = { ...entry, id: ++this.draftSeq, createdAt: new Date().toISOString(), draft: true };
    // Un seul brouillon par périmètre : un nouveau calcul remplace celui qui n'a pas été enregistré.
    const key = CohortHistoryService.scopeKey(full);
    this.entries.update(list => [full, ...list.filter(e => !(e.draft && CohortHistoryService.scopeKey(e) === key))]);
    return full;
  }

  /** « Enregistrer » : le brouillon part au serveur et y prend son id définitif. */
  saveDraft(id: number): Observable<CohortHistoryEntry> {
    const d = this.get(id);
    if (!d || !d.draft) return of(d as CohortHistoryEntry);
    const { id: _id, createdAt: _at, draft: _draft, ...payload } = d;
    return this.api.saveCohortSimulation({
      paysId: d.paysId,
      scopeKey: CohortHistoryService.scopeKey(d),
      scopeMode: d.scopeMode,
      payload: payload as unknown as Record<string, unknown>,
    }).pipe(
      map(dto => CohortHistoryService.fromDto(dto)),
      tap(saved => this.entries.update(list => list.map(e => e.id === id ? saved : e))),
    );
  }

  /** Calculatrice (pop-up) : un calcul enregistré d'emblée, sans passer par un brouillon. */
  saveNew(entry: Omit<CohortHistoryEntry, 'id' | 'createdAt' | 'draft'>): Observable<CohortHistoryEntry> {
    const tmp: CohortHistoryEntry = { ...entry, id: 0, createdAt: '' };
    return this.api.saveCohortSimulation({
      paysId: entry.paysId,
      scopeKey: CohortHistoryService.scopeKey(tmp),
      scopeMode: entry.scopeMode,
      payload: entry as unknown as Record<string, unknown>,
    }).pipe(
      map(dto => CohortHistoryService.fromDto(dto)),
      tap(saved => this.entries.update(list => [saved, ...list])),
    );
  }

  /** « Ne pas enregistrer » : le brouillon est oublié. */
  discardDraft(id: number): void {
    this.entries.update(list => list.filter(e => !(e.id === id && e.draft)));
  }

  /**
   * Clé de la SIMULATION : son périmètre (pays + groupe, ou pays + employé). « Modifier » puis
   * recalculer sur le même périmètre ajoute une VERSION à la même simulation (même carte dans
   * la liste, même fiche) ; un autre périmètre = une autre simulation.
   */
  static scopeKey(e: CohortHistoryEntry): string {
    return e.scopeMode === 'EMPLOYEE'
      ? `${e.paysId}|E|${e.employeeId ?? ''}`
      : `${e.paysId}|G|${e.grade}|${e.discipline}|${e.contractType}`;
  }

  /** Les versions de la simulation de `id` (même périmètre), de la plus ancienne à la plus récente. */
  versions(id: number): CohortHistoryEntry[] {
    const e = this.get(id);
    if (!e) return [];
    const key = CohortHistoryService.scopeKey(e);
    return this.entries().filter(x => CohortHistoryService.scopeKey(x) === key)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Numéro de la simulation = celui de sa première version (adresse stable /payroll/cohort/:id). */
  rootId(id: number): number {
    return this.versions(id)[0]?.id ?? id;
  }

  /** Supprime la simulation entière (toutes ses versions, brouillons compris). */
  removeSimulation(id: number): Observable<void> {
    const e = this.get(id);
    if (!e) return of(undefined);
    const key = CohortHistoryService.scopeKey(e);
    const forget = () => this.entries.update(list => list.filter(x => CohortHistoryService.scopeKey(x) !== key));
    const saved = this.versions(id).find(x => !x.draft);
    if (!saved) { forget(); return of(undefined); }
    return this.api.deleteSavedCohortSimulation(saved.id, true).pipe(tap(forget));
  }

  /** Mémorise « Afficher quand même » sur une simulation à couverture faible. */
  acknowledgeCoverage(id: number): void {
    const e = this.get(id);
    if (!e) return;
    this.entries.update(list => list.map(x => x.id === id ? { ...x, coverageAck: true } : x));
    if (!e.draft) this.api.acknowledgeSavedCohortCoverage(id).subscribe({ error: () => { /* reste local */ } });
  }

  private static fromDto(dto: SavedCohortSimulationDto): CohortHistoryEntry {
    const p = (dto.payload ?? {}) as Partial<CohortHistoryEntry>;
    return {
      ...p,
      id: dto.id,
      createdAt: dto.createdAt,
      paysId: dto.paysId,
      scopeMode: dto.scopeMode,
      scopeLabel: p.scopeLabel ?? '',
      grade: p.grade ?? '',
      discipline: p.discipline ?? '',
      contractType: p.contractType ?? '',
      employeeId: p.employeeId ?? null,
      changeType: p.changeType ?? 'PERCENT',
      changeValue: p.changeValue ?? 0,
      salaryBase: p.salaryBase ?? 'NET',
      result: p.result ?? null,
      employeeResult: p.employeeResult ?? null,
      draft: false,
    };
  }

  static figures(e: CohortHistoryEntry): CohortEntryFigures {
    const er = e.employeeResult;
    if (er) {
      const c = er.employee.current, p = er.employee.projected;
      return {
        currency: er.localCurrency, current: c.loadedCost, projected: p.loadedCost,
        deltaMonthly: p.loadedCost - c.loadedCost, deltaAnnual: (p.loadedCost - c.loadedCost) * 12,
        deltaPct: er.employee.deltaLoadedCostPct ?? null,
        headcount: 1, matched: 1, partial: !!er.employee.nonConverged,
      };
    }
    const r = e.result;
    const matched = r?.matched ?? r?.headcount ?? 0;
    const headcount = r?.headcount ?? 0;
    return {
      currency: r?.localCurrency ?? null,
      current: r?.currentMonthlyCost ?? null, projected: r?.projectedMonthlyCost ?? null,
      deltaMonthly: r?.deltaMonthly ?? null, deltaAnnual: r?.deltaAnnual ?? null, deltaPct: r?.deltaPct ?? null,
      headcount, matched,
      partial: headcount < matched || (r?.nonConverged ?? 0) > 0 || (r?.failed ?? 0) > 0,
    };
  }
}

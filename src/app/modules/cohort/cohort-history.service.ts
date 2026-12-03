import { Injectable, inject, signal } from '@angular/core';
import type { CohortAggregateResponse, EmployeeWhatIfResponse } from '../../core/payroll-api.service';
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

const MAX_ENTRIES = 200;

/**
 * Historique des simulations cohorte, gardé dans CE navigateur (localStorage) : le serveur
 * n'enregistre pas les simulations cohorte (choix de 2026-11-27, front seulement). Une clé
 * par utilisateur. Toute lecture / écriture est protégée : stockage indisponible (navigation
 * privée, quota) → historique vide, la page fonctionne quand même.
 */
@Injectable({ providedIn: 'root' })
export class CohortHistoryService {
  private readonly userStore = inject(UserStore);

  /** Liste courante, plus récente d'abord. */
  readonly entries = signal<CohortHistoryEntry[]>([]);
  private loadedKey: string | null = null;

  private key(): string {
    const uid = this.userStore.currentUser()?.userId ?? 'anon';
    return `daf360.payroll.cohortHistory.v1.${uid}`;
  }

  /** (Re)lit le stockage si l'utilisateur a changé. */
  refresh(): CohortHistoryEntry[] {
    const key = this.key();
    if (key !== this.loadedKey) {
      this.loadedKey = key;
      let list: CohortHistoryEntry[] = [];
      try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        list = Array.isArray(parsed) ? parsed : [];
      } catch { list = []; }
      this.entries.set(list);
    }
    return this.entries();
  }

  get(id: number): CohortHistoryEntry | null {
    return this.refresh().find(e => e.id === id) ?? null;
  }

  add(entry: Omit<CohortHistoryEntry, 'id' | 'createdAt'>): CohortHistoryEntry {
    const list = this.refresh();
    const id = list.reduce((m, e) => Math.max(m, e.id), 0) + 1;
    const full: CohortHistoryEntry = { ...entry, id, createdAt: new Date().toISOString() };
    this.save([full, ...list].slice(0, MAX_ENTRIES));
    return full;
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

  /** Supprime la simulation entière (toutes ses versions). */
  removeSimulation(id: number): void {
    const e = this.get(id);
    if (!e) return;
    const key = CohortHistoryService.scopeKey(e);
    this.save(this.refresh().filter(x => CohortHistoryService.scopeKey(x) !== key));
  }

  /** Mémorise « Afficher quand même » sur une simulation à couverture faible. */
  acknowledgeCoverage(id: number): void {
    this.save(this.refresh().map(e => e.id === id ? { ...e, coverageAck: true } : e));
  }

  remove(id: number): void {
    this.save(this.refresh().filter(e => e.id !== id));
  }

  private save(list: CohortHistoryEntry[]): void {
    this.entries.set(list);
    try { localStorage.setItem(this.key(), JSON.stringify(list)); } catch { /* stockage indisponible */ }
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

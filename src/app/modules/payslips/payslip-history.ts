import { Injectable, inject, signal } from '@angular/core';
import { EMPTY, Observable, catchError, concatMap, finalize, from, map, of, tap } from 'rxjs';
import {
  PayslipBatchResult, PayslipBatchService, PayslipPageResult, SavePayslipBatchRequest, SavedPayslipBatch,
} from '../../core/payslip-batch.service';

export const MONTH_KEYS = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];

/** localStorage key of the former recent-imports log — now only a hand-over: its batches are
 *  sent to the payroll database on the next load, then removed from the browser. */
const HISTORY_KEY = 'daf360.payroll.payslips.history';
const HISTORY_MAX = 20;

/** One processed batch, as kept in the recent-imports log. */
export interface PayslipHistoryEntry {
  id: string;
  processedAt: string;   // ISO
  paysId: number;
  paysLabel: string;
  paysIso: string;
  periodYear: number;
  periodMonth: number;
  fileName: string;
  result: PayslipBatchResult;
  /** Référence envoyée au serveur avec le traitement : clé de l'« Activité » du lot. */
  activityRef?: string;
  /** Lot qui l'a remplacé (même pays, même mois) ; absent = lot en cours. */
  replacedById?: string | null;
  replacedAt?: string | null;
  /** Date de la suppression logique ; absent = lot non supprimé. */
  deletedAt?: string | null;
}

/** Lot remplacé par un envoi plus récent du même pays et du même mois. */
export function isReplaced(h: PayslipHistoryEntry): boolean {
  return !!h.replacedById;
}

/** Lot supprimé (suppression logique, restaurable). */
export function isDeleted(h: PayslipHistoryEntry): boolean {
  return !!h.deletedAt;
}

/** Lot en cours de son pays et de son mois : ni remplacé, ni supprimé. */
export function isCurrent(h: PayslipHistoryEntry): boolean {
  return !isReplaced(h) && !isDeleted(h);
}

/** « Supprimer » est proposé : lot enregistré en base (pas un lot encore gardé dans le
 *  navigateur, dont l'id est un Date.now() à 13 chiffres) et pas déjà supprimé. */
export function canDeleteBatch(h: PayslipHistoryEntry): boolean {
  return !isDeleted(h) && /^\d{1,12}$/.test(h.id);
}

/** Clé de période triable `YYYY-MM` — valeur des filtres « Période ». */
export function periodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Page reconnue (SUCCESS) mais sans lien SharePoint : chemin non configuré pour le pays,
 *  dossier du collaborateur ambigu ou dépôt en échec — la fiche n'a PAS été distribuée. */
export function isNotFiled(d: PayslipPageResult): boolean {
  return d.status === 'SUCCESS' && !d.sharePointUrl;
}

/** Comptes d'un lot tels que la page les affiche : « distribuées » = déposées sur
 *  SharePoint, « à corriger » = tout le reste (non identifiées, erreurs, doublons,
 *  non déposées). */
export function batchCounts(r: PayslipBatchResult) {
  const notFiled = r.details.filter(isNotFiled).length;
  const filed = r.details.filter(d => d.status === 'SUCCESS' && !!d.sharePointUrl).length;
  return {
    total: r.totalPages,
    filed,
    notFiled,
    unidentified: r.unidentifiedCount,
    errors: r.errorCount,
    duplicates: r.duplicateCount,
    toVerify: r.toVerifyCount ?? 0,
    toFix: r.totalPages - filed,
  };
}

/**
 * Totaux d'un lot : brut, cotisations et net lus sur les fiches, additionnés. Les doublons
 * (même matricule une 2ᵉ fois dans le PDF) ne comptent pas, pour ne pas compter deux fois la
 * même fiche. Chaque total additionne les pages où son montant a été lu ; `missing` = pages
 * comptées où au moins un des trois montants manque. `read` = au moins un montant lu dans le
 * lot — faux pour les lots traités avant la lecture des montants (« — » à l'écran).
 */
export function batchAmounts(r: PayslipBatchResult) {
  const pages = r.details.filter(d => d.status !== 'DUPLICATE');
  const sum = (pick: (d: PayslipPageResult) => number | null | undefined) =>
    pages.reduce((acc, d) => acc + (pick(d) ?? 0), 0);
  const has = (d: PayslipPageResult) => [d.grossSalary, d.totalContributions, d.netPay];
  return {
    gross:         sum(d => d.grossSalary),
    contributions: sum(d => d.totalContributions),
    net:           sum(d => d.netPay),
    pages:         pages.length,
    missing:       pages.filter(d => has(d).some(v => v == null)).length,
    read:          pages.some(d => has(d).some(v => v != null)),
  };
}

/** Montant tel qu'imprimé sur une fiche : 2 à 3 décimales (TND en a 3), sans devise —
 *  ce sont les chiffres de la fiche, dans la devise de la fiche. */
export function formatPayslipAmount(value: number | null | undefined, locale: string): string {
  if (value == null) return '—';
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(value);
}

function fromSaved(b: SavedPayslipBatch): PayslipHistoryEntry {
  return {
    id:          String(b.id),
    processedAt: b.processedAt,
    paysId:      b.paysId,
    paysLabel:   b.paysLabel ?? '',
    paysIso:     b.paysIso ?? '',
    periodYear:  b.periodYear,
    periodMonth: b.periodMonth,
    fileName:    b.fileName,
    result:      b.result,
    activityRef: b.activityRef ?? undefined,
    replacedById: b.replacedById != null ? String(b.replacedById) : null,
    replacedAt:   b.replacedAt,
    deletedAt:    b.deletedAt ?? null,
  };
}

function toRequest(e: Omit<PayslipHistoryEntry, 'id' | 'processedAt'> & { processedAt?: string }): SavePayslipBatchRequest {
  return {
    paysId:      e.paysId,
    periodYear:  e.periodYear,
    periodMonth: e.periodMonth,
    fileName:    e.fileName,
    activityRef: e.activityRef ?? null,
    processedAt: e.processedAt ?? null,
    result:      e.result,
  };
}

const byNewest = (a: PayslipHistoryEntry, b: PayslipHistoryEntry) => b.processedAt.localeCompare(a.processedAt);

/**
 * Journal des lots traités — partagé par la liste (`/payroll/payslips`) et l'écran
 * d'import / rapport (`/payroll/payslips/:id`).
 *
 * Les lots sont enregistrés dans la base payroll (tables payslip_batches / payslip_lines,
 * GET / POST /api/payroll/payslip-batches). Le journal du navigateur d'avant ({@link HISTORY_KEY})
 * ne sert plus que de reprise : ses lots sont envoyés à la base au premier chargement puis
 * retirés du navigateur, et un lot dont l'enregistrement échoue y est gardé jusqu'au suivant.
 */
@Injectable({ providedIn: 'root' })
export class PayslipHistoryStore {
  private readonly svc = inject(PayslipBatchService);
  private readonly _entries = signal<PayslipHistoryEntry[]>([]);
  readonly entries = this._entries.asReadonly();
  readonly loading = signal(false);
  /** Ancien id (journal du navigateur) → id en base, pour qu'un rapport ouvert reste trouvé. */
  private readonly aliases = new Map<string, string>();
  private migrating = false;

  /** (Re)lit les lots en base, y ajoute ceux du navigateur pas encore repris, puis les reprend. */
  load(): Observable<void> {
    this.loading.set(true);
    return this.svc.listSaved().pipe(
      map(list => ({ saved: list.map(fromSaved), ok: true })),
      catchError(() => of({ saved: this._entries().filter(h => !this.isLocal(h)), ok: false })),
      tap(({ saved, ok }) => {
        this._entries.set([...saved, ...this.read()].sort(byNewest));
        this.loading.set(false);
        if (ok) this.migrateLocal();
      }),
      map(() => undefined),
    );
  }

  find(id: string | null): PayslipHistoryEntry | null {
    if (!id) return null;
    const key = this.aliases.get(id) ?? id;
    return this._entries().find(h => h.id === key) ?? null;
  }

  /** Lot en cours (ni remplacé ni supprimé) pour ce pays et ce mois. */
  findPeriod(paysId: number, year: number, month: number): PayslipHistoryEntry | null {
    return this._entries().find(h => isCurrent(h)
      && h.paysId === paysId && h.periodYear === year && h.periodMonth === month) ?? null;
  }

  /** Restaure un lot remplacé ou supprimé (base seulement), puis relit les lots : le lot en
   *  cours du même mois a pu passer en remplacé. */
  restore(id: string): Observable<PayslipHistoryEntry> {
    return this.svc.restore(id).pipe(
      map(fromSaved),
      concatMap(restored => this.load().pipe(map(() => restored))),
    );
  }

  /** Suppression logique (base seulement), puis relecture des lots. */
  delete(id: string): Observable<PayslipHistoryEntry> {
    return this.svc.delete(id).pipe(
      map(fromSaved),
      concatMap(deleted => this.load().pipe(map(() => deleted))),
    );
  }

  /** Le serveur marque l'ancien lot du mois comme remplacé : on reporte ce marquage ici,
   *  sans tout relire. */
  private applyReplacement(saved: PayslipHistoryEntry): void {
    if (!isCurrent(saved)) return;
    this._entries.update(list => list.map(h =>
      h.id !== saved.id && isCurrent(h) && h.paysId === saved.paysId
        && h.periodYear === saved.periodYear && h.periodMonth === saved.periodMonth
        ? { ...h, replacedById: saved.id, replacedAt: saved.processedAt }
        : h));
  }

  /**
   * Enregistre un lot en base. Si l'enregistrement échoue, le lot est gardé dans ce
   * navigateur (`saved: false`) et repris au prochain chargement de la liste.
   */
  add(entry: Omit<PayslipHistoryEntry, 'id' | 'processedAt'>, mode: 'REPLACE' | 'APPEND' = 'REPLACE',
  ): Observable<{ entry: PayslipHistoryEntry; saved: boolean }> {
    return this.svc.save({ ...toRequest(entry), mode }).pipe(
      map(b => {
        const saved = fromSaved(b);
        this._entries.update(list => [saved, ...list.filter(h => h.id !== saved.id)]);
        this.applyReplacement(saved);
        return { entry: saved, saved: true };
      }),
      catchError(() => of({ entry: this.addLocal(entry), saved: false })),
    );
  }

  /** Lots du navigateur → base, un par un ; chacun n'est retiré du navigateur qu'une fois enregistré. */
  private migrateLocal(): void {
    const pending = this.read();
    if (this.migrating || !pending.length) return;
    this.migrating = true;
    from(pending).pipe(
      concatMap(local => this.svc.save(toRequest(local)).pipe(
        tap(b => {
          const saved = fromSaved(b);
          this.aliases.set(local.id, saved.id);
          this.write(this.read().filter(h => h.id !== local.id));
          this._entries.update(list => [saved, ...list.filter(h => h.id !== local.id && h.id !== saved.id)].sort(byNewest));
          this.applyReplacement(saved);
        }),
        catchError(() => EMPTY),
      )),
      finalize(() => { this.migrating = false; }),
    ).subscribe();
  }

  private addLocal(entry: Omit<PayslipHistoryEntry, 'id' | 'processedAt'>): PayslipHistoryEntry {
    const full: PayslipHistoryEntry = { ...entry, id: `${Date.now()}`, processedAt: new Date().toISOString() };
    this.write([full, ...this.read()].slice(0, HISTORY_MAX));
    this._entries.update(list => [full, ...list]);
    return full;
  }

  /** Lot encore gardé dans le navigateur (pas encore enregistré en base). */
  private isLocal(h: PayslipHistoryEntry): boolean {
    return this.read().some(l => l.id === h.id);
  }

  private write(list: PayslipHistoryEntry[]): void {
    try {
      if (list.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
      else localStorage.removeItem(HISTORY_KEY);
    } catch { /* quota / private mode */ }
  }

  private read(): PayslipHistoryEntry[] {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
}

import type { BadgeVariant } from '@khalilrebhiitec/daf360';

import type { CandidateCostApprovalDto } from '../../core/candidate-simulation.service';
import type { HistoryEntry } from '../../shared/history/history-table.component';

/** Domaines du fil « Activité » des simulations candidat. */
export const CANDIDATE_ACTIVITY_BADGES: Record<string, BadgeVariant> = { SOUMISSION: 'primary', DECISION: 'success' };
export const CANDIDATE_ACTIVITY_ORDER = ['SOUMISSION', 'DECISION'];

/** Ids des auteurs (soumission RH, décision DAF) dont le nom est à lire. */
export function candidateActivityActorIds(history: CandidateCostApprovalDto[]): number[] {
  return [...new Set(history.flatMap(h => [h.submittedBy, h.approvedBy]).filter((x): x is number => x != null))];
}

/**
 * Chaque proposition au format du fil : soumise par la RH (salaire proposé, demandé, contrat),
 * puis la décision de la DAF (contre-proposition, commentaire). `reference` nomme le candidat
 * quand le fil en mélange plusieurs (liste) ; absent sur sa fiche.
 */
export function candidateActivityEntries(
  history: CandidateCostApprovalDto[],
  names: Record<number, string>,
  reference: string | null = null,
): HistoryEntry[] {
  const money = (v: number | null | undefined) => v == null ? null : String(v);
  const out: HistoryEntry[] = [];
  for (const h of history) {
    out.push({
      id: 'S-' + h.id, category: 'SOUMISSION', eventType: 'SUBMITTED',
      performedAt: h.submittedAt, userId: h.submittedBy, userName: names[h.submittedBy] ?? null,
      reference, comment: null,
      changes: [
        { field: 'proposedSalary', before: null, after: money(h.proposedSalary ?? h.salaireNetRh) },
        { field: 'candidateSalary', before: null, after: money(h.salaireNetCandidat) },
        { field: 'contractType', before: null, after: h.contractTypeLabel ?? h.contractTypeCode },
      ].filter(c => c.after != null),
    });
    if (h.approvedAt && h.status !== 'PENDING') {
      out.push({
        id: 'D-' + h.id, category: 'DECISION', eventType: h.status,
        performedAt: h.approvedAt, userId: h.approvedBy ?? null,
        userName: h.approvedBy != null ? names[h.approvedBy] ?? null : null,
        reference, comment: h.approvalNotes ?? null,
        changes: h.contrePropSalaire != null
          ? [{ field: 'counterSalary', before: null, after: String(h.contrePropSalaire) }] : [],
      });
    }
  }
  return out;
}

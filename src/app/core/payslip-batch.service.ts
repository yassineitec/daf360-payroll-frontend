import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpEvent } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export type PayslipPageStatus = 'SUCCESS' | 'ERROR' | 'UNIDENTIFIED' | 'DUPLICATE' | 'TO_VERIFY';

/** Mirrors PayslipPageResultDto (daf360-rh-service). */
export interface PayslipPageResult {
  pageNumber: number;
  matricule: string | null;
  /** TEXT = texte du PDF, OCR = page imprimée en dessin, lue par reconnaissance de caractères.
   *  Absent des lots traités avant le repli OCR (journal du navigateur). */
  readBy?: 'TEXT' | 'OCR' | null;
  employeeFullName: string | null;
  status: PayslipPageStatus;
  sharePointUrl: string | null;
  errorMessage: string | null;
  /** Montants imprimés sur la page (lus sur toutes les pages, quel que soit le statut) ;
   *  null = non trouvé. Absents des lots traités avant leur lecture (journal du navigateur). */
  grossSalary?: number | null;
  totalContributions?: number | null;
  netPay?: number | null;
}

/** Mirrors PayslipBatchResultDto (daf360-rh-service). */
export interface PayslipBatchResult {
  totalPages: number;
  successCount: number;
  errorCount: number;
  unidentifiedCount: number;
  duplicateCount: number;
  /** Matricule lu par OCR dont le nom du collaborateur n'est pas sur la page : non déposé.
   *  Absent des lots traités avant le repli OCR. */
  toVerifyCount?: number;
  details: PayslipPageResult[];
}

/** Lot enregistré dans la base payroll — miroir de PayslipBatchDtos.BatchDto (daf360-payroll-service). */
export interface SavedPayslipBatch {
  id: number;
  processedAt: string;
  paysId: number;
  paysLabel: string | null;
  paysIso: string | null;
  periodYear: number;
  periodMonth: number;
  fileName: string;
  activityRef: string | null;
  grossTotal: number | null;
  contributionsTotal: number | null;
  netTotal: number | null;
  createdBy: number | null;
  /** Lot qui l'a remplacé (même pays, même mois) ; null = lot en cours. */
  replacedById: number | null;
  replacedAt: string | null;
  /** Date de la suppression logique ; null = lot non supprimé. */
  deletedAt: string | null;
  result: PayslipBatchResult;
}

/** Corps de POST /api/payroll/payslip-batches. */
export interface SavePayslipBatchRequest {
  paysId: number;
  periodYear: number;
  periodMonth: number;
  fileName: string;
  activityRef?: string | null;
  /** Seulement pour reprendre un lot du journal du navigateur ; absent = maintenant. */
  processedAt?: string | null;
  result: PayslipBatchResult;
  /** REPLACE (défaut) : le lot devient le lot du mois. APPEND (« Compléter ») : ses fiches
   *  s'ajoutent à celles du lot en cours du mois (même matricule : la nouvelle gagne). */
  mode?: 'REPLACE' | 'APPEND';
}

/**
 * Le traitement appelle **directement l'API RH** (`hrApiUrl`), même montage que
 * {@link CandidateSimulationService}/{@link HrProfileService} : les collaborateurs, la
 * correspondance des matricules et le dépôt SharePoint appartiennent à daf360-rh-service.
 * Le résultat reçu est ensuite enregistré dans la base payroll (`payrollApiUrl`,
 * tables payslip_batches / payslip_lines), d'où la liste et le rapport le relisent.
 */
@Injectable({ providedIn: 'root' })
export class PayslipBatchService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.hrApiUrl}/api/hr`;
  private readonly payrollBase = `${environment.payrollApiUrl}/api/payroll/payslip-batches`;

  /** Lots enregistrés visibles par l'appelant, du plus récent au plus ancien. */
  listSaved(): Observable<SavedPayslipBatch[]> {
    return this.http.get<SavedPayslipBatch[]>(this.payrollBase);
  }

  /** Enregistre le résultat d'un traitement dans la base payroll. */
  save(body: SavePayslipBatchRequest): Observable<SavedPayslipBatch> {
    return this.http.post<SavedPayslipBatch>(this.payrollBase, body);
  }

  /** Lot remplacé : le remet en cours pour son pays et son mois. Lot supprimé : le remet là
   *  où il était (en cours si le mois n'en a pas, sinon parmi les remplacés). Base payroll seulement. */
  restore(id: number | string): Observable<SavedPayslipBatch> {
    return this.http.post<SavedPayslipBatch>(`${this.payrollBase}/${id}/restore`, null);
  }

  /** Suppression logique d'un lot (gardé dans l'audit payroll, restaurable). SharePoint ne bouge pas. */
  delete(id: number | string): Observable<SavedPayslipBatch> {
    return this.http.delete<SavedPayslipBatch>(`${this.payrollBase}/${id}`);
  }

  processBatch(
    file: File,
    paysId: number,
    periodYear: number,
    periodMonth: number,
    ref?: string | null,
  ): Observable<PayslipBatchResult> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('paysId', String(paysId));
    fd.append('periodYear', String(periodYear));
    fd.append('periodMonth', String(periodMonth));
    if (ref) fd.append('ref', ref);
    return this.http.post<PayslipBatchResult>(`${this.base}/payslips/process-batch`, fd);
  }

  /** Même envoi que `processBatch`, en flux d'événements HTTP (`reportProgress`) : la
   *  page suit l'envoi réel du fichier (`UploadProgress`) jusqu'à la réponse. Le
   *  traitement côté serveur, lui, ne renvoie aucun avancement. */
  processBatchWithProgress(
    file: File,
    paysId: number,
    periodYear: number,
    periodMonth: number,
    ref?: string | null,
  ): Observable<HttpEvent<PayslipBatchResult>> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('paysId', String(paysId));
    fd.append('periodYear', String(periodYear));
    fd.append('periodMonth', String(periodMonth));
    if (ref) fd.append('ref', ref);
    return this.http.post<PayslipBatchResult>(`${this.base}/payslips/process-batch`, fd,
      { reportProgress: true, observe: 'events' });
  }

  /** « Activité » d'UN lot : son traitement et ses exports. */
  activity(ref: string): Observable<import('../shared/history/history-table.component').HistoryEntry[]> {
    return this.http.get<import('../shared/history/history-table.component').HistoryEntry[]>(
      `${this.base}/payslips/activity`, { params: { ref } });
  }

  /** Note l'export du rapport d'un lot dans son « Activité » (l'export lui-même est local). */
  logExport(ref: string, paysId: number, fileName: string): Observable<void> {
    return this.http.post<void>(`${this.base}/payslips/activity/export`, null,
      { params: { ref, paysId: String(paysId), fileName } });
  }
}

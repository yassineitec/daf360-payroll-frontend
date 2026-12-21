import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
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

/**
 * Calls **directly into the RH API** (`hrApiUrl`), same mounting as
 * {@link CandidateSimulationService}/{@link HrProfileService}: the employee data, the
 * "Matricule" matching and the SharePoint upload all belong to daf360-rh-service (it owns
 * employee_profiles and the HR SharePoint tree) — nothing about payslip processing is
 * replicated into the payroll database. This app only triggers the batch and reads the
 * report back.
 */
@Injectable({ providedIn: 'root' })
export class PayslipBatchService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.hrApiUrl}/api/hr`;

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

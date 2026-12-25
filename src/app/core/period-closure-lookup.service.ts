import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, shareReplay } from 'rxjs';
import { PayrollApiService, type PeriodClosureMonthDto } from './payroll-api.service';

/**
 * « Ce mois est-il clôturé ? » pour les pop-up « Calculer la paie » (V46). Une lecture par
 * (pays, année), gardée pour la session de l'application ; invalidée (`forget`) à chaque
 * ouverture d'une pop-up « Calculer la paie », sur un 409 et après une clôture/réouverture.
 * Une erreur (droit manquant, service injoignable) répond « inconnu » (null) et n'est pas
 * mise en cache : le serveur reste l'autorité et renverra 409 si le mois est clôturé.
 */
@Injectable({ providedIn: 'root' })
export class PeriodClosureLookupService {
  private readonly api = inject(PayrollApiService);
  private readonly cache = new Map<string, Observable<PeriodClosureMonthDto[] | null>>();

  month(paysId: number, year: number, month: number): Observable<PeriodClosureMonthDto | null> {
    const key = `${paysId}-${year}`;
    let year$ = this.cache.get(key);
    if (!year$) {
      year$ = this.api.getPeriodClosures(paysId, year).pipe(
        catchError(() => { this.cache.delete(key); return of(null); }),
        shareReplay(1),
      );
      this.cache.set(key, year$);
    }
    return year$.pipe(map(list => list?.find(m => m.month === month) ?? null));
  }

  forget(paysId: number, year: number): void {
    this.cache.delete(`${paysId}-${year}`);
  }
}

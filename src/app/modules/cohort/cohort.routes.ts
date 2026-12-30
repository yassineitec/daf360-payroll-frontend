import { Routes, UrlMatcher, UrlMatchResult } from '@angular/router';
import { toSimulationHistoryGuard } from '../../shared/simulation-history/simulation-history';

/**
 * `new`, `:id` et `:id/edit` sur UNE seule route, comme `simulatorMatcher` : le composant
 * n'est pas recréé entre « Simuler » → résultat → « Modifier la simulation », le formulaire
 * rempli reste en place.
 */
const cohortMatcher: UrlMatcher = (segments): UrlMatchResult | null => {
  const [first, second] = segments;
  if (!first || segments.length > 2) return null;
  if (segments.length === 1) {
    return /^(new|\d+)$/.test(first.path) ? { consumed: segments, posParams: { id: first } } : null;
  }
  return /^\d+$/.test(first.path) && second.path === 'edit'
    ? { consumed: segments, posParams: { id: first, edit: second } }
    : null;
};

/**
 * Même parcours que le simulateur (/payroll/simulator) :
 *   ''          → liste des simulations cohorte (historique de ce navigateur) ;
 *   'new'       → formulaire en 2 étapes (Périmètre, Modification) ;
 *   ':id'       → fiche résultat ;
 *   ':id/edit'  → formulaire pré-rempli avec la simulation `:id`.
 */
export const COHORT_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    // Liste → historique unique /payroll/simulations (2026-12-28).
    canActivate: [toSimulationHistoryGuard],
    children: [],
  },
  {
    matcher: cohortMatcher,
    loadComponent: () =>
      import('./cohort.component').then(m => m.CohortComponent),
  },
];

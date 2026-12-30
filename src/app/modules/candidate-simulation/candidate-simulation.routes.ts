import { Routes } from '@angular/router';
import { toSimulationHistoryGuard } from '../../shared/simulation-history/simulation-history';

/**
 *   ''              → liste des candidats (filtres, KPI, cartes/tableau) ;
 *   ':candidateId'  → fiche candidat, rechargeable et partageable par son URL.
 */
export const CANDIDATE_SIMULATION_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    // Liste → historique unique /payroll/simulations (2026-12-28).
    canActivate: [toSimulationHistoryGuard],
    children: [],
  },
  {
    path: ':candidateId',
    loadComponent: () => import('./candidate-simulation-detail.component').then(m => m.CandidateSimulationDetailComponent),
  },
];

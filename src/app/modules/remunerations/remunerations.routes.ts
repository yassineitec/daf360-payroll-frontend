import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import type { RemunerationEmployeeComponent } from './remuneration-employee.component';

export const REMUNERATIONS_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./remuneration-list.component').then(m => m.RemunerationListComponent) },
  {
    path: ':userId',
    loadComponent: () => import('./remuneration-employee.component').then(m => m.RemunerationEmployeeComponent),
    // Modifications non enregistrées du paramétrage : confirmation avant de quitter.
    canDeactivate: [(c: RemunerationEmployeeComponent) => c.canLeave()],
  },
];

/**
 * Anciennes adresses (2026-12-28) → « Rémunérations ». `/payroll/employee-config[/:id]` et
 * `/payroll/engine-results[/:id]` gardent leurs paramètres ; la fiche s'ouvre sur la partie
 * correspondante (`?tab=paie` pour la charge salariale).
 */
export function toRemunerationsGuard(section: 'remuneration' | 'charge'): CanActivateFn {
  return (_route, state) => {
    const router = inject(Router);
    const tree = router.parseUrl(state.url);
    const path = state.url.split(/[?#]/)[0].replace(/\/$/, '');
    const target = path.replace(/\/(employee-config|engine-results)(?=\/|$)/, '/remunerations');
    const next = router.parseUrl(target);
    const isDetail = /\/remunerations\/[^/]+$/.test(target);
    next.queryParams = {
      ...tree.queryParams,
      ...(isDetail && section === 'charge' ? { tab: 'paie' } : {}),
    };
    return next;
  };
}

import { Routes } from '@angular/router';

/** `/payroll/period-closure` — gated on PAYROLL_PERIOD_CLOSURE_VIEW_PERMISSIONS in app.routes. */
export const PERIOD_CLOSURE_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./period-closure.component').then(m => m.PeriodClosureComponent),
  },
];

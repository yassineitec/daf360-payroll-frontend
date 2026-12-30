import { Routes } from '@angular/router';
import { DOCUMENT, inject, provideEnvironmentInitializer } from '@angular/core';
import { installPopupNumberArrowKeys } from './shared/number-arrow-keys';
import {
  TranslateService, TranslateLoader, provideChildTranslateService,
} from '@ngx-translate/core';
import { authGuard } from './core/auth.guard';
import { InlineTranslateLoader, PAYROLL_TRANSLATIONS } from './core/inline-translate.loader';
import { PayrollShellComponent } from './layout/payroll-shell.component';
import { provideDafAccess, permissionGuard } from '@khalilrebhiitec/daf360';
import {
  PAYROLL_BUDGET_PERMISSIONS,
  PAYROLL_EMPLOYEE_CONFIG_PERMISSIONS,
  PAYROLL_PAYSLIPS_PERMISSIONS,
  PAYROLL_PERIOD_CLOSURE_VIEW_PERMISSIONS,
  PAYROLL_SALARY_ADVANCES_PERMISSIONS,
  PAYROLL_SIMULATOR_PERMISSIONS,
} from './core/payroll-nav';
import { payrollLandingGuard } from './core/payroll-landing.guard';
import { toRemunerationsGuard } from './modules/remunerations/remunerations.routes';
import { REMUNERATIONS_PERMISSIONS } from './modules/remunerations/remuneration-section';
import { SIMULATION_HISTORY_PERMISSIONS } from './shared/simulation-history/simulation-history';
import { environment } from '../environments/environment';

/**
 * Remplit le magasin isolé dès la création du sous-arbre, pour que `translate.instant()`
 * appelé dans un `computed` rende déjà le libellé et non la clé — `use()` est asynchrone et
 * les premiers rendus (badges, étapes, options radio) partent avant sa résolution.
 */
function registerTranslations(): void {
  const translate = inject(TranslateService);
  translate.setTranslation('fr', PAYROLL_TRANSLATIONS['fr'], true);
  translate.setTranslation('en', PAYROLL_TRANSLATIONS['en'], true);
  if (!translate.getCurrentLang()) translate.use('fr');
}

export const routes: Routes = [
  // Pas de redirection racine ici : la valeur par défaut est déclarée sur les enfants
  // (`'' → simulator`, en fin de liste), comme dans facturation et log. Il y avait
  // `{ path: '', redirectTo: '', pathMatch: 'full' }`, une route qui se redirigeait vers
  // elle-même — supprimée parce qu'elle est fautive en soi, mais ce n'était PAS la cause du
  // NG0203 : celui-ci persistait après. Voir `core/auth.guard.ts` pour la vraie raison.
  {
    path: '',
    component: PayrollShellComponent,
    canActivate: [authGuard],
       providers: [
          // Feeds the lib permission guard: unauthenticated → shell login; a permission
          // denial → the shell's /forbidden page (federation shares one Router).
          ...provideDafAccess({
            loginRedirect: () => { window.location.href = environment.shellUrl || '/'; },
            forbiddenRoute: '/forbidden',
          }),
          // `TranslateService` isolé pour tout le sous-arbre paie, comme dans facturation :
          // le magasin de clés est propre au module (les clés `PAYROLL.*` n'écrasent pas
          // celles du shell hôte) tandis que `use()` / `currentLang` continuent de déléguer
          // à la racine — le module suit donc le sélecteur de langue du shell.
          ...provideChildTranslateService({
            loader: { provide: TranslateLoader, useClass: InlineTranslateLoader },
          }),
          provideEnvironmentInitializer(() => registerTranslations()),
          // ↑ / ↓ dans les champs chiffrés de toutes les pop-ups payroll (shared/number-arrow-keys).
          provideEnvironmentInitializer(() => installPopupNumberArrowKeys(inject(DOCUMENT))),
        ],
    children: [
      // Nine modules are enabled; each route here must have a matching sidebar entry in
      // `core/payroll-nav.ts`. If a screen has to be switched off, comment out BOTH.
      // `admin` is the parameter-sets module, grown into the administration home;
      // `parameter-sets` only redirects there.
      //
      // Every live route carries `permissionGuard` + `data.permissions`, using the same
      // code lists the sidebar filters on (`core/payroll-nav.ts`). The module had no route
      // guards at all until now — nav-only gating, so a typed URL walked straight into a
      // page that then collected 403s from every call.
      // Accueil — no permission guard, it only links to the screens the user can open.
      {
        path: 'accueil',
        loadChildren: () =>
          import('./modules/home/home.routes').then(m => m.HOME_ROUTES),
      },
      // « Historique » des simulations (sidebar) : une seule liste, individuelles, cohortes et
      // offres mêlées ; les anciennes listes redirigent ici.
      {
        path: 'simulations',
        pathMatch: 'full',
        canActivate: [permissionGuard],
        data: { permissions: SIMULATION_HISTORY_PERMISSIONS },
        loadComponent: () =>
          import('./shared/simulation-history/simulation-history-page.component').then(m => m.SimulationHistoryPageComponent),
      },
      {
        path: 'simulator',
        canActivate: [permissionGuard],
        data: { permissions: PAYROLL_SIMULATOR_PERMISSIONS },
        loadChildren: () =>
          import('./modules/simulator/simulator.routes').then(m => m.SIMULATOR_ROUTES),
      },
      {
        path: 'payslips',
        canActivate: [permissionGuard],
        data: { permissions: PAYROLL_PAYSLIPS_PERMISSIONS },
        loadChildren: () =>
          import('./modules/payslips/payslips.routes').then(m => m.PAYSLIPS_ROUTES),
      },
      // « Rémunérations » (2026-12-28) : paramétrage (ex-employee-config) et charge salariale
      // (ex-engine-results) réunis — une liste, une fiche (onglet « Paie calculée » = `?tab=paie`).
      {
        path: 'remunerations',
        canActivate: [permissionGuard],
        data: { permissions: REMUNERATIONS_PERMISSIONS },
        loadChildren: () =>
          import('./modules/remunerations/remunerations.routes').then(m => m.REMUNERATIONS_ROUTES),
      },
      // Anciennes adresses → « Rémunérations » (favoris, liens partagés).
      { path: 'employee-config', pathMatch: 'full', canActivate: [toRemunerationsGuard('remuneration')], children: [] },
      { path: 'employee-config/:userId', canActivate: [toRemunerationsGuard('remuneration')], children: [] },
      {
        path: 'salary-advances',
        canActivate: [permissionGuard],
        data: { permissions: PAYROLL_SALARY_ADVANCES_PERMISSIONS },
        loadChildren: () =>
          import('./modules/salary-advances/salary-advances.routes').then(m => m.SALARY_ADVANCES_ROUTES),
      },
      {
        path: 'period-closure',
        canActivate: [permissionGuard],
        data: { permissions: PAYROLL_PERIOD_CLOSURE_VIEW_PERMISSIONS },
        loadChildren: () =>
          import('./modules/period-closure/period-closure.routes').then(m => m.PERIOD_CLOSURE_ROUTES),
      },

      // ── Keep in sync with core/payroll-nav.ts ─────────────────────────────────
      {
        path: 'cohort',
        canActivate: [permissionGuard],
        data: { permissions: ['PAYROLL_RUN_SIMULATION'] },
        loadChildren: () =>
          import('./modules/cohort/cohort.routes').then(m => m.COHORT_ROUTES),
      },
      {
        path: 'calibration',
        canActivate: [permissionGuard],
        data: { permissions: ['PAYROLL_RUN_CALIBRATION'] },
        loadChildren: () =>
          import('./modules/calibration/calibration.routes').then(m => m.CALIBRATION_ROUTES),
      },
      // Administration de la paie — accueil en cartes (jeux de paramètres, pays, rubriques,
      // avantages, règles des avances, journal…), comme /rh/admin. Le module garde son
      // dossier `parameter-sets`, dont il est issu.
      {
        path: 'admin',
        canActivate: [permissionGuard],
        data: { permissions: ['PAYROLL_VIEW_PARAMSET'] },
        loadChildren: () =>
          import('./modules/parameter-sets/parameter-sets.routes').then(m => m.PARAMETER_SETS_ROUTES),
      },
      // Ancienne adresse : favoris et liens partagés. La redirection garde `?tab=`, `?pays=`
      // et `?set=`.
      { path: 'parameter-sets', redirectTo: 'admin', pathMatch: 'full' },
      {
        path: 'budget',
        canActivate: [permissionGuard],
        data: { permissions: PAYROLL_BUDGET_PERMISSIONS },
        loadChildren: () =>
          import('./modules/budget/budget.routes').then(m => m.BUDGET_ROUTES),
      },
      // `/payroll/engine-run` supprimée le 2026-11-06 : le calcul se lance depuis « Charge
      // salariale » (pop-up par collaborateur, calcul groupé par pays). Ancien lien → la liste.
      { path: 'engine-run', redirectTo: 'remunerations', pathMatch: 'full' },
      { path: 'engine-results', pathMatch: 'full', canActivate: [toRemunerationsGuard('charge')], children: [] },
      { path: 'engine-results/:employeeId', canActivate: [toRemunerationsGuard('charge')], children: [] },
      {
        path: 'candidate-simulation',
        canActivate: [permissionGuard],
        data: { permissions: ['PAYROLL_VIEW_RESULTS'] },
        loadChildren: () =>
          import('./modules/candidate-simulation/candidate-simulation.routes').then(m => m.CANDIDATE_SIMULATION_ROUTES),
      },

      // « Aide & guides » : FAQ, documentation et guides des pages paie (même page que RH et
      // Finance). Ouverte à tous — elle ne montre que les pages que l'utilisateur peut voir.
      {
        path: 'aide',
        loadComponent: () =>
          import('./modules/help/help.component').then(m => m.HelpComponent),
      },

      // Landing route — resolved, not a static `redirectTo: 'simulator'`, so a user who
      // only holds the admin codes isn't bounced to /forbidden by the link the shell just
      // offered them. See `core/payroll-landing.guard.ts`.
      { path: '', pathMatch: 'full', canActivate: [payrollLandingGuard], children: [] },
      // A URL of a switched-off module (`/payroll/budget`, a stale bookmark) goes through
      // the same resolution rather than the shell's 404 — the module still exists, it is
      // just not exposed. The guard always returns a UrlTree, so `children: []` is never
      // rendered.
      { path: '**', canActivate: [payrollLandingGuard], children: [] },
    ],
  },
];

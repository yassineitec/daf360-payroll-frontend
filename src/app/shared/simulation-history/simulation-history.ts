import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PermissionService } from '@khalilrebhiitec/daf360';
import { UserStore } from '../../core/user.store';
import { PAYROLL_SIMULATOR_PERMISSIONS } from '../../core/payroll-nav';

/**
 * « Historique » des simulations (groupe « Simulation de paie » de la sidebar, 2026-12-28) :
 * une seule entrée de menu, trois onglets en haut de page — chacun reste sa propre page,
 * avec son adresse (favoris, liens partagés, retour arrière) :
 *
 *   Individuelle → /payroll/simulator              (simulations individuelles enregistrées)
 *   Cohorte      → /payroll/cohort                 (simulations cohorte enregistrées)
 *   Offres       → /payroll/candidate-simulation   (négociations candidats venues de RH)
 *
 * Les permissions sont celles des routes (`app.routes.ts`) : un onglet n'est proposé que si
 * sa page s'ouvre.
 */
export type SimulationHistoryTab = 'individual' | 'cohort' | 'offers';

export interface SimulationHistoryTabDef {
  id: SimulationHistoryTab;
  labelKey: string;
  icon: string;
  /** Adresse absolue de la page de l'onglet. */
  url: string;
  permissions: string[];
}

export const SIMULATION_HISTORY_TABS: SimulationHistoryTabDef[] = [
  { id: 'individual', labelKey: 'PAYROLL.SIM_HISTORY.TAB.INDIVIDUAL', icon: 'person',
    url: '/payroll/simulator', permissions: PAYROLL_SIMULATOR_PERMISSIONS },
  { id: 'cohort', labelKey: 'PAYROLL.SIM_HISTORY.TAB.COHORT', icon: 'groups',
    url: '/payroll/cohort', permissions: ['PAYROLL_RUN_SIMULATION'] },
  { id: 'offers', labelKey: 'PAYROLL.SIM_HISTORY.TAB.OFFERS', icon: 'handshake',
    url: '/payroll/candidate-simulation', permissions: ['PAYROLL_VIEW_RESULTS'] },
];

/** Union des codes des onglets : l'entrée « Historique » de la sidebar s'affiche avec l'un d'eux. */
export const SIMULATION_HISTORY_PERMISSIONS = [
  ...new Set(SIMULATION_HISTORY_TABS.flatMap(t => t.permissions)),
];

/** Types de simulation proposés par « Nouvelle simulation ». */
export const NEW_SIMULATION_CHOICES = [
  { id: 'individual', labelKey: 'PAYROLL.SIM_HISTORY.NEW.INDIVIDUAL', icon: 'person',
    url: '/payroll/simulator/new', permissions: PAYROLL_SIMULATOR_PERMISSIONS },
  { id: 'cohort', labelKey: 'PAYROLL.SIM_HISTORY.NEW.COHORT', icon: 'groups',
    url: '/payroll/cohort/new', permissions: ['PAYROLL_RUN_SIMULATION'] },
] as const;

export function canOpen(store: UserStore, permissions: readonly string[]): boolean {
  return !permissions.length || permissions.some(code => store.hasPermission(code));
}

/**
 * Anciennes listes (`/payroll/simulator`, `/payroll/cohort`, `/payroll/candidate-simulation`)
 * → l'historique unique `/payroll/simulations` (2026-12-28). Les fiches (`:id`, `new`…) restent.
 */
export const toSimulationHistoryGuard: CanActivateFn = (_route, state) => {
  const path = state.url.split(/[?#]/)[0].replace(/\/$/, '');
  return inject(Router).parseUrl(path.replace(/[^/]+$/, 'simulations'));
};

/**
 * Ancienne redirection de `/payroll/simulations` vers le premier onglet (plus utilisée).
 */
export const simulationHistoryRedirectGuard: CanActivateFn = (route, state) => {
  // Même `PermissionService` que le `permissionGuard` des pages cibles : jamais de désaccord.
  const perms  = inject(PermissionService);
  const router = inject(Router);
  const tab = SIMULATION_HISTORY_TABS.find(t => !t.permissions.length || perms.hasAny(t.permissions));
  if (!tab) return router.parseUrl('/forbidden');
  // Préfixe de l'URL visitée (fédéré : /payroll, standalone : racine), comme payrollLandingGuard.
  const visited = state.url.split(/[?#]/)[0].split('/').filter(Boolean);
  const base    = visited.slice(0, visited.length - route.url.length);
  const segment = tab.url.split('/').pop()!;
  return router.parseUrl('/' + [...base, segment].join('/'));
};

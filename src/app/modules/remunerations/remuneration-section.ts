/**
 * « Rémunérations » (2026-12-28) : paramétrage de paie (ex-/payroll/employee-config) et
 * charge salariale (ex-/payroll/engine-results) réunis — une liste, une fiche
 * (`/payroll/remunerations/:userId`) dont l'onglet « Paie calculée » (`?tab=paie`) affiche
 * les calculs du collaborateur.
 */

/** Codes du paramétrage. */
export const REMUNERATION_CONFIG_PERMISSIONS = ['PAYROLL_VIEW_EMPLOYEE_CONFIG', 'PAYROLL_MANAGE_EMPLOYEE_CONFIG'];
/** Codes des calculs (onglet « Paie calculée »). */
export const REMUNERATION_CHARGE_PERMISSIONS = ['PAYROLL_VIEW_RESULTS'];
/** La page s'ouvre avec l'un ou l'autre. */
export const REMUNERATIONS_PERMISSIONS = [...REMUNERATION_CONFIG_PERMISSIONS, ...REMUNERATION_CHARGE_PERMISSIONS];

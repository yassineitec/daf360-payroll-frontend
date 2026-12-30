import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../core/module-zone';
import { TableSort } from '../../shared/table-tools';

/** La liste `/payroll/simulator` telle que l'utilisateur l'a laissée. */
export interface SimulatorListState {
  searchText:     string;
  paysFilter:     number | null;
  contractFilter: string | string[] | null;
  subjectFilter:  string | null;
  modeFilter:     string | null;
  partialOnly:    boolean;
  sort:           TableSort | null;
  page:           number;
  pageSize:       number;
  /** Vue choisie dans la barre : tableau (`list`) ou cartes (`grid`). */
  viewMode:       'list' | 'grid';
}

/**
 * Mémorise les filtres de la liste pour que le retour depuis une fiche ou le formulaire
 * (fil d'Ariane, « Retour à la liste ») la retrouve telle qu'on l'a quittée — même principe
 * que `EmployeeConfigListStateService`. En mémoire seulement, et effacé quand on quitte
 * le module Paie.
 */
@Injectable({ providedIn: 'root' })
export class SimulatorListStateService {
  private state: SimulatorListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: SimulatorListState): void {
    this.state = state;
  }

  restore(): SimulatorListState | null {
    return this.state;
  }
}

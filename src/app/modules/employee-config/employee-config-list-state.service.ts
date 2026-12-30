import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../core/module-zone';
import { TableSort } from '../../shared/table-tools';

/** Tout ce qui décrit la liste « Salaires des collaborateurs » telle que l'utilisateur l'a laissée. */
export interface EmployeeConfigListState {
  searchText:       string;
  /** Plus restauré : le pays vient des drapeaux de la barre. */
  paysFilter?:      number | string | null;
  statusFilter:     string | string[] | null;
  departmentFilter: string | string[] | null;
  contractFilter:   string | string[] | null;
  viewMode:         'grid' | 'list';
  employeeSort:     TableSort | null;
  page:             number;
  pageSize:         number;
}

/**
 * Mémorise les filtres de la liste pour que le retour depuis la configuration d'un
 * collaborateur (fil d'Ariane) retrouve la liste telle qu'on l'a quittée.
 *
 * Volontairement en mémoire seulement : un rechargement (F5) repart d'une liste propre.
 * Changer de module (accueil du shell, autre module) efface l'état ; toute page du
 * module le garde, et revenir par le menu retrouve l'ancien filtre.
 */
@Injectable({ providedIn: 'root' })
export class EmployeeConfigListStateService {
  private state: EmployeeConfigListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: EmployeeConfigListState): void {
    this.state = state;
  }

  restore(): EmployeeConfigListState | null {
    return this.state;
  }
}

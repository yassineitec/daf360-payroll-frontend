import { Injectable } from '@angular/core';
import { clearOnModuleExit } from '../../core/module-zone';
import { CandidateSimulationSummaryDto } from '../../core/candidate-simulation.service';
import { TableSort } from '../../shared/table-tools';

/** La liste `/payroll/candidate-simulation` telle que l'utilisateur l'a laissée. */
export interface CandidateSimulationListState {
  /** Drapeaux au moment de l'ouverture d'une fiche — plus restauré (ils viennent de la barre). */
  paysId:         number | string | null;
  searchText:     string;
  statusFilter:   string | string[];
  positionFilter: string | string[] | null;
  locationFilter: string | string[] | null;
  submittedFilter: Date[] | null;
  sort:           TableSort | null;
  page:           number;
  pageSize:       number;
  viewMode:       'grid' | 'list';
  /** Liste déjà chargée — la fiche s'en sert pour afficher l'en-tête sans attendre. */
  candidates:     CandidateSimulationSummaryDto[];
}

/**
 * Mémorise filtres et pays pour que « Retour à la liste » (ou le fil d'Ariane) retrouve la
 * liste telle qu'on l'a quittée — même principe que `SimulatorListStateService`. En mémoire
 * seulement, effacé quand on quitte le module Paie.
 */
@Injectable({ providedIn: 'root' })
export class CandidateSimulationListStateService {
  private state: CandidateSimulationListState | null = null;

  constructor() {
    clearOnModuleExit(() => { this.state = null; });
  }

  save(state: CandidateSimulationListState): void {
    this.state = state;
  }

  restore(): CandidateSimulationListState | null {
    return this.state;
  }

  /** Résumé d'un candidat de la dernière liste chargée, s'il y figure. */
  candidate(id: number): CandidateSimulationSummaryDto | undefined {
    return this.state?.candidates.find(c => c.candidateId === id);
  }
}

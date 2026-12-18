import { Injectable, Injector, WritableSignal, effect, inject } from '@angular/core';
import { clearOnModuleExit } from './module-zone';

/**
 * Mémoire des filtres des pages Paie qui n'ont pas leur propre service d'état (cohortes, bulletins, avances…).
 * Une entrée par page (clé libre).
 *
 * Même règle que les autres listes du module : toute page Paie garde la mémoire, changer de
 * module (accueil du shell, RH, Finance) l'efface, un rechargement (F5) repart propre.
 */
@Injectable({ providedIn: 'root' })
export class PayrollPageStateService {
  private readonly state = new Map<string, Record<string, unknown>>();

  constructor() {
    clearOnModuleExit(() => { this.state.clear(); });
  }

  save(key: string, values: Record<string, unknown>): void {
    this.state.set(key, values);
  }

  restore(key: string): Record<string, unknown> | null {
    return this.state.get(key) ?? null;
  }
}

/**
 * Fait mémoriser à une page les signaux qui décrivent sa vue — recherche, filtres, tri,
 * page, vue — et les lui rend quand elle renaît.
 *
 * En initialiseur de champ (APRÈS la déclaration des signaux) : la restauration a lieu à
 * la construction, avant `ngOnInit` et le premier rendu.
 *
 *   private readonly memory = rememberPageState('missions.list', {
 *     search: this.search, statusFilter: this.statusFilter, currentPage: this.currentPage,
 *   });
 *
 * Depuis `ngOnInit` (clé connue seulement à ce moment, ou valeurs par défaut posées là),
 * passer `injector` : la restauration écrase alors les défauts, puis l'enregistrement suit.
 *
 * Retourne `true` si un état a été restauré. Seuls des `WritableSignal` ; jamais la
 * sélection en cours ni un panneau/détail ouvert.
 */
export function rememberPageState(
  key: string,
  signals: Record<string, WritableSignal<any>>,
  injector?: Injector,
): boolean {
  const store = (injector ?? inject(Injector)).get(PayrollPageStateService);

  const saved = store.restore(key);
  if (saved) {
    for (const [name, sig] of Object.entries(signals)) {
      if (name in saved) sig.set(saved[name]);
    }
  }

  // Premier passage après la restauration : il réécrit l'état restauré, tel quel.
  effect(() => {
    store.save(key, Object.fromEntries(
      Object.entries(signals).map(([name, sig]) => [name, sig()])));
  }, injector ? { injector } : undefined);

  return saved != null;
}

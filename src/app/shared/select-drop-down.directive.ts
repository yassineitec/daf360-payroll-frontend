import { DestroyRef, Directive, effect, inject } from '@angular/core';
import { SelectComponent } from '@khalilrebhiitec/daf360';

/** Ce que la directive lit du `daf-select` de la lib (membres non publics, voir plus bas). */
interface SelectInternals {
  open: () => boolean;
  positioned: () => boolean;
  dropdownTop: { set(v: number): void };
  dropdownRef: () => { nativeElement: HTMLElement } | undefined;
  triggerEl: () => HTMLElement | null;
  updatePosition: () => void;
}

/**
 * `<daf-select dropDown …>` — la liste s'ouvre toujours SOUS le champ (2026-12-23, demande
 * utilisateur sur /payroll/cohort/new).
 *
 * La lib bascule le panneau au-dessus du champ dès qu'il manque de place dessous, et
 * `SelectConfig` n'a pas d'option pour l'en empêcher. On ne touche pas à la lib
 * (node_modules) : la directive enveloppe le placement de CE select pour reposer le panneau
 * sous le champ, en réduisant la hauteur de la liste d'options à la place restante pour que
 * le pied (« Terminer ») reste à l'écran. S'il déborde encore, on fait défiler la page de ce
 * qui manque ; la lib suit le défilement (`scroll` en capture). Avec moins de ~3 lignes de
 * place dessous, on laisse la lib l'ouvrir au-dessus plutôt que de le couper.
 *
 * Membres internes de `SelectComponent` (lib 5.26) : `updatePosition`, `triggerEl`,
 * `dropdownTop`, `dropdownRef`, `open`, `positioned`. Si une version de la lib les
 * renomme, la directive ne fait plus rien et la lib revient à son comportement habituel.
 */
@Directive({ selector: 'daf-select[dropDown]', standalone: true })
export class SelectDropDownDirective {
  private readonly select = inject(SelectComponent, { self: true }) as unknown as SelectInternals;

  constructor() {
    const s = this.select;
    if (typeof s.updatePosition !== 'function' || typeof s.triggerEl !== 'function') return;

    const original = s.updatePosition.bind(s);
    s.updatePosition = () => {
      original();
      const trigger = s.triggerEl();
      const panel = s.dropdownRef()?.nativeElement;
      if (!trigger || !panel) return;
      const top = trigger.getBoundingClientRect().bottom + 4;
      const available = window.innerHeight - top - 8;
      // Seule la liste d'options (`ul`, max-h-52 dans la lib) rétrécit : recherche,
      // « Tout sélectionner » et le pied (compteur + « Terminer ») restent visibles.
      const list = panel.querySelector<HTMLElement>('ul[role="listbox"]');
      if (list) list.style.maxHeight = '';
      const fixed = panel.offsetHeight - (list?.offsetHeight ?? 0);
      // Vraiment trop peu de place dessous (moins de ~3 lignes) : on laisse la lib l'ouvrir
      // au-dessus plutôt que de couper le panneau.
      if (available < fixed + MIN_LIST_PX) return;
      if (list) list.style.maxHeight = `${Math.min(LIB_LIST_MAX_PX, available - fixed)}px`;
      s.dropdownTop.set(top);
    };

    // À l'ouverture, une fois le panneau placé : faire défiler la page s'il dépasse en bas.
    const ref = effect(() => {
      if (!s.open() || !s.positioned()) return;
      requestAnimationFrame(() => {
        const panel = s.dropdownRef()?.nativeElement;
        if (!panel) return;
        const overflow = panel.getBoundingClientRect().bottom - window.innerHeight + 8;
        if (overflow > 0) scrollParentOf(s.triggerEl()).scrollBy({ top: overflow, behavior: 'smooth' });
      });
    });
    inject(DestroyRef).onDestroy(() => ref.destroy());
  }
}

/** Hauteur max de la liste dans la lib (`max-h-52` = 13rem). */
const LIB_LIST_MAX_PX = 208;
/** En dessous, la liste n'est plus utilisable : on laisse la lib ouvrir vers le haut. */
const MIN_LIST_PX = 96;

/** Premier ancêtre qui défile verticalement, sinon la fenêtre. */
function scrollParentOf(el: HTMLElement | null): HTMLElement | Window {
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return window;
}

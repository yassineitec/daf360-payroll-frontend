/**
 * Flèches ↑ / ↓ dans les champs chiffrés des pop-ups payroll : désactivées.
 *
 * Les champs `type="number"` des pop-ups n'ont pas d'ascenseur visible (masqué partout) ; par
 * choix, les flèches du clavier ne changent pas non plus la valeur — elle ne bouge qu'à la
 * frappe. Le navigateur, lui, l'incrémenterait (et la flèche bas passerait de 0 à -1) : on
 * l'en empêche partout de la même façon.
 */

/** Sélecteur des pop-ups : celles de la lib (`ModalService`) et les calculatrices faites main. */
const POPUP_SELECTOR = 'daf-modal-host, .calc-dialog, [role="dialog"]';

/** Bloque ↑ / ↓ dans un champ chiffré. Retourne true si la touche a été bloquée. */
export function blockNumberArrows(e: KeyboardEvent): boolean {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
  const el = e.target as HTMLInputElement | null;
  if (!el || el.tagName !== 'INPUT' || el.type !== 'number') return false;
  e.preventDefault();
  return true;
}

/**
 * Écouteur unique sur le document (une seule fois, même si le module est rechargé par le shell),
 * limité aux champs d'une pop-up.
 */
export function installPopupNumberArrowKeys(doc: Document): void {
  const w = doc.defaultView as (Window & { __payrollNumberArrows?: boolean }) | null;
  if (!w || w.__payrollNumberArrows) return;
  w.__payrollNumberArrows = true;
  doc.addEventListener('keydown', (e: KeyboardEvent) => {
    const target = e.target as Element | null;
    if (!target?.closest?.(POPUP_SELECTOR)) return;
    blockNumberArrows(e);
  });
}

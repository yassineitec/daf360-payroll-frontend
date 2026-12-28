import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, TableAction, TableColumn, TableRow,
} from '@khalilrebhiitec/daf360';

/** Largeur de la colonne du menu ⋮ — la même sur tous les tableaux Payroll. */
export const ROW_MENU_COL_WIDTH = '4rem';

/**
 * Colonne de fin qui accueille le menu ⋮ des actions de ligne. Clé `_actions` : elle ne
 * correspond à aucune donnée, et le gabarit y projette `<app-row-actions>`.
 */
export function rowMenuColumn(): TableColumn {
  return { key: '_actions', label: '', type: 'custom', width: ROW_MENU_COL_WIDTH };
}

/** Icône par défaut d'une action sans `icon`, comme la lib pour `TableAction.id`. */
const DEFAULT_ICONS: Record<string, string> = {
  view: 'visibility', consult: 'visibility', show: 'visibility',
  edit: 'stylus',     update: 'stylus',      modify: 'stylus',
  delete: 'delete',   remove: 'delete',
};

/**
 * Les `TableAction` d'une ligne en entrées de menu : `hidden` retire l'entrée,
 * `disabled` la grise, le libellé est `label` sinon l'ancienne bulle (`tooltip`).
 */
export function tableActionsToMenuItems(actions: TableAction[], row: TableRow): ActionMenuItem[] {
  return actions
    .filter(a => !a.hidden?.(row))
    .map(a => ({
      id:       a.id,
      label:    a.label ?? a.tooltip ?? a.id,
      icon:     a.icon ?? DEFAULT_ICONS[a.id],
      variant:  a.variant,
      disabled: a.disabled?.(row) ?? false,
    }));
}

/**
 * Menu ⋮ des actions d'une ligne de `daf-data-table`, à projeter dans la colonne
 * `rowMenuColumn()` (`<ng-template dafCell="_actions" let-row>`). Remplace les icônes
 * alignées en fin de ligne (`config.actions`) sur les pages Payroll.
 *
 * Deux usages :
 * - `[actions]` + `[row]` : les `TableAction` qui étaient dans `config.actions`, avec
 *   leurs règles `hidden` / `disabled` et leur `onClick(row)` ;
 * - `[items]` + `(itemClick)` : une liste construite par le tableau lui-même, quand les
 *   actions dépendent de la ligne d'une façon que `TableAction` n'exprime pas.
 *
 * Rien n'est rendu quand la ligne n'a aucune action. Le bouton du menu arrête la
 * propagation du clic : ouvrir le menu ne déclenche pas le `rowClick` de la ligne.
 */
@Component({
  selector: 'app-row-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ActionMenuComponent],
  host: { class: 'flex justify-end' },
  template: `
    @if (menuItems().length) {
      <daf-action-menu [items]="menuItems()" [config]="{ label: menuLabel() }"
        (itemClick)="onPick($event)" />
    }
  `,
})
export class RowActionsMenuComponent {
  private readonly translate = inject(TranslateService);

  readonly actions = input<TableAction[] | null>(null);
  readonly row     = input<TableRow | null>(null);
  readonly items   = input<ActionMenuItem[] | null>(null);
  /** Libellé accessible du bouton ⋮ — « Actions de la ligne » par défaut. */
  readonly label   = input<string | null>(null);

  /** Entrée choisie (usage `[items]`). Émis aussi en usage `[actions]`, après `onClick`. */
  readonly itemClick = output<ActionMenuItem>();

  protected readonly menuItems = computed<ActionMenuItem[]>(() => {
    const items = this.items();
    if (items) return items;
    const actions = this.actions();
    const row = this.row();
    return actions && row ? tableActionsToMenuItems(actions, row) : [];
  });

  protected readonly menuLabel = computed(() => {
    this.translate.currentLang();
    return this.label() ?? this.translate.instant('PAYROLL.COMMON.TABLE.ROW_ACTIONS');
  });

  protected onPick(item: ActionMenuItem): void {
    const row = this.row();
    const action = this.actions()?.find(a => a.id === item.id);
    if (action && row) action.onClick(row);
    this.itemClick.emit(item);
  }
}

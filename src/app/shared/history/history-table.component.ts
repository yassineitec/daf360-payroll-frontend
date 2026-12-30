import {
  ChangeDetectionStrategy, Component, TemplateRef, computed, inject, input, signal, viewChild,
} from '@angular/core';
import { Observable } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import {
  DafCellDirective, DataTableComponent, ModalService, PaginationComponent, SearchToolbarComponent,
} from '@khalilrebhiitec/daf360';
import type {
  BadgeCell, BadgeVariant, FilterField, FilterResult, SearchToolbarFilterConfig,
  SortDirection, TableAction, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';

import { TableSort, delegatedSort, sortTableRows, tableTools, toTableSort } from '../table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../row-actions-menu.component';
import { saveBlob } from '../blob-download';
import { ExcelExportButtonComponent } from '../excel-export-button.component';
import { NotificationService } from '../../core/notification.service';

/** One change: `item` names the row it belongs to (« CNSS (CDI) »), or null for the object itself. */
export interface HistoryChange { field: string; item?: string | null; before: string | null; after: string | null }

/** One history line as the `…/historique` endpoints return it. */
export interface HistoryEntry {
  id:          string;
  category:    string;
  eventType:   string;
  performedAt: string;
  userId:      number | null;
  userName:    string | null;
  reference:   string | null;
  comment:     string | null;
  changes:     HistoryChange[];
  /** Libellés déjà rédigés par la page (codes sans traduction) — prioritaires sur i18n. */
  eventLabel?:    string | null;
  categoryLabel?: string | null;
}

/** One line of the Excel export: labels already translated, in screen order. */
export interface HistoryExportRow {
  id: string; date: string; category: string; event: string; user: string; details: string;
}

/** Shared labels; a page adds its own (CATEGORIES, EVENTS, FIELDS, SEARCH…) under `i18n`. */
const COMMON_PREFIX = 'PAYROLL.HISTORY_TABLE';

/** Steps that end or refuse something: red badge. */
const DANGER_ACTIONS = /(DELETE|REMOVE|CANCEL|REJECT|ARCHIVE|DEACTIVATE)/;

/** Local 'YYYY-MM-DD' — never `toISOString()`, which shifts a day in UTC. */
function toIsoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Valeurs d'un `multiselect` appliqué (une valeur seule `string` est aussi acceptée). */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter(x => x != null && x !== '').map(String);
  return v == null || v === '' ? [] : [String(v)];
}

const VARIANT_COLOR: Record<string, string> = {
  primary: 'var(--color-primary, #1d2b3e)', secondary: 'var(--color-secondary, #4648d4)',
  info: 'var(--color-info, #0284c7)', teal: 'var(--color-tertiary, #00c1ad)',
  success: 'var(--color-success, #00c1ad)', warning: 'var(--color-warning, #f59e0b)',
  danger: 'var(--color-danger, #dc2626)', neutral: 'var(--color-outline, #75777d)',
};

/** Événements affichés par « page » du fil. */
const FEED_PAGE = 30;

/** Initiales d'un nom (« Abdellatif SASSI » → « AS »). */
function initialsOf(name: string): string {
  const parts = name.replace(/^#/, '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?';
}

interface ChangeView { field: string; before: string; after: string; created: boolean }

/**
 * History table of a payroll configuration object (parameter set, advance rules…): search,
 * filters (area, event, period), sort and pagination client-side over every row, Excel
 * export, and « Consulter » for the full detail of a row. Same table as the Finance and HR
 * modules' history tabs.
 */
@Component({
  selector: 'app-history-table',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SearchToolbarComponent, DataTableComponent, DafCellDirective, PaginationComponent, ExcelExportButtonComponent, RowActionsMenuComponent],
  host: { class: 'block' },
  // Styles du mode « fil » en CSS du composant (le CSS d'un remote ne contient que les
  // classes Tailwind déjà vues au build).
  styles: [`
    .feed-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
      font-size: 13px; font-weight: 600; cursor: pointer; background: var(--color-surface-container-lowest, #fff);
      border: 1px solid color-mix(in srgb, var(--color-outline-variant) 70%, transparent);
      color: var(--color-on-surface-variant); transition: border-color .15s, background-color .15s; }
    .feed-chip:hover { border-color: var(--color-tertiary, #00c1ad); }
    .feed-chip--on { border-color: var(--color-tertiary, #00c1ad); color: var(--color-on-surface);
      background: color-mix(in srgb, var(--color-tertiary, #00c1ad) 10%, var(--color-surface-container-lowest, #fff)); }
    .feed-chip__dot   { width: 8px; height: 8px; border-radius: 50%; }
    .feed-chip__count { font-size: 11px; font-weight: 700; opacity: .7; font-variant-numeric: tabular-nums; }
    .feed-day { position: sticky; top: 0; z-index: 1; margin: 0; padding: 10px 0 8px; font-size: 11px; font-weight: 800;
      letter-spacing: .08em; text-transform: uppercase; color: var(--color-on-surface-variant);
      background: var(--color-surface-container-lowest, #fff); }
    .feed-list { list-style: none; margin: 0 0 8px; padding: 0 0 0 6px; }
    .feed-item { position: relative; display: grid; grid-template-columns: 12px 1fr; gap: 14px; padding: 0 0 18px; }
    .feed-item::before { content: ''; position: absolute; left: 5px; top: 14px; bottom: 0; width: 2px;
      background: color-mix(in srgb, var(--color-outline-variant) 60%, transparent); }
    .feed-item:last-child::before { display: none; }
    .feed-item__dot { position: relative; z-index: 1; width: 12px; height: 12px; margin-top: 5px; border-radius: 50%;
      box-shadow: 0 0 0 3px var(--color-surface-container-lowest, #fff); }
    .feed-item__time { font-size: 12px; font-weight: 600; color: var(--color-on-surface-variant); font-variant-numeric: tabular-nums; }
    .feed-item__tag  { flex: none; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; }
    .feed-avatar { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px;
      border-radius: 50%; font-size: 10px; font-weight: 800;
      background: var(--color-primary-container, #dde3ea); color: var(--color-primary, #1d2b3e); }
    .feed-more { align-self: flex-start; padding: 0; border: 0; background: none; cursor: pointer;
      font-size: 12px; font-weight: 600; color: var(--color-tertiary, #00c1ad); }
    .feed-more:hover { text-decoration: underline; }
    .feed-show-more { align-self: center; padding: 8px 16px; border-radius: 999px; cursor: pointer; font-size: 13px;
      font-weight: 600; color: var(--color-on-surface); background: var(--color-surface-container-lowest, #fff);
      border: 1px solid color-mix(in srgb, var(--color-outline-variant) 70%, transparent); }
    .feed-show-more:hover { border-color: var(--color-tertiary, #00c1ad); }
  `],
  template: `
    @let l = labels();
    @if (mode() === 'feed') {
    <!-- ══ Mode « fil d'activité » : un groupe par jour, une pastille de domaine sur la ligne
         verticale, l'auteur sur chaque événement, l'avant → après. Mêmes données, recherche
         et filtres que le tableau. -->
    <div class="flex flex-col gap-4">
      <daf-search-toolbar [card]="false"
        [placeholder]="l.search"
        [value]="search()"
        [debounce]="300"
        (valueChange)="onSearch($event)"
        [filterFields]="filterFields()"
        [filterConfig]="filterConfig()"
        (filterApply)="onFilter($event)">
        @if (showExport()) {
          <app-excel-export-button [title]="l.export"
            [disabled]="sortedRows().length === 0"
            [loading]="exporting()"
            (pressed)="exportExcel()" />
        }
      </daf-search-toolbar>

      @if (categoryChips().length > 1) {
        <div class="flex flex-wrap gap-2" role="group" [attr.aria-label]="l.colCategory">
          <button type="button" class="feed-chip" [class.feed-chip--on]="!category().length"
                  [attr.aria-pressed]="!category().length" (click)="setCategory('')">
            {{ l.all }} <span class="feed-chip__count">{{ entries().length }}</span>
          </button>
          @for (c of categoryChips(); track c.value) {
            <button type="button" class="feed-chip" [class.feed-chip--on]="category().includes(c.value)"
                    [attr.aria-pressed]="category().includes(c.value)" (click)="setCategory(c.value)">
              <span class="feed-chip__dot" [style.background]="c.color"></span>
              {{ c.label }} <span class="feed-chip__count">{{ c.count }}</span>
            </button>
          }
        </div>
      }

      @if (error()) {
        <div class="flex items-center gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
          <span class="material-symbols-outlined text-[18px]">error</span>{{ l.error }}
        </div>
      }

      @if (loading()) {
        <div class="flex flex-col gap-3" aria-busy="true">
          @for (i of [1, 2, 3, 4]; track i) {
            <div class="h-14 animate-pulse rounded-xl bg-surface-container"></div>
          }
        </div>
      } @else if (!feedGroups().length) {
        <div class="flex flex-col items-center gap-2 py-10 text-center text-on-surface-variant">
          <span class="material-symbols-outlined" style="font-size:2rem">history</span>
          <p class="m-0 text-sm">{{ l.empty }}</p>
        </div>
      } @else {
        @for (g of feedGroups(); track g.day) {
          <section class="flex flex-col">
            <h4 class="feed-day">{{ g.label }}</h4>
            <ol class="feed-list">
              @for (it of g.items; track it.v.entry.id) {
                <li class="feed-item">
                  <span class="feed-item__dot" [style.background]="it.color" aria-hidden="true"></span>
                  <div class="flex min-w-0 flex-col gap-1">
                    <div class="flex items-start justify-between gap-3">
                      <div class="flex min-w-0 items-baseline gap-2">
                        <time class="feed-item__time" [attr.datetime]="it.v.entry.performedAt">{{ it.time }}</time>
                        <span class="text-sm font-semibold text-on-surface">{{ it.v.event }}</span>
                      </div>
                      <div class="flex flex-none items-center gap-2">
                        <span class="feed-item__tag" [style.color]="it.color"
                              [style.background]="'color-mix(in srgb, ' + it.color + ' 12%, transparent)'">{{ it.v.category }}</span>
                        <span class="feed-avatar" role="img" [title]="it.v.user" [attr.aria-label]="it.v.user">{{ it.initials }}</span>
                      </div>
                    </div>

                    @if (it.v.entry.reference) {
                      <span class="text-xs text-on-surface-variant">{{ it.v.entry.reference }}</span>
                    }

                    @if (it.v.changes.length) {
                      <ul class="m-0 flex list-none flex-col gap-0.5 p-0 text-xs">
                        @for (c of (isExpanded(it.v.entry.id) ? it.v.changes : it.v.changes.slice(0, 3)); track $index) {
                          <li class="text-on-surface-variant">
                            <span class="font-semibold">{{ c.field }} :</span>
                            @if (!c.created) {
                              <span class="line-through opacity-70">{{ c.before }}</span>
                              <span aria-hidden="true"> → </span>
                            }
                            <span class="font-semibold text-on-surface">{{ c.after }}</span>
                          </li>
                        }
                      </ul>
                    }

                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
                      @if (it.v.changes.length > 3) {
                        <button type="button" class="feed-more" (click)="toggleExpanded(it.v.entry.id)">
                          {{ isExpanded(it.v.entry.id) ? l.less : '+' + (it.v.changes.length - 3) + ' ' + l.moreChanges }}
                        </button>
                      }
                      @if (it.v.changes.length || it.v.entry.comment) {
                        <button type="button" class="feed-more" (click)="openDetailFromView(it.v)">{{ l.viewDetail }}</button>
                      }
                    </div>

                    @if (it.v.entry.comment) {
                      <p class="m-0 whitespace-pre-line text-xs italic text-on-surface-variant">{{ it.v.entry.comment }}</p>
                    }

                    @if (it.showUser) {
                      <div class="mt-0.5 flex items-center gap-2 text-xs text-on-surface-variant">
                        <span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">person</span>{{ it.v.user }}
                      </div>
                    }
                  </div>
                </li>
              }
            </ol>
          </section>
        }

        @if (feedHasMore()) {
          <button type="button" class="feed-show-more" (click)="showMore()">
            {{ l.showMore }} ({{ filtered().length - feedShown() }})
          </button>
        }
      }
    </div>
    } @else {
    <div class="flex flex-col gap-4">
      <daf-search-toolbar
        [placeholder]="l.search"
        [value]="search()"
        [debounce]="300"
        (valueChange)="onSearch($event)"
        [filterFields]="filterFields()"
        [filterConfig]="filterConfig()"
        (filterApply)="onFilter($event)"
        [table]="historyTable">
        <app-excel-export-button [title]="l.export"
          [disabled]="sortedRows().length === 0"
          [loading]="exporting()"
          (pressed)="exportExcel()" />
      </daf-search-toolbar>

      @if (error()) {
        <div class="flex items-center gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
          <span class="material-symbols-outlined text-[18px]">error</span>{{ l.error }}
        </div>
      }

      <daf-data-table #historyTable [columns]="columns()" [rows]="rows()" [config]="config()"
                      (sortChange)="onSort($event)" (resetClick)="onSort(null)"
                      (rowClick)="openDetail($event)">
        <ng-template dafCell="event" let-row>
          <div class="flex flex-col gap-0.5">
            <span class="font-semibold text-on-surface">{{ row['_event'] }}</span>
            @if (row['_comment']) {
              <span class="text-xs italic text-on-surface-variant">{{ row['_comment'] }}</span>
            }
          </div>
        </ng-template>

        <ng-template dafCell="details" let-row>
          @let changes = $any(row['_changes']);
          @if (changes.length) {
            <div class="flex flex-col gap-0.5 text-xs">
              @for (c of changes.slice(0, 4); track $index) {
                <div class="text-on-surface-variant">
                  <span class="font-semibold">{{ c.field }} :</span>
                  @if (!c.created) {
                    <span class="line-through opacity-70">{{ c.before }}</span> →
                  }
                  <span class="font-semibold text-on-surface">{{ c.after }}</span>
                </div>
              }
              @if (changes.length > 4) {
                <span class="text-on-surface-variant">+{{ changes.length - 4 }} {{ l.more }}</span>
              }
            </div>
          } @else {
            <span class="text-on-surface-variant">—</span>
          }
        </ng-template>

        <ng-template dafCell="_actions" let-row><app-row-actions [actions]="rowActions()" [row]="row" /></ng-template>
      </daf-data-table>

      @if (sortedRows().length > 0) {
        <daf-pagination
          [currentPage]="currentPage()"
          [totalPages]="totalPages()"
          [totalElements]="sortedRows().length"
          [pageSize]="pageSize()"
          [perPageLabel]="l.perPage"
          [summaryLabel]="l.summary"
          [config]="{ showFirstLast: true }"
          (pageChange)="page.set($event)"
          (pageSizeChange)="onPageSize($event)" />
      }
    </div>
    }

    <!-- « Consulter » : tout le détail d'une ligne, sans troncature. -->
    <ng-template #detailTpl>
      @if (selected(); as d) {
        <div class="flex flex-col gap-5 text-sm">
          <dl class="m-0 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <div><dt class="text-xs text-on-surface-variant">{{ l.colDate }}</dt><dd class="m-0 font-semibold">{{ d.date }}</dd></div>
            <div><dt class="text-xs text-on-surface-variant">{{ l.colCategory }}</dt><dd class="m-0 font-semibold">{{ d.category }}</dd></div>
            <div><dt class="text-xs text-on-surface-variant">{{ l.colEvent }}</dt><dd class="m-0 font-semibold">{{ d.event }}</dd></div>
            <div><dt class="text-xs text-on-surface-variant">{{ l.colUser }}</dt><dd class="m-0 font-semibold">{{ d.user }}</dd></div>
            @if (d.comment) {
              <div class="sm:col-span-2"><dt class="text-xs text-on-surface-variant">{{ l.colComment }}</dt>
                <dd class="m-0 whitespace-pre-line">{{ d.comment }}</dd></div>
            }
          </dl>
          <div class="flex flex-col gap-2">
            <h4 class="m-0 font-semibold text-on-surface">{{ l.changes }}</h4>
            @if (d.changes.length) {
              <div class="overflow-x-auto rounded-xl border border-outline-variant">
                <table class="w-full">
                  <thead class="bg-surface-container text-left text-xs text-on-surface-variant">
                    <tr>
                      <th class="px-3 py-2 font-semibold">{{ l.colField }}</th>
                      <th class="px-3 py-2 font-semibold">{{ l.colBefore }}</th>
                      <th class="px-3 py-2 font-semibold">{{ l.colAfter }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of d.changes; track $index) {
                      <tr class="border-t border-outline-variant align-top">
                        <td class="px-3 py-2 font-semibold">{{ c.field }}</td>
                        <td class="break-words px-3 py-2 text-on-surface-variant">
                          @if (c.created) { <span class="italic">{{ l.created }}</span> } @else { {{ c.before }} }
                        </td>
                        <td class="break-words px-3 py-2 font-semibold">{{ c.after }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="m-0 text-on-surface-variant">{{ l.noChanges }}</p>
            }
          </div>
        </div>
      }
    </ng-template>
  `,
})
export class HistoryTableComponent {
  readonly entries  = input.required<HistoryEntry[]>();
  readonly loading  = input(false);
  readonly error    = input(false);
  /** i18n prefix of the page's own labels (CATEGORIES, EVENTS, FIELDS, SEARCH…). */
  readonly i18n     = input(COMMON_PREFIX);
  readonly categoryBadges = input<Record<string, BadgeVariant>>({});
  readonly categoryOrder  = input<string[]>([]);
  /** Page-specific rendering of a value (status codes…); `null` = default rendering. */
  readonly valueText = input<(field: string, value: string) => string | null>(() => null);
  readonly exporter       = input.required<(rows: HistoryExportRow[]) => Observable<Blob>>();
  readonly exportFileName = input.required<string>();
  /** `table` : tableau paginé ; `feed` : fil d'activité par jour (panneau « Activité »). */
  readonly mode           = input<'table' | 'feed'>('table');
  /** Bouton d'export Excel (un fil de panneau s'en passe). */
  readonly showExport     = input(true);

  private readonly translate = inject(TranslateService);
  private readonly notify    = inject(NotificationService);
  private readonly modal     = inject(ModalService);
  private readonly detailTpl = viewChild.required<TemplateRef<unknown>>('detailTpl');

  readonly search    = signal('');
  /** Catégories / événements retenus ; vide = tous. */
  readonly category  = signal<string[]>([]);
  readonly eventType = signal<string[]>([]);
  readonly periode   = signal<Date[] | null>(null);

  // ── Labels ──────────────────────────────────────────────────────────────

  readonly labels = computed(() => {
    this.translate.currentLang();
    this.i18n();
    const h = (k: string) => this.label(k);
    return {
      search: h('SEARCH'), error: h('ERROR'), export: h('EXPORT'), perPage: h('PER_PAGE'), summary: h('SUMMARY'),
      colDate: h('COL_DATE'), colCategory: h('COL_CATEGORY'), colEvent: h('COL_EVENT'), colUser: h('COL_USER'),
      colComment: h('COL_COMMENT'), changes: h('CHANGES'), colField: h('COL_FIELD'), colBefore: h('COL_BEFORE'),
      colAfter: h('COL_AFTER'), created: h('CREATED'), noChanges: h('NO_CHANGES'), more: h('MORE'),
      empty: h('EMPTY'), all: h('ALL'), today: h('TODAY'), yesterday: h('YESTERDAY'), showMore: h('SHOW_MORE'),
      moreChanges: h('MORE_CHANGES'), less: h('LESS'), viewDetail: h('VIEW_DETAIL'),
    };
  });

  private trHistory(key: string): string | null {
    return this.tr(`${this.i18n()}.${key}`) ?? this.tr(`${COMMON_PREFIX}.${key}`);
  }

  private label(key: string): string {
    return this.trHistory(key) ?? key;
  }

  // ── Filters ─────────────────────────────────────────────────────────────

  private readonly categoryOptions = computed(() => {
    this.labels();
    const order = this.categoryOrder();
    const present = new Set(this.entries().map(e => e.category));
    return order.filter(c => present.has(c))
      .concat([...present].filter(c => !order.includes(c)))
      .map(code => ({ value: code,
        label: this.entries().find(e => e.category === code)?.categoryLabel ?? this.categoryText(code) }));
  });

  private readonly eventOptions = computed(() => {
    this.labels();
    return [...new Set(this.entries().map(e => e.eventType))]
      .map(code => ({ value: code,
        label: this.entries().find(e => e.eventType === code)?.eventLabel ?? this.eventText(code) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  readonly filterFields = computed<FilterField[]>(() => {
    const l = this.labels();
    return [
      { name: 'category',  label: l.colCategory, type: 'multiselect', placeholder: this.label('ALL_CATEGORIES'), options: this.categoryOptions() },
      { name: 'eventType', label: l.colEvent, type: 'multiselect', placeholder: this.label('ALL_EVENTS'), searchable: true, options: this.eventOptions() },
      { name: 'periode',   label: this.label('FILTER_PERIOD'), type: 'daterange' },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.labels();
    return {
      title: this.label('FILTERS'), applyLabel: this.label('APPLY'), cancelLabel: this.label('CANCEL'),
      resetLabel: this.label('RESET'), triggerLabel: this.label('FILTERS'),
      initialValues: {
        category:  this.category(),
        eventType: this.eventType(),
        periode:   this.periode(),
      },
    };
  });

  onFilter(r: FilterResult): void {
    this.category.set(many(r['category']));
    this.eventType.set(many(r['eventType']));
    const periode = r['periode'];
    this.periode.set(Array.isArray(periode) && periode.length ? periode as Date[] : null);
    this.page.set(0);
    this.feedShown.set(FEED_PAGE);
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.page.set(0);
    this.feedShown.set(FEED_PAGE);
  }

  // ── Sort and pagination (client-side, over ALL filtered rows) ────────────

  private readonly sort = signal<TableSort | null>(null);
  readonly page     = signal(0);
  readonly pageSize = signal(20);

  onSort(event: { key: string; dir: SortDirection } | null): void {
    this.sort.set(toTableSort(event));
    this.page.set(0);
  }

  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
  }

  readonly totalPages  = computed(() => Math.max(1, Math.ceil(this.sortedRows().length / this.pageSize())));
  readonly currentPage = computed(() => Math.min(this.page(), this.totalPages() - 1));

  // ── Table ───────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    const l = this.labels();
    const src = (row: TableRow) => row['_raw'] as HistoryEntry;
    return [
      { key: 'date',     label: l.colDate,     type: 'text', sortable: true, sortAccessor: row => src(row).performedAt },
      { key: 'category', label: l.colCategory, type: 'badge', sortable: true },
      { key: 'event',    label: l.colEvent,    type: 'custom', sortable: true, sortAccessor: row => row['_event'] as string },
      { key: 'user',     label: l.colUser,     type: 'text', sortable: true },
      { key: 'details',  label: this.label('COL_DETAILS'), type: 'custom' },
      rowMenuColumn(),
    ];
  });

  private readonly views = computed(() => {
    this.labels();
    this.valueText();
    return this.entries().map(e => ({
      entry:    e,
      category: e.categoryLabel ?? this.categoryText(e.category),
      event:    e.eventLabel ?? this.eventText(e.eventType),
      user:     e.userName ?? (e.userId ? `#${e.userId}` : this.label('SYSTEM')),
      changes:  e.changes.map(c => this.changeView(c)),
    }));
  });

  protected readonly filtered = computed(() => {
    const q   = this.search().trim().toLowerCase();
    const cat = this.category();
    const ev  = this.eventType();
    const periode = this.periode();
    const from = periode?.length ? toIsoDay(periode[0]) : null;
    const to   = periode?.length ? toIsoDay(periode[1] ?? periode[0]) : null;
    return this.views().filter(v => {
      if (cat.length && !cat.includes(v.entry.category)) return false;
      if (ev.length && !ev.includes(v.entry.eventType)) return false;
      if (from && to) {
        const day = toIsoDay(new Date(v.entry.performedAt));
        if (day < from || day > to) return false;
      }
      if (!q) return true;
      return [v.category, v.event, v.user, v.entry.reference ?? '', v.entry.comment ?? '',
              ...v.changes.flatMap(c => [c.field, c.before, c.after])].join(' ').toLowerCase().includes(q);
    });
  });

  private readonly allRows = computed<TableRow[]>(() => {
    const badges = this.categoryBadges();
    return this.filtered().map(v => ({
      id:   v.entry.id,
      date: this.formatDateTime(v.entry.performedAt),
      category: {
        label: v.category,
        options: { variant: DANGER_ACTIONS.test(v.entry.eventType) ? 'danger' : (badges[v.entry.category] ?? 'neutral'), dot: true, size: 'sm' },
      } satisfies BadgeCell,
      user:     v.user,
      _event:   v.event,
      _comment: v.entry.comment,
      _changes: v.changes,
      _raw:     v.entry,
    }));
  });

  /** Every row found, sorted — what the export writes, in this order. */
  readonly sortedRows = computed<TableRow[]>(() => sortTableRows(this.allRows(), this.columns(), this.sort()));

  readonly rows = computed<TableRow[]>(() => {
    const size = this.pageSize();
    const start = this.currentPage() * size;
    return this.sortedRows().slice(start, start + size);
  });

  readonly config = computed<TableConfig>(() => {
    this.labels();
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      emptyMessage: this.label('EMPTY'),
      ...tableTools(this.translate),
      ...delegatedSort(null),
    };
  });

  /** Action d'une ligne, dans le menu ⋮ de la colonne `_actions` (le clic sur la ligne fait de même). */
  readonly rowActions = computed<TableAction[]>(() => {
    this.labels();
    return [{ id: 'view', icon: 'visibility', tooltip: this.label('VIEW'), onClick: (row: TableRow) => this.openDetail(row) }];
  });

  // ── Fil d'activité (mode `feed`) ─────────────────────────────────────────

  private dotColor(entry: HistoryEntry): string {
    const variant: BadgeVariant = DANGER_ACTIONS.test(entry.eventType)
      ? 'danger' : (this.categoryBadges()[entry.category] ?? 'neutral');
    return VARIANT_COLOR[variant] ?? VARIANT_COLOR['neutral'];
  }

  readonly categoryChips = computed(() => {
    const counts = new Map<string, number>();
    for (const e of this.entries()) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    const badges = this.categoryBadges();
    return this.categoryOptions().map(o => ({
      ...o, count: counts.get(o.value) ?? 0,
      color: VARIANT_COLOR[badges[o.value] ?? 'neutral'] ?? VARIANT_COLOR['neutral'],
    }));
  });

  /** Pastille de catégorie : choix unique (« Tout » = aucune), elle remplace la sélection du filtre. */
  setCategory(code: string): void {
    this.category.set(code ? [code] : []);
    this.feedShown.set(FEED_PAGE);
  }

  private readonly expanded = signal<ReadonlySet<string>>(new Set());
  isExpanded(id: string): boolean { return this.expanded().has(id); }
  toggleExpanded(id: string): void {
    const next = new Set(this.expanded());
    if (next.has(id)) next.delete(id); else next.add(id);
    this.expanded.set(next);
  }

  readonly feedShown = signal(FEED_PAGE);
  readonly feedHasMore = computed(() => this.filtered().length > this.feedShown());
  showMore(): void { this.feedShown.update(n => n + FEED_PAGE); }

  /** Du plus récent au plus ancien, groupés par jour local ; le nom de l'auteur est rappelé
   *  quand il change d'un événement à l'autre dans la journée. */
  readonly feedGroups = computed(() => {
    const l = this.labels();
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const list = [...this.filtered()]
      .sort((a, b) => new Date(b.entry.performedAt).getTime() - new Date(a.entry.performedAt).getTime())
      .slice(0, this.feedShown());
    const today = toIsoDay(new Date());
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yesterday = toIsoDay(y);
    const groups: { day: string; label: string; items: {
      v: (typeof list)[number]; time: string; color: string; showUser: boolean; initials: string;
    }[] }[] = [];
    for (const v of list) {
      const d = new Date(v.entry.performedAt);
      const day = toIsoDay(d);
      let g = groups[groups.length - 1];
      if (!g || g.day !== day) {
        const label = day === today ? l.today : day === yesterday ? l.yesterday
          : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        g = { day, label, items: [] };
        groups.push(g);
      }
      const prev = g.items[g.items.length - 1];
      g.items.push({
        v, time: d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
        color: this.dotColor(v.entry), showUser: !prev || prev.v.user !== v.user, initials: initialsOf(v.user),
      });
    }
    return groups;
  });

  /** « Voir le détail » d'un événement du fil : la même fenêtre que « Consulter » du tableau. */
  openDetailFromView(v: { entry: HistoryEntry; category: string; event: string; user: string; changes: ChangeView[] }): void {
    this.selected.set({
      date: this.formatDateTime(v.entry.performedAt), category: v.category, event: v.event,
      user: v.user, comment: v.entry.comment, changes: v.changes,
    });
    this.modal.open({
      title: this.label('DETAIL_TITLE'), subtitle: v.event, icon: 'history',
      body: this.detailTpl(), size: 'lg', resizable: true, maximizable: true,
      buttons: [{ label: this.label('CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }

  // ── Detail (« Consulter ») ──────────────────────────────────────────────

  readonly selected = signal<{ date: string; category: string; event: string; user: string;
                               comment: string | null; changes: ChangeView[] } | null>(null);

  openDetail(row: TableRow): void {
    this.selected.set({
      date: row['date'] as string, category: (row['category'] as BadgeCell).label,
      event: row['_event'] as string, user: row['user'] as string,
      comment: (row['_comment'] as string | null) ?? null, changes: row['_changes'] as ChangeView[],
    });
    this.modal.open({
      title: this.label('DETAIL_TITLE'), subtitle: row['_event'] as string, icon: 'history',
      body: this.detailTpl(), size: 'lg', resizable: true, maximizable: true,
      buttons: [{ label: this.label('CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }

  // ── Excel export (written by the backend) ───────────────────────────────

  readonly exporting = signal(false);

  exportExcel(): void {
    if (this.exporting()) return;
    const rows: HistoryExportRow[] = this.sortedRows().map(row => {
      const changes = row['_changes'] as ChangeView[];
      const parts = changes.map(c => c.created ? `${c.field} : ${c.after}` : `${c.field} : ${c.before} → ${c.after}`);
      const comment = row['_comment'] as string | null;
      if (comment) parts.push(comment);
      return {
        id: String(row['id']), date: row['date'] as string, category: (row['category'] as BadgeCell).label,
        event: row['_event'] as string, user: row['user'] as string, details: parts.join(' ; '),
      };
    });
    this.exporting.set(true);
    this.exporter()(rows).subscribe({
      next: blob => { saveBlob(blob, this.exportFileName()); this.exporting.set(false); },
      error: () => { this.exporting.set(false); this.notify.error(this.label('EXPORT_ERROR')); },
    });
  }

  // ── Rendering ───────────────────────────────────────────────────────────

  private tr(key: string): string | null {
    const label = this.translate.instant(key);
    return label === key ? null : label;
  }

  private humanise(code: string): string {
    const s = code.replace(/[_-]+/g, ' ').toLowerCase().trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  private categoryText(code: string): string {
    return this.trHistory(`CATEGORIES.${code}`) ?? this.humanise(code);
  }

  private eventText(code: string): string {
    return this.trHistory(`EVENTS.${code}`) ?? this.humanise(code);
  }

  private fieldText(field: string): string {
    return this.trHistory(`FIELDS.${field}`) ?? field;
  }

  /**
   * « CNSS (CDI) — Taux salarié ». An added / removed row carries its whole content as JSON
   * {field: value}: rendered field by field, translated like a single change.
   */
  private changeView(c: HistoryChange): ChangeView {
    const prefix = c.item ? `${c.item} — ` : '';
    if (c.field === 'ROW_ADDED' || c.field === 'ROW_REMOVED') {
      return {
        field:   prefix + this.label(c.field),
        before:  c.before ? this.rowText(c.before) : '—',
        after:   c.after ? this.rowText(c.after) : '—',
        created: c.before === null,
      };
    }
    return {
      field:   prefix + this.fieldText(c.field),
      before:  this.renderValue(c.field, c.before),
      after:   this.renderValue(c.field, c.after),
      created: c.before === null,
    };
  }

  private rowText(json: string): string {
    try {
      const o = JSON.parse(json) as Record<string, string>;
      return Object.entries(o).map(([k, v]) => `${this.fieldText(k)} : ${this.renderValue(k, v)}`).join(' · ');
    } catch {
      return json;
    }
  }

  private renderValue(field: string, value: string | null): string {
    if (value === null || value === '' || value === 'null') return '—';
    const own = this.valueText()(field, value);
    if (own !== null) return own;
    if (value === 'true' || value === 'false') return this.label(value === 'true' ? 'YES' : 'NO');
    if (field === 'status') return this.tr(`PAYROLL.HISTORY_TABLE.STATUS.${value}`) ?? value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m, d] = value.split('-');
      return `${d}/${m}/${y}`;
    }
    return value;
  }

  private formatDateTime(d: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleString(this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }
}

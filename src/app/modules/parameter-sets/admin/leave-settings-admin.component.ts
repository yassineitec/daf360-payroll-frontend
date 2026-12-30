import { ChangeDetectionStrategy, Component, TemplateRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { concat, last } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent, ModalService,
  RadioGroupComponent, SearchToolbarComponent, SectionCardComponent, SectionTitleComponent, SelectComponent,
  StepperComponent, ToggleComponent,
  type BadgeCell, type FilterField, type FilterResult, type ModalRef, type RadioOption, type SearchToolbarFilterConfig,
  type SelectOption, type StepperStep, type TableAction, type TableColumn, type TableConfig, type TableRow,
} from '@khalilrebhiitec/daf360';
import { catchError, of } from 'rxjs';
import {
  PayrollApiService, type LeaveSettingsDto, type LeaveTypeRuleDto, type OvertimeSettingsDto, type PaysDto,
} from '../../../core/payroll-api.service';
import { PaysNamesService } from '../../../core/pays-names.service';
import { NotificationService } from '../../../core/notification.service';
import { flagDataUri } from '../../../shared/country-flags';
import { AdminPaysPickerComponent } from './admin-pays-picker.component';
import { PAYROLL_CLOSE_PERIOD_PERMISSIONS, PAYROLL_LEAVE_SETTINGS_EDIT_PERMISSIONS } from '../../../core/payroll-nav';
import { UserStore } from '../../../core/user.store';
import { autoCloseExample, inputDeadlineDate } from '../../period-closure/period-closure.util';
import { pickValue } from '../../../shared/filter-utils';
import { delegatedSort, tableTools } from '../../../shared/table-tools';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';
import { ADMIN_SECTION_STYLES, AdminSectionHeaderComponent } from './admin-section-header.component';
import { AdminModalFooterComponent, AdminPager, AdminSpinnerComponent, AdminTableFooterComponent } from './admin-section-kit';
import { rememberAdminState } from './admin-section-state';

type PeriodMode = 'calendar' | 'shifted';

/** Les trois sections de l'administration paie servies par ce composant (une carte chacune). */
export type LeaveSettingsView = 'period' | 'overtime' | 'leaves';

/**
 * Réglages par pays de l'administration paie (/payroll/admin, V42), en TROIS sections — une
 * carte chacune, comme les autres réglages (entrée `view`) : « Période et clôture de paie »
 * (`?tab=pay-period`), « Heures supplémentaires » (`?tab=overtime`) et « Absences retenues sur
 * salaire » (`?tab=leave-deductions`). Plus d'onglets internes (l'ancien `?sub=`).
 *
 * Le pays n'est PAS choisi ici : c'est l'entité de la page (drapeaux de la barre ou `?pays=`),
 * comme pour toute l'administration — `paysId` arrive de parameter-sets (`listPaysId()`).
 *
 * Chaque section suit le modèle des autres : en-tête (titre, sous-titre avec le pays, choix du
 * pays, recherche et filtres), puis le contenu — cartes en lecture dont « Modifier » ouvre une
 * pop-up (`daf-section-card`), ou tableau avec `app-admin-table-footer`. Détail :
 *  - « Période de paie » : mois civil ou période décalée (`daf-radio-group`) ; en décalé, le
 *    jour de début (2 à 28, `daf-select`) — le jour de fin en découle (veille du début, champ
 *    grisé) ; une frise des mois précédent / en cours / suivant (`daf-stepper` en tête seule) ;
 *  - « Absences retenues sur le salaire » : recherche, puis les types d'absence configurés dans
 *    RH avec, pour ce pays, un interrupteur (`daf-toggle`) dans le tableau — enregistré au
 *    clic — et le bas de tableau des autres sections (`app-admin-table-footer`).
 * Seuls les éléments variables suivent la période ; salaire de base, primes et avances restent
 * sur le mois payé.
 */
@Component({
  selector: 'app-leave-settings-admin',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminPaysPickerComponent,
    TranslatePipe, AdminModalFooterComponent, AdminSectionHeaderComponent, AdminSpinnerComponent,
    ButtonComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
    RadioGroupComponent, SearchToolbarComponent, SectionCardComponent, SectionTitleComponent, SelectComponent,
    StepperComponent, ToggleComponent, RowActionsMenuComponent, AdminTableFooterComponent,
  ],
  template: `
    <div class="admin-section">
      <!-- En-tête comme les autres sections : titre, sous-titre (pays + aide), puis les
           commandes — pays (plusieurs drapeaux), recherche et filtres de la liste. -->
      <app-admin-section-header [title]="title()" [subtitle]="subtitle()">
        <app-admin-pays-picker [options]="paysOptions()" [paysIds]="paysIds()" [selected]="paysId()" (picked)="pickPays($event)" />
        @if (view() === 'overtime' && overtime()?.roles?.length) {
          <div class="admin-search">
            <daf-search-toolbar
              [card]="false"
              [placeholder]="'PAYROLL.LEAVE_SETTINGS.OT_SEARCH_ROLE' | translate"
              [value]="roleSearch()" [debounce]="200" (valueChange)="onRoleSearch($event)"
              [filterFields]="roleFilterFields()"
              [filterConfig]="roleFilterConfig()"
              (filterApply)="onRoleFilters($event)"
              [table]="table() ?? null" />
          </div>
        }
        @if (view() === 'overtime' && overtime() && canEdit()) {
          <daf-button class="admin-desktop-only"
            [label]="'PAYROLL.LEAVE_SETTINGS.OT_EDIT_DAYS' | translate"
            variant="teal" [options]="{ iconStart: 'percent', disabled: otSaving() }" (onClick)="openDays()" />
          <daf-button class="admin-mobile-only"
            [title]="'PAYROLL.LEAVE_SETTINGS.OT_EDIT_DAYS' | translate"
            variant="teal" [options]="{ iconStart: 'percent', size: 'sm', disabled: otSaving() }" (onClick)="openDays()" />
        }
        <!-- Période et clôture : les deux « Modifier » dans l'en-tête, comme le bouton
             d'action des autres sections (libellé sur écran large, icône seule sur mobile). -->
        @if (view() === 'period' && settings()) {
          @if (canEdit()) {
            <daf-button class="admin-desktop-only"
              [label]="'PAYROLL.LEAVE_SETTINGS.EDIT_PERIOD' | translate"
              variant="teal" [options]="{ iconStart: 'date_range' }" (onClick)="openPeriod()" />
            <daf-button class="admin-mobile-only"
              [title]="'PAYROLL.LEAVE_SETTINGS.EDIT_PERIOD' | translate"
              variant="teal" [options]="{ iconStart: 'date_range', size: 'sm' }" (onClick)="openPeriod()" />
          }
          @if (canEditClosing()) {
            <daf-button class="admin-desktop-only"
              [label]="'PAYROLL.LEAVE_SETTINGS.EDIT_CLOSING' | translate"
              variant="teal" [options]="{ iconStart: 'event_available' }" (onClick)="openClosing()" />
            <daf-button class="admin-mobile-only"
              [title]="'PAYROLL.LEAVE_SETTINGS.EDIT_CLOSING' | translate"
              variant="teal" [options]="{ iconStart: 'event_available', size: 'sm' }" (onClick)="openClosing()" />
          }
        }
        @if (view() === 'leaves' && settings()?.leaveTypes?.length) {
          <div class="admin-search">
            <daf-search-toolbar
              [card]="false"
              [placeholder]="'PAYROLL.LEAVE_SETTINGS.SEARCH' | translate"
              [value]="search()" [debounce]="200" (valueChange)="onSearch($event)"
              [filterFields]="filterFields()"
              [filterConfig]="filterConfig()"
              (filterApply)="onFilters($event)"
              [table]="table() ?? null" />
          </div>
        }
      </app-admin-section-header>

      @if (!paysId()) {
        <div class="admin-empty"><p>{{ 'PAYROLL.ADMIN_HOME.NO_PAYS' | translate }}</p></div>
      } @else if (view() === 'overtime') {
        <!-- ── Section « Heures supplémentaires » (V43) ───────────────────── -->
        <!-- Même présentation que « Période et clôture » (démo daf360), SANS indicateurs KPI
             ni bandeaux d'alerte (choix du 2026-12-29) : deux cartes à tuiles (majoration par
             jour ; plafond + exemple de calcul), puis le tableau des rôles. « Modifier les
             majorations » est dans l'en-tête. -->
        <section class="ls-block">
          <!-- Échec du chargement ; les erreurs d'enregistrement s'affichent dans la pop-up. -->
          @if (otError() && !overtime()) {
            <div class="admin-error-banner" role="alert">{{ otError() }}</div>
          } @else if (!overtime()) {
            <app-admin-spinner />
          }
          @if (overtime(); as ot) {
            @if (!ot.hrRead) {
              <div class="admin-error-banner" role="alert">{{ 'PAYROLL.LEAVE_SETTINGS.OT_HR_UNREACHABLE' | translate }}</div>
            }

            <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <!-- Majoration de chaque jour de week-end du pays : verte quand elle est propre
                   au pays, grise quand elle vient de Taux et barèmes (ou qu'il n'y en a pas). -->
              <daf-section-card [options]="{ padding: 'lg', fullHeight: true }"
                [title]="'PAYROLL.LEAVE_SETTINGS.OT_DAYS_TITLE' | translate"
                [hint]="'PAYROLL.LEAVE_SETTINGS.OT_HINT' | translate">
                <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  @for (d of otKpiDays(); track d.dayOfWeek) {
                    <div class="rounded-lg px-3 py-2" [class]="d.own ? 'bg-tertiary/10' : 'bg-surface-container-low'">
                      <dt class="text-label-caps font-bold uppercase" [class]="d.own ? 'text-teal' : 'text-on-surface-variant'">{{ d.label }}</dt>
                      <dd class="mt-1 text-body-md font-bold text-on-surface">{{ d.value }}</dd>
                      @if (d.source) {
                        <dd class="text-label-sm text-on-surface-variant">{{ d.source }}</dd>
                      }
                    </div>
                  }
                </dl>
              </daf-section-card>

              <!-- Plafond : celui du pays, les rôles qui ont le leur, et un exemple de calcul avec
                   les vrais pourcentages ; l'ordre de priorité est dans l'aide (i). -->
              <daf-section-card [options]="{ padding: 'lg', fullHeight: true }"
                [title]="'PAYROLL.LEAVE_SETTINGS.OT_CAPS_TITLE' | translate"
                [hint]="'PAYROLL.LEAVE_SETTINGS.OT_CAPS_HINT_SHORT' | translate"
                [helpTitle]="'PAYROLL.LEAVE_SETTINGS.OT_PRIORITY_LABEL' | translate"
                [help]="'PAYROLL.LEAVE_SETTINGS.OT_PRIORITY_HELP' | translate">
                <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div class="rounded-lg bg-tertiary/10 px-3 py-2">
                    <dt class="text-label-caps font-bold uppercase text-teal">{{ 'PAYROLL.LEAVE_SETTINGS.OT_FACT_COUNTRY' | translate }}</dt>
                    <dd class="mt-1 text-body-md font-bold text-on-surface">{{ 'PAYROLL.LEAVE_SETTINGS.OT_KPI_CAP_VALUE' | translate: { hours: ot.countryCap } }}</dd>
                    <dd class="text-label-sm text-on-surface-variant">{{ (ot.countryCapFromParams ? 'PAYROLL.LEAVE_SETTINGS.OT_SRC_PARAMS' : 'PAYROLL.LEAVE_SETTINGS.OT_SRC_DEFAULT') | translate }}</dd>
                  </div>
                  <div class="rounded-lg bg-surface-container-low px-3 py-2">
                    <dt class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.OT_FACT_ROLES' | translate }}</dt>
                    <dd class="mt-1 text-body-md font-semibold text-on-surface">{{ 'PAYROLL.LEAVE_SETTINGS.OT_FACT_ROLES_VALUE' | translate: { count: ownCapRoles(), total: ot.roles.length } }}</dd>
                  </div>
                  <div class="rounded-lg bg-surface-container-low px-3 py-2 sm:col-span-2">
                    <dt class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.OT_EXAMPLE_TITLE' | translate }}</dt>
                    @for (line of otExamples(); track line) {
                      <dd class="mt-1 text-body-md text-on-surface">{{ line }}</dd>
                    }
                  </div>
                </dl>
              </daf-section-card>
            </div>

            <!-- Plafond par rôle (le plafond propre à un collaborateur se règle sur sa fiche
                 paie) ; recherche et filtre dans l'en-tête de la section, comme ailleurs. -->
            <div class="flex flex-col gap-1">
              <daf-section-title [title]="'PAYROLL.LEAVE_SETTINGS.OT_ROLES_TITLE' | translate" />
              <p class="text-label-sm text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.OT_ROLES_HINT' | translate }}</p>
            </div>
            @if (roleResetError()) {
              <div class="admin-error-banner" role="alert">{{ roleResetError() }}</div>
            }
            @if (!roleRows().length) {
              <div class="admin-empty"><p>{{ (ot.roles.length ? 'PAYROLL.ADMIN_HOME.NO_RESULT' : 'PAYROLL.LEAVE_SETTINGS.OT_NO_ROLES') | translate }}</p></div>
            } @else {
              <div class="admin-table-scroll">
                <daf-data-table [columns]="roleColumns()" [rows]="rolePager.rows()" [config]="roleTableConfig()"
                  (sortChange)="rolePager.onSort($event)" (resetClick)="rolePager.onSort(null)">
                  <ng-template dafCell="_actions" let-row><app-row-actions [actions]="roleActions()" [row]="row" /></ng-template>
                </daf-data-table>
              </div>
              <app-admin-table-footer
                [total]="rolePager.total()" [page]="rolePager.current()" [totalPages]="rolePager.totalPages()"
                [unit]="'PAYROLL.ADMIN_HOME.COUNT.ROLES' | translate"
                (pageChange)="rolePager.go($event)" />
            }
          }
        </section>
      } @else if (loading()) {
        <app-admin-spinner />
      } @else if (loadError()) {
        <div class="admin-error-banner" role="alert">{{ 'PAYROLL.ADMIN_HOME.LOAD_ERROR' | translate }}</div>
      } @else if (settings(); as s) {

        @switch (view()) {
        @case ('period') {
        <!-- ── Section « Période et clôture de paie » ─────────────────────── -->
        <!-- Présentation de la démo daf360, SANS indicateurs KPI ni bandeaux d'alerte (choix
             du 2026-12-29) : deux cartes de réglages (daf-section-card padding 'lg', tuiles
             bg-surface-container-low). Les dates de ce mois-ci sont dans une tuile verte de
             chaque carte. Les deux « Modifier » sont dans l'en-tête. -->

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <!-- Période : le mode et ses bornes en une tuile, puis la frise des mois. -->
          <daf-section-card [options]="{ padding: 'lg', fullHeight: true }"
            [title]="'PAYROLL.LEAVE_SETTINGS.PERIOD_CARD_TITLE' | translate"
            [hint]="'PAYROLL.LEAVE_SETTINGS.PERIOD_HINT' | translate"
            [help]="'PAYROLL.LEAVE_SETTINGS.PERIOD_HELP' | translate">
            <div class="flex flex-col gap-5">
              <div class="rounded-lg bg-surface-container-low px-3 py-2">
                <p class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.FACT_MODE' | translate }}</p>
                <p class="mt-1 text-body-md font-semibold text-on-surface">{{ savedModeText() }}</p>
                <p class="text-label-sm text-on-surface-variant">{{ savedStartText() }} → {{ savedEndText() }}</p>
              </div>
              @if (closingInfo(); as ci) {
                <div class="rounded-lg bg-tertiary/10 px-3 py-2">
                  <p class="text-label-caps font-bold uppercase text-teal">{{ 'PAYROLL.LEAVE_SETTINGS.KPI_PERIOD_NOW' | translate }}</p>
                  <p class="mt-1 text-body-md font-bold text-on-surface">{{ ci.periodRange }}</p>
                  <p class="text-label-sm text-on-surface-variant">{{ ci.month }}</p>
                </div>
              }
              <daf-stepper
                [steps]="savedTimeline()"
                [currentStep]="1"
                [config]="{ chrome: 'header-only', labelDensity: 'quiet',
                            stepperLabel: ('PAYROLL.LEAVE_SETTINGS.TIMELINE_LABEL' | translate) }" />
            </div>
          </daf-section-card>

          <!-- Clôture mensuelle : les 4 réglages ; les dates du mois sont dans les indicateurs. -->
          <daf-section-card [options]="{ padding: 'lg', fullHeight: true }"
            [title]="'PAYROLL.LEAVE_SETTINGS.CLOSING_CARD_TITLE' | translate"
            [hint]="'PAYROLL.LEAVE_SETTINGS.CLOSING_HINT' | translate"
            [help]="'PAYROLL.LEAVE_SETTINGS.CLOSING_HELP' | translate">
            <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div class="rounded-lg bg-surface-container-low px-3 py-2">
                <dt class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.CLOSING_DAY' | translate }}</dt>
                <dd class="mt-1 text-body-md font-semibold text-on-surface">{{ s.closingDay ?? ('PAYROLL.LEAVE_SETTINGS.CLOSING_NONE' | translate) }}</dd>
              </div>
              <div class="rounded-lg bg-surface-container-low px-3 py-2">
                <dt class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.AUTO_CLOSE_DELAY' | translate }}</dt>
                <dd class="mt-1 text-body-md font-semibold text-on-surface">{{ s.autoCloseDelayDays == null
                      ? ('PAYROLL.LEAVE_SETTINGS.AUTO_CLOSE_OFF' | translate)
                      : ('PAYROLL.LEAVE_SETTINGS.AUTO_CLOSE_DAYS' | translate: { days: s.autoCloseDelayDays }) }}</dd>
              </div>
              <div class="rounded-lg bg-surface-container-low px-3 py-2">
                <dt class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.INPUT_DEADLINE' | translate }}</dt>
                <dd class="mt-1 text-body-md font-semibold text-on-surface">{{ s.inputDeadlineDay == null
                      ? ('PAYROLL.LEAVE_SETTINGS.INPUT_DEADLINE_NONE' | translate)
                      : ('PAYROLL.LEAVE_SETTINGS.INPUT_DEADLINE_VALUE' | translate: { day: s.inputDeadlineDay }) }}</dd>
              </div>
              <div class="rounded-lg bg-surface-container-low px-3 py-2">
                <dt class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.PL_CLOSE_FACT' | translate }}</dt>
                <dd class="mt-1 text-body-md font-semibold text-on-surface">{{ (s.plRequiresPayrollClosure !== false
                      ? 'PAYROLL.LEAVE_SETTINGS.PL_CLOSE_AFTER_PAYROLL'
                      : 'PAYROLL.LEAVE_SETTINGS.PL_CLOSE_FREE') | translate }}</dd>
              </div>
              <!-- Ce mois-ci : les dates réelles, avec « dans N jour(s) » (orange à 3 jours). -->
              @if (closingInfo(); as ci) {
                <div class="rounded-lg bg-tertiary/10 px-3 py-2 sm:col-span-2">
                  <dt class="text-label-caps font-bold uppercase text-teal">{{ ci.month }}</dt>
                  <dd class="mt-1 flex flex-col gap-1 text-body-md text-on-surface">
                    <span>
                      <span class="font-semibold">{{ 'PAYROLL.LEAVE_SETTINGS.KPI_INPUT_LOCK' | translate }} :</span>
                      @if (ci.lock) {
                        {{ ci.lock.date }} <span [class]="ci.lock.soon ? 'text-warning font-semibold' : 'text-on-surface-variant'">({{ ci.lock.rel }})</span>
                      } @else { {{ 'PAYROLL.LEAVE_SETTINGS.KPI_NONE' | translate }} }
                    </span>
                    <span>
                      <span class="font-semibold">{{ 'PAYROLL.LEAVE_SETTINGS.KPI_CLOSING_TARGET' | translate }} :</span>
                      @if (ci.target) {
                        {{ ci.target.date }} <span [class]="ci.target.soon ? 'text-warning font-semibold' : 'text-on-surface-variant'">({{ ci.target.rel }})</span>
                      } @else { {{ 'PAYROLL.LEAVE_SETTINGS.CLOSING_NONE' | translate }} }
                    </span>
                    <span>
                      <span class="font-semibold">{{ 'PAYROLL.LEAVE_SETTINGS.KPI_AUTO_CLOSE' | translate }} :</span>
                      @if (ci.auto) {
                        {{ ci.auto.date }} <span class="text-on-surface-variant">({{ ci.auto.rel }})</span>
                      } @else { {{ 'PAYROLL.LEAVE_SETTINGS.AUTO_CLOSE_OFF' | translate }} }
                    </span>
                  </dd>
                </div>
              }
            </dl>
          </daf-section-card>
        </div>
        }
        @case ('leaves') {
        <!-- ── Section « Absences retenues sur salaire » ──────────────────── -->
        <!-- Même présentation que les deux autres sections (démo daf360), SANS indicateurs KPI
             ni tuiles de comptage ni bandeaux d'alerte (le résumé « N types retenus sur M » est
             dans le sous-titre) : une carte qui explique la retenue avec un exemple chiffré,
             puis le tableau ; recherche et filtres dans l'en-tête. -->
        <section class="ls-block">
          @if (!s.catalogueRead) {
            <div class="admin-error-banner" role="alert">{{ 'PAYROLL.LEAVE_SETTINGS.CATALOGUE_UNREACHABLE' | translate }}</div>
          }

          <daf-section-card [options]="{ padding: 'lg' }"
            [title]="'PAYROLL.LEAVE_SETTINGS.DED_CARD_TITLE' | translate"
            [hint]="'PAYROLL.LEAVE_SETTINGS.DED_CARD_HINT' | translate"
            [help]="'PAYROLL.LEAVE_SETTINGS.TYPES_HINT' | translate">
            <div class="rounded-lg bg-surface-container-low px-3 py-2">
              <p class="text-label-caps font-bold uppercase text-on-surface-variant">{{ 'PAYROLL.LEAVE_SETTINGS.OT_EXAMPLE_TITLE' | translate }}</p>
              <p class="mt-1 text-body-md text-on-surface">{{ deductionExample() }}</p>
            </div>
          </daf-section-card>

          @if (!rows().length) {
            <div class="admin-empty"><p>{{ (s.leaveTypes.length ? 'PAYROLL.ADMIN_HOME.NO_RESULT' : 'PAYROLL.LEAVE_SETTINGS.EMPTY') | translate }}</p></div>
          } @else {
            <div class="admin-table-scroll">
              <daf-data-table [columns]="columns()" [rows]="pager.rows()" [config]="tableConfig()"
                (sortChange)="pager.onSort($event)" (resetClick)="pager.onSort(null)">
                <!-- Libellé en clair, code RH en petit dessous. -->
                <ng-template [dafCell]="'type'" let-row>
                  <span class="flex flex-col gap-0.5">
                    <span class="text-body-md font-semibold text-on-surface">{{ row['type'] }}</span>
                    <span class="font-mono text-label-sm text-on-surface-variant">{{ row['code'] }}</span>
                  </span>
                </ng-template>
                <!-- L'interrupteur : enregistré au clic, pour ce pays seulement. -->
                <ng-template [dafCell]="'deducts'" let-row>
                  <daf-toggle
                    [checked]="row['deductsValue']"
                    [options]="{ label: (row['deductsValue'] ? 'PAYROLL.LEAVE_SETTINGS.DEDUCTED' : 'PAYROLL.LEAVE_SETTINGS.PAID') | translate,
                                 disabled: !canEdit() || saving() }"
                    (checkedChange)="setRule(row['_source'], $event)" />
                </ng-template>
              </daf-data-table>
            </div>

            <app-admin-table-footer
              [total]="pager.total()" [page]="pager.current()" [totalPages]="pager.totalPages()"
              [unit]="'PAYROLL.ADMIN_HOME.COUNT.LEAVE_TYPES' | translate"
              (pageChange)="pager.go($event)" />
          }
          @if (ruleError()) {
            <div class="admin-error-banner" role="alert">{{ ruleError() }}</div>
          }
        </section>
        }
        }
      }
    </div>

    <!-- Pop-up : période de paie (mode, jour de début, aperçu des mois) -->
    <ng-template #periodTpl>
      <div class="ls-modal">
        <daf-radio-group
          [options]="modeOptions()"
          [selected]="mode()"
          [config]="{ layout: 'horizontal' }"
          (selectedChange)="onMode($event)" />

        @if (mode() === 'shifted') {
          <div class="ls-days">
            <daf-select
              [options]="startDayOptions()"
              [selected]="['' + startDay()]"
              [config]="{ label: ('PAYROLL.LEAVE_SETTINGS.START_DAY' | translate), required: true, fullWidth: true,
                          hint: ('PAYROLL.LEAVE_SETTINGS.START_DAY_HINT' | translate) }"
              (selectedChange)="onStart($event[0])" />
            <daf-form-field
              [value]="endDay() ?? ''"
              [options]="{ type: 'number', align: 'end', fullWidth: true, disabled: true,
                           label: ('PAYROLL.LEAVE_SETTINGS.END_DAY' | translate),
                           hint: ('PAYROLL.LEAVE_SETTINGS.END_DAY_HINT' | translate) }" />
          </div>
        }

        <!-- Aperçu de la période en cours de saisie sur trois mois. -->
        <daf-stepper
          [steps]="timeline()"
          [currentStep]="1"
          [config]="{ chrome: 'header-only', labelDensity: 'quiet',
                      stepperLabel: ('PAYROLL.LEAVE_SETTINGS.TIMELINE_LABEL' | translate) }" />

        @if (periodError()) {
          <div class="admin-error-banner" role="alert">{{ periodError() }}</div>
        }
        <app-admin-modal-footer
          [saveLabel]="'PAYROLL.LEAVE_SETTINGS.SAVE_PERIOD' | translate"
          [cancelLabel]="'PAYROLL.LEAVE_SETTINGS.RESET_PERIOD' | translate"
          [saving]="saving()"
          [disabled]="!periodDirty()"
          (save)="savePeriod()"
          (cancel)="periodModal?.close()" />
      </div>
    </ng-template>

    <!-- Pop-up : clôture mensuelle (jour objectif, délai de clôture automatique) -->
    <ng-template #closingTpl>
      <div class="ls-modal">
        <div class="ls-days">
          <daf-form-field
            [value]="closingDayDraft() ?? ''"
            [options]="{ type: 'number', align: 'end', fullWidth: true,
                         label: ('PAYROLL.LEAVE_SETTINGS.CLOSING_DAY' | translate),
                         hint: ('PAYROLL.LEAVE_SETTINGS.CLOSING_DAY_HINT' | translate) }"
            (valueChange)="closingDayDraft.set(toNumber($event)); closingError.set(null)" />
          <daf-form-field
            [value]="autoDelayDraft() ?? ''"
            [options]="{ type: 'number', align: 'end', fullWidth: true,
                         label: ('PAYROLL.LEAVE_SETTINGS.AUTO_CLOSE_DELAY' | translate),
                         hint: ('PAYROLL.LEAVE_SETTINGS.AUTO_CLOSE_DELAY_HINT' | translate) }"
            (valueChange)="autoDelayDraft.set(toNumber($event)); closingError.set(null)" />
          <daf-form-field
            [value]="inputDeadlineDraft() ?? ''"
            [options]="{ type: 'number', align: 'end', fullWidth: true,
                         label: ('PAYROLL.LEAVE_SETTINGS.INPUT_DEADLINE' | translate),
                         hint: ('PAYROLL.LEAVE_SETTINGS.INPUT_DEADLINE_HINT' | translate) }"
            (valueChange)="inputDeadlineDraft.set(toNumber($event)); closingError.set(null)" />
        </div>
        <!-- V48 : la clôture du P&L (Facturation) attend-elle la clôture de paie de ce pays ? -->
        <div class="ls-pl-switch">
          <daf-toggle
            [checked]="plRequiresDraft()"
            [options]="{ label: ('PAYROLL.LEAVE_SETTINGS.PL_REQUIRES_CLOSURE' | translate), disabled: saving() }"
            (checkedChange)="plRequiresDraft.set($event); closingError.set(null)" />
          <p class="ls-pl-switch__hint">{{ (plRequiresDraft()
              ? 'PAYROLL.LEAVE_SETTINGS.PL_REQUIRES_CLOSURE_ON_HINT'
              : 'PAYROLL.LEAVE_SETTINGS.PL_REQUIRES_CLOSURE_OFF_HINT') | translate }}</p>
        </div>
        @if (closingExampleText(closingDayDraft(), autoDelayDraft(), inputDeadlineDraft()); as ex) {
          <p class="ls-example">{{ ex }}</p>
        }
        @if (closingError()) {
          <div class="admin-error-banner" role="alert">{{ closingError() }}</div>
        }
        <app-admin-modal-footer
          [saveLabel]="'PAYROLL.LEAVE_SETTINGS.SAVE_CLOSING' | translate"
          [cancelLabel]="'PAYROLL.LEAVE_SETTINGS.RESET_PERIOD' | translate"
          [saving]="saving()"
          (save)="saveClosing()"
          (cancel)="closingModal?.close()" />
      </div>
    </ng-template>

    <!-- Pop-up : majoration par jour de week-end -->
    <ng-template #daysTpl>
      <div class="ls-modal">
        <p class="ls-hint">{{ 'PAYROLL.LEAVE_SETTINGS.OT_DAYS_MODAL_HINT' | translate }}</p>
        <div class="ls-days">
          @for (d of overtime()?.days ?? []; track d.dayOfWeek) {
            <daf-form-field
              [value]="dayDraft()[d.dayOfWeek] ?? ''"
              (valueChange)="onDayPct(d.dayOfWeek, $event)"
              [options]="{ type: 'number', align: 'end', fullWidth: true, suffixText: '%',
                           label: dayLabel(d.dayOfWeek),
                           hint: defaultPctHint() }" />
          }
        </div>
        @if (otError()) {
          <div class="admin-error-banner" role="alert">{{ otError() }}</div>
        }
        <app-admin-modal-footer
          [saveLabel]="'PAYROLL.LEAVE_SETTINGS.OT_SAVE_DAYS' | translate"
          [cancelLabel]="'PAYROLL.LEAVE_SETTINGS.RESET_PERIOD' | translate"
          [saving]="otSaving()"
          [disabled]="!daysDirty()"
          (save)="saveDays()"
          (cancel)="daysModal?.close()" />
      </div>
    </ng-template>

    <!-- Pop-up : plafond d'un rôle -->
    <ng-template #roleCapTpl>
      <div class="ls-modal">
        <p class="ls-hint">{{ 'PAYROLL.LEAVE_SETTINGS.OT_ROLE_MODAL_HINT' | translate: { country: countryCapText() } }}</p>
        <daf-form-field
          [value]="roleCapDraft() ?? ''"
          (valueChange)="roleCapDraft.set(toNumber($event))"
          [options]="{ type: 'number', align: 'end', fullWidth: true, suffixText: 'h',
                       label: ('PAYROLL.LEAVE_SETTINGS.OT_CAP_LABEL' | translate),
                       hint: ('PAYROLL.LEAVE_SETTINGS.OT_CAP_HINT' | translate) }" />
        @if (roleCapError()) {
          <div class="admin-error-banner" role="alert">{{ roleCapError() }}</div>
        }
        <app-admin-modal-footer
          [saveLabel]="'PAYROLL.LEAVE_SETTINGS.OT_SAVE' | translate"
          [cancelLabel]="'PAYROLL.LEAVE_SETTINGS.RESET_PERIOD' | translate"
          [saving]="otSaving()"
          (save)="saveRoleCap()"
          (cancel)="roleModal?.close()" />
      </div>
    </ng-template>
  `,
  styles: [ADMIN_SECTION_STYLES, `
    /* Les cartes des 3 sections suivent la démo daf360 (utilitaires de la bibliothèque) ;
       ne restent ici que l'empilement des blocs et le contenu des pop-ups. */
    .ls-block { display: flex; flex-direction: column; gap: 16px; margin-top: 4px; }
    .ls-hint { margin: 0; font-size: 0.8125rem; color: var(--color-on-surface-variant); max-width: 900px; }
    .ls-days { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 280px)); gap: 16px; }
    .ls-example { margin: 0; color: var(--daf-text-muted, #5b6b73); }
    .ls-pl-switch { display: flex; flex-direction: column; gap: 4px; padding-top: 4px; }
    .ls-pl-switch__hint { margin: 0; font-size: 12px; color: var(--daf-text-muted, #5b6b73); max-width: 46ch; }
    .ls-modal { display: flex; flex-direction: column; gap: 16px; }
  `],
})
export class LeaveSettingsAdminComponent {
  readonly table = viewChild(DataTableComponent);

  /** The page's entity (header flags / `?pays=`), from parameter-sets. */
  readonly entityPaysId = input<number | null>(null, { alias: 'paysId' });
  /** Its label, shown in the section subtitle. */
  readonly entityPaysLabel = input<string>('', { alias: 'paysLabel' });
  /** Pays affichés par la barre (`listPaysIds`) : plusieurs → sélecteur de pays dans l'en-tête. */
  readonly paysIds = input<number[]>([]);

  private readonly api       = inject(PayrollApiService);
  private readonly translate = inject(TranslateService);
  private readonly userStore = inject(UserStore);
  private readonly paysNames = inject(PaysNamesService);
  private readonly notification = inject(NotificationService);

  /** Pays de paie (libellés et options du sélecteur). */
  private readonly payrollPays = signal<PaysDto[]>([]);
  /** Pays choisi dans le sélecteur ; null = celui de la page. */
  private readonly pickedPaysId = signal<number | null>(null);

  constructor() {
    this.api.listPayrollPays().pipe(catchError(() => of([] as PaysDto[]))).subscribe(list => this.payrollPays.set(list));
  }

  /** Le pays réglé : celui du sélecteur s'il est encore affiché, sinon celui de la page. */
  readonly paysId = computed<number | null>(() => {
    const picked = this.pickedPaysId();
    return picked != null && this.paysIds().includes(picked) ? picked : this.entityPaysId();
  });

  readonly paysOptions = computed<SelectOption[]>(() =>
    this.payrollPays().map(p => ({ value: String(p.id), label: `${this.paysNames.name(p.id, p.frenchLabel)} (${p.isoCode})`, imageUrl: flagDataUri(p.isoCode) })));

  /** Libellé du pays réglé (sous-titre). */
  readonly paysLabel = computed(() => {
    const id = this.paysId();
    if (id == null || id === this.entityPaysId()) return this.entityPaysLabel();
    const p = this.payrollPays().find(x => x.id === id);
    return this.paysNames.name(id, p?.frenchLabel ?? String(id));
  });

  pickPays(value: string): void {
    this.pickedPaysId.set(Number(value) || null);
  }

  /** Nouvelle entité de la page (drapeaux changés) : on repart d'elle. */
  private readonly resetPick = effect(() => {
    this.entityPaysId();
    untracked(() => this.pickedPaysId.set(null));
  });

  readonly settings    = signal<LeaveSettingsDto | null>(null);
  readonly loading     = signal(false);
  readonly loadError   = signal(false);
  readonly saving      = signal(false);
  readonly periodError = signal<string | null>(null);
  readonly ruleError   = signal<string | null>(null);

  /** Period being edited: start day 1 = calendar month. */
  readonly startDay = signal<number>(1);
  readonly mode = computed<PeriodMode>(() => (this.startDay() > 1 ? 'shifted' : 'calendar'));
  readonly endDay = computed<number | null>(() => (this.startDay() > 1 ? this.startDay() - 1 : null));

  readonly search  = signal('');
  readonly filters = signal<FilterResult>({});

  readonly canEdit = computed(() =>
    PAYROLL_LEAVE_SETTINGS_EDIT_PERMISSIONS.some(code => this.userStore.hasPermission(code)));

  private t(key: string, params?: Record<string, unknown>): string {
    this.translate.currentLang();
    return this.translate.instant(key, params);
  }

  private locale(): string {
    return this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
  }

  // ── Section servie ────────────────────────────────────────────────────────

  /** Section de l'administration affichée (une carte chacune dans parameter-sets). */
  readonly view = input<LeaveSettingsView>('period');

  /** Titre de la section : le libellé de sa carte. */
  readonly title = computed(() => this.t({
    period:   'PAYROLL.ADMIN_HOME.CARDS.PAY_PERIOD',
    overtime: 'PAYROLL.ADMIN_HOME.CARDS.OVERTIME',
    leaves:   'PAYROLL.ADMIN_HOME.CARDS.LEAVE_DEDUCTIONS',
  }[this.view()]));

  /** Reload whenever the page's entity (flags, `?pays=`) or the section changes — only what
   *  the section shows (HS : leur propre lecture ; période et absences : les réglages du pays). */
  private readonly followPays = effect(() => {
    const id = this.paysId();
    const view = this.view();
    untracked(() => {
      if (view === 'overtime') this.loadOvertime(id);
      else this.load(id);
    });
  });

  // ── Heures supplémentaires de week-end (V43) ─────────────────────────────

  private readonly modal = inject(ModalService);
  private readonly roleCapTpl = viewChild.required<TemplateRef<unknown>>('roleCapTpl');
  private readonly daysTpl = viewChild.required<TemplateRef<unknown>>('daysTpl');
  roleModal: ModalRef | null = null;
  daysModal: ModalRef | null = null;

  /** « Modifier les majorations » : the draft starts from what is saved. */
  openDays(): void {
    this.resetDays();
    this.daysModal = this.modal.open({
      title: this.t('PAYROLL.LEAVE_SETTINGS.OT_DAYS_TITLE'),
      icon: 'percent',
      body: this.daysTpl(),
      size: 'md',
      closeOnBackdrop: false,
    });
  }

  /** « 75 % (Taux et barèmes) » / « Pas de majoration » for a day left empty. */
  readonly inheritedPctText = computed(() => {
    const d = this.overtime()?.defaultPct;
    return d == null
      ? this.t('PAYROLL.LEAVE_SETTINGS.OT_INHERIT_NONE')
      : this.t('PAYROLL.LEAVE_SETTINGS.OT_INHERIT_PCT', { pct: d });
  });

  /** Roles with their own cap (the others follow the country). */
  readonly ownCapRoles = computed(() => (this.overtime()?.roles ?? []).filter(r => r.capHours != null).length);

  /** « 2 jours de « Congé sans solde » pour un salaire de 3 000 et 22 jours ouvrés → … ». */
  readonly deductionExample = computed(() => {
    const list = this.settings()?.leaveTypes ?? [];
    const sample = list.find(r => r.deductsSalary) ?? list[0];
    const salary = 3000, workDays = 22, days = 2;
    const nf = new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 2 });
    return this.t('PAYROLL.LEAVE_SETTINGS.DED_EXAMPLE', {
      type: sample ? this.label(sample) : '—', days,
      salary: nf.format(salary), workDays, total: nf.format(salary / workDays * days),
    });
  });

  readonly overtime = signal<OvertimeSettingsDto | null>(null);
  readonly otError  = signal<string | null>(null);
  readonly otSaving = signal(false);
  /** Majoration typed per weekend day (null = empty field = default). */
  readonly dayDraft = signal<Record<string, number | null>>({});
  readonly roleCapDraft = signal<number | null>(null);
  readonly roleCapError = signal<string | null>(null);
  private editedRole: { roleId: number } | null = null;

  private otSeq = 0;
  private loadOvertime(id: number | null): void {
    const seq = ++this.otSeq;
    this.overtime.set(null);
    this.otError.set(null);
    if (id == null) return;
    this.api.getOvertimeSettings(id).subscribe({
      next: o => { if (seq === this.otSeq) this.applyOvertime(o); },
      error: err => { if (seq === this.otSeq) this.otError.set(errorText(err) ?? this.t('PAYROLL.ADMIN_HOME.LOAD_ERROR')); },
    });
  }

  private applyOvertime(o: OvertimeSettingsDto): void {
    this.overtime.set(o);
    const draft: Record<string, number | null> = {};
    for (const d of o.days) draft[d.dayOfWeek] = d.ownPct;
    this.dayDraft.set(draft);
  }

  toNumber(value: unknown): number | null {
    if (value === '' || value == null) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  dayLabel(dow: string): string {
    const idx = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].indexOf(dow);
    if (idx < 0) return dow;
    const s = new Date(2024, 0, 1 + idx).toLocaleDateString(this.locale(), { weekday: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /** « Vide : 75 % (Taux et barèmes) » / « Vide : pas de majoration ». */
  readonly defaultPctHint = computed(() => {
    const d = this.overtime()?.defaultPct;
    return d == null
      ? this.t('PAYROLL.LEAVE_SETTINGS.OT_DEFAULT_NONE')
      : this.t('PAYROLL.LEAVE_SETTINGS.OT_DEFAULT_PCT', { pct: d });
  });

  /** « 8 h (Taux et barèmes) » / « 8 h (par défaut) ». */
  readonly countryCapText = computed(() => {
    const o = this.overtime();
    if (!o) return '';
    return this.t(o.countryCapFromParams ? 'PAYROLL.LEAVE_SETTINGS.OT_COUNTRY_CAP_PARAM' : 'PAYROLL.LEAVE_SETTINGS.OT_COUNTRY_CAP_DEFAULT',
      { hours: o.countryCap });
  });

  onDayPct(day: string, value: unknown): void {
    this.dayDraft.update(d => ({ ...d, [day]: this.toNumber(value) }));
    this.otError.set(null);
  }

  readonly daysDirty = computed(() => {
    const o = this.overtime();
    const draft = this.dayDraft();
    return !!o && o.days.some(d => (draft[d.dayOfWeek] ?? null) !== (d.ownPct ?? null));
  });

  resetDays(): void {
    const o = this.overtime();
    if (o) this.applyOvertime(o);
    this.otError.set(null);
  }

  /** Saves the changed days one after the other; the last answer is the up-to-date view. */
  saveDays(): void {
    const id = this.paysId();
    const o = this.overtime();
    if (id == null || !o || this.otSaving()) return;
    const draft = this.dayDraft();
    const changed = o.days.filter(d => (draft[d.dayOfWeek] ?? null) !== (d.ownPct ?? null));
    const bad = changed.find(d => { const v = draft[d.dayOfWeek]; return v != null && (v < 0 || v > 500); });
    if (bad) { this.otError.set(this.t('PAYROLL.LEAVE_SETTINGS.OT_ERR_PCT')); return; }
    if (!changed.length) return;
    this.otSaving.set(true);
    concat(...changed.map(d => this.api.saveOvertimeDayRate(id, d.dayOfWeek, draft[d.dayOfWeek] ?? null)))
      .pipe(last())
      .subscribe({
        next: view => { this.otSaving.set(false); this.applyOvertime(view); this.daysModal?.close(); },
        error: err => { this.otSaving.set(false); this.otError.set(errorText(err) ?? this.t('PAYROLL.ADMIN.ERROR')); },
      });
  }

  // Plafond par rôle

  readonly roleSearch = signal('');

  onRoleSearch(value: string): void {
    this.roleSearch.set(value);
    this.rolePager.go(0);
  }

  /** Filtre du tableau des rôles : « Plafond propre » / « Suit le pays ». */
  readonly roleFilters = signal<FilterResult>({});

  readonly roleFilterFields = computed<FilterField[]>(() => [
    { name: 'source', label: this.t('PAYROLL.LEAVE_SETTINGS.OT_COL_SOURCE'), type: 'select',
      placeholder: this.t('PAYROLL.SALARY_ADVANCES.FILTER.ALL'),
      options: [
        { value: 'role',    label: this.t('PAYROLL.LEAVE_SETTINGS.OT_FILTER_OWN') },
        { value: 'country', label: this.t('PAYROLL.LEAVE_SETTINGS.OT_FILTER_COUNTRY') },
      ] },
  ]);

  readonly roleFilterConfig = computed<SearchToolbarFilterConfig>(() => {
    const seed = pickValue(this.roleFilters(), 'source');
    return {
      title: this.t('PAYROLL.SALARY_ADVANCES.FILTER.TITLE'),
      triggerLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.TRIGGER'),
      applyLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.APPLY'),
      cancelLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.CANCEL'),
      resetLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.RESET'),
      align: 'right',
      initialValues: { source: seed ? [seed] : [] },
    };
  });

  onRoleFilters(value: FilterResult): void {
    this.roleFilters.set(value);
    this.rolePager.go(0);
  }

  /** Rôle, plafond appliqué (le sien, sinon celui du pays) et d'où il vient. */
  readonly roleColumns = computed<TableColumn[]>(() => [
    { key: 'role',    label: this.t('PAYROLL.LEAVE_SETTINGS.OT_COL_ROLE'), sortable: true },
    { key: 'applied', label: this.t('PAYROLL.LEAVE_SETTINGS.OT_COL_APPLIED'), sortable: true,
      sortAccessor: row => row['appliedValue'] as number },
    { key: 'source',  label: this.t('PAYROLL.LEAVE_SETTINGS.OT_COL_SOURCE'), type: 'badge', sortable: true },
    rowMenuColumn(),
  ]);

  readonly roleRows = computed<TableRow[]>(() => {
    const o = this.overtime();
    if (!o) return [];
    const en = this.translate.currentLang() === 'en';
    const q = this.roleSearch().trim().toLowerCase();
    const source = pickValue(this.roleFilters(), 'source');
    return o.roles
      .filter(r => !q || (r.labelFr ?? '').toLowerCase().includes(q) || (r.labelEn ?? '').toLowerCase().includes(q))
      .filter(r => !source || (source === 'role') === (r.capHours != null))
      .map(r => {
        const own = r.capHours != null;
        const applied = own ? r.capHours! : o.countryCap;
        return {
          role: (en ? r.labelEn : r.labelFr) || r.labelFr,
          applied: this.t('PAYROLL.LEAVE_SETTINGS.OT_HOURS', { hours: applied }),
          appliedValue: applied,
          source: {
            label: this.t(own ? 'PAYROLL.LEAVE_SETTINGS.OT_SOURCE_ROLE' : 'PAYROLL.LEAVE_SETTINGS.OT_SOURCE_COUNTRY'),
            options: { variant: own ? 'teal' : 'neutral', size: 'sm', dot: true },
          } satisfies BadgeCell,
          _source: r,
        };
      });
  });

  // ── Indicateurs, alertes et exemple (section « Heures supplémentaires ») ─────

  /** Une tuile par jour de week-end : la majoration appliquée et d'où elle vient. */
  readonly otKpiDays = computed(() => {
    const o = this.overtime();
    if (!o) return [];
    return o.days.map(d => ({
      dayOfWeek: d.dayOfWeek,
      label: this.dayLabel(d.dayOfWeek),
      own: d.ownPct != null,
      value: d.effectivePct != null ? `${d.effectivePct} %` : this.t('PAYROLL.LEAVE_SETTINGS.OT_INHERIT_NONE'),
      source: d.ownPct != null ? this.t('PAYROLL.LEAVE_SETTINGS.OT_SRC_OWN')
        : d.effectivePct != null ? this.t('PAYROLL.LEAVE_SETTINGS.OT_SRC_PARAMS') : null,
    }));
  });

  /** « 4 h un samedi, taux horaire 10 → 4 × 10 × 1,75 = 70 » — un exemple par jour de week-end. */
  readonly otExamples = computed<string[]>(() => {
    const o = this.overtime();
    if (!o) return [];
    const hours = Math.min(4, o.countryCap);
    const rate = 10;
    const nf = new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 2 });
    return o.days.map(d => {
      const factor = 1 + (d.effectivePct ?? 0) / 100;
      return this.t('PAYROLL.LEAVE_SETTINGS.OT_EXAMPLE', {
        hours, day: this.dayLabel(d.dayOfWeek).toLowerCase(), rate,
        factor: nf.format(factor), total: nf.format(hours * rate * factor),
      });
    });
  });

  /** Erreur de « Revenir au plafond du pays » (action directe, sans pop-up). */
  readonly roleResetError = signal<string | null>(null);

  /** Retire le plafond propre du rôle : il suit de nouveau celui du pays. */
  resetRoleCap(r: { roleId: number }): void {
    const id = this.paysId();
    if (id == null || this.otSaving()) return;
    this.otSaving.set(true);
    this.roleResetError.set(null);
    this.api.saveOvertimeRoleCap(id, r.roleId, null).subscribe({
      next: view => { this.otSaving.set(false); this.applyOvertime(view); },
      error: err => { this.otSaving.set(false); this.roleResetError.set(errorText(err) ?? this.t('PAYROLL.ADMIN.ERROR')); },
    });
  }

  readonly rolePager = new AdminPager(() => this.roleRows(), () => this.roleColumns());

  readonly roleTableConfig = computed<TableConfig>(() => ({
    showHeader: false, hoverable: true,
    ...tableTools(this.translate),
    ...delegatedSort(untracked(this.rolePager.sort)),
    rowId: row => (row['_source'] as { roleId: number }).roleId,
    emptyMessage: this.t('PAYROLL.LEAVE_SETTINGS.OT_NO_ROLES'),
  }));

  /** Actions d'une ligne de rôle, dans le menu ⋮ de la colonne `_actions` (aucune sans droit de modification). */
  readonly roleActions = computed<TableAction[]>(() => this.canEdit() ? [
    { id: 'edit', icon: 'edit', tooltip: this.t('PAYROLL.LEAVE_SETTINGS.OT_EDIT_ROLE'),
      onClick: row => this.openRoleCap(row['_source'] as { roleId: number; labelFr: string; labelEn: string; capHours: number | null }) },
    { id: 'reset', icon: 'undo', tooltip: this.t('PAYROLL.LEAVE_SETTINGS.OT_RESET_ROLE'),
      hidden: row => (row['_source'] as { capHours: number | null }).capHours == null,
      disabled: () => this.otSaving(),
      onClick: row => this.resetRoleCap(row['_source'] as { roleId: number }) },
  ] : []);

  openRoleCap(r: { roleId: number; labelFr: string; labelEn: string; capHours: number | null }): void {
    this.editedRole = { roleId: r.roleId };
    this.roleCapDraft.set(r.capHours);
    this.roleCapError.set(null);
    this.roleModal = this.modal.open({
      title: this.t('PAYROLL.LEAVE_SETTINGS.OT_ROLE_MODAL_TITLE', {
        role: (this.translate.currentLang() === 'en' ? r.labelEn : r.labelFr) || r.labelFr,
      }),
      icon: 'schedule',
      body: this.roleCapTpl(),
      size: 'sm',
      closeOnBackdrop: false,
    });
  }

  saveRoleCap(): void {
    const id = this.paysId();
    const role = this.editedRole;
    if (id == null || !role || this.otSaving()) return;
    const hours = this.roleCapDraft();
    if (hours != null && (hours < 0 || hours > 24)) {
      this.roleCapError.set(this.t('PAYROLL.LEAVE_SETTINGS.OT_ERR_CAP'));
      return;
    }
    this.otSaving.set(true);
    this.api.saveOvertimeRoleCap(id, role.roleId, hours).subscribe({
      next: view => { this.otSaving.set(false); this.applyOvertime(view); this.roleModal?.close(); },
      error: err => { this.otSaving.set(false); this.roleCapError.set(errorText(err) ?? this.t('PAYROLL.ADMIN.ERROR')); },
    });
  }

  private loadSeq = 0;
  private load(id: number | null): void {
    const seq = ++this.loadSeq;
    this.settings.set(null);
    this.periodError.set(null);
    this.ruleError.set(null);
    if (id == null) { this.loading.set(false); return; }
    this.loading.set(true);
    this.loadError.set(false);
    this.api.getLeaveSettings(id).subscribe({
      next: s => { if (seq === this.loadSeq) { this.apply(s); this.loading.set(false); } },
      error: () => { if (seq === this.loadSeq) { this.loadError.set(true); this.loading.set(false); } },
    });
  }

  private apply(s: LeaveSettingsDto): void {
    this.settings.set(s);
    this.startDay.set(s.periodStartDay > 1 ? s.periodStartDay : 1);
  }

  /** « Tunisie — … » : le pays réglé, puis l'aide de la section (pour les absences, le résumé
   *  « N type(s) retenu(s) sur M »). */
  readonly subtitle = computed(() => {
    const pays = this.paysLabel() || '—';
    switch (this.view()) {
      case 'overtime': return this.t('PAYROLL.LEAVE_SETTINGS.OVERTIME_SUBTITLE', { pays });
      case 'leaves':
        return this.settings()
          ? this.t('PAYROLL.LEAVE_SETTINGS.LEAVES_SUBTITLE', { pays, summary: this.deductedSummary() })
          : this.t('PAYROLL.LEAVE_SETTINGS.SUBTITLE', { pays });
      default: return this.t('PAYROLL.LEAVE_SETTINGS.PERIOD_SUBTITLE', { pays });
    }
  });

  // ── Période ───────────────────────────────────────────────────────────────

  private monthName(y: number, m: number): string {
    const s = new Date(y, m, 1).toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /** From / to of month m (0-based) of year y with a given start day. */
  private range(y: number, m: number, start: number): { from: Date; to: Date } {
    return start <= 1
      ? { from: new Date(y, m, 1), to: new Date(y, m + 1, 0) }
      : { from: new Date(y, m - 1, start), to: new Date(y, m, start - 1) };
  }

  private dm(d: Date): string {
    return d.toLocaleDateString(this.locale(), { day: '2-digit', month: '2-digit' });
  }

  // Card « Période en vigueur » — always the SAVED setting, never the draft of the pop-up.

  private readonly savedStart = computed(() => {
    const s = this.settings()?.periodStartDay ?? 1;
    return s > 1 ? s : 1;
  });

  readonly savedModeText = computed(() =>
    this.t(this.savedStart() > 1 ? 'PAYROLL.LEAVE_SETTINGS.MODE_SHIFTED' : 'PAYROLL.LEAVE_SETTINGS.MODE_CALENDAR'));

  readonly savedStartText = computed(() => {
    const s = this.savedStart();
    return s > 1
      ? this.t('PAYROLL.LEAVE_SETTINGS.FACT_START_SHIFTED', { day: s })
      : this.t('PAYROLL.LEAVE_SETTINGS.FACT_START_CALENDAR');
  });

  readonly savedEndText = computed(() => {
    const s = this.savedStart();
    return s > 1
      ? this.t('PAYROLL.LEAVE_SETTINGS.FACT_END_SHIFTED', { day: s - 1 })
      : this.t('PAYROLL.LEAVE_SETTINGS.FACT_END_CALENDAR');
  });

  /**
   * Indicateurs du mois en cours (section « Période et clôture ») — toujours le réglage
   * ENREGISTRÉ : période en cours, date limite de saisie, objectif et clôture automatique,
   * chacune avec sa date relative (« dans 3 jour(s) »), plus les alertes de cohérence. Mêmes
   * règles de dates que la clôture (`autoCloseExample`, `inputDeadlineDate`).
   */
  readonly closingInfo = computed(() => {
    const s = this.settings();
    if (!s) return null;
    this.translate.currentLang();
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const today = new Date(y, m, now.getDate()).getTime();
    const r = this.range(y, m, this.savedStart());
    const ex = autoCloseExample(s.closingDay ?? null, s.autoCloseDelayDays ?? null, y, m + 1);
    const lockIso = inputDeadlineDate(s.inputDeadlineDay ?? null, y, m + 1);

    const at = (iso: string) => {
      const d = new Date(iso + 'T00:00:00');
      const days = Math.round((d.getTime() - today) / 86_400_000);
      return {
        date: d.toLocaleDateString(this.locale()),
        rel: days === 0 ? this.t('PAYROLL.LEAVE_SETTINGS.REL_TODAY')
          : days > 0 ? this.t('PAYROLL.LEAVE_SETTINGS.REL_IN_DAYS', { days })
          : this.t('PAYROLL.LEAVE_SETTINGS.REL_DAYS_AGO', { days: -days }),
        /** Aujourd'hui ou dans 3 jours au plus : le delta passe en orange. */
        soon: days >= 0 && days <= 3,
      };
    };
    const lock = lockIso ? at(lockIso) : null;
    const target = ex ? at(ex.target) : null;
    const auto = ex?.autoClose ? at(ex.autoClose) : null;

    return {
      periodRange: `${this.dm(r.from)} → ${this.dm(r.to)}`,
      month: this.monthName(y, m),
      lock, target, auto,
    };
  });

  readonly savedTimeline = computed(() => this.timelineFor(this.savedStart()));

  private readonly periodTpl = viewChild.required<TemplateRef<unknown>>('periodTpl');
  periodModal: ModalRef | null = null;

  /** « Modifier la période » : the pop-up starts from what is saved. */
  openPeriod(): void {
    this.resetPeriod();
    this.periodModal = this.modal.open({
      title: this.t('PAYROLL.LEAVE_SETTINGS.PERIOD_TITLE'),
      icon: 'date_range',
      body: this.periodTpl(),
      size: 'md',
      closeOnBackdrop: false,
    });
  }

  readonly modeOptions = computed<RadioOption[]>(() => [
    { value: 'calendar', label: this.t('PAYROLL.LEAVE_SETTINGS.MODE_CALENDAR'), hint: this.t('PAYROLL.LEAVE_SETTINGS.MODE_CALENDAR_HINT') },
    { value: 'shifted',  label: this.t('PAYROLL.LEAVE_SETTINGS.MODE_SHIFTED'),  hint: this.t('PAYROLL.LEAVE_SETTINGS.MODE_SHIFTED_HINT') },
  ]);

  readonly startDayOptions = computed<SelectOption[]>(() =>
    Array.from({ length: 27 }, (_, i) => i + 2).map(d => ({
      value: String(d), label: this.t('PAYROLL.LEAVE_SETTINGS.DAY_OPTION', { start: d, end: d - 1 }),
    })));

  onMode(value: string): void {
    this.periodError.set(null);
    if (value === 'calendar') this.startDay.set(1);
    else if (this.startDay() <= 1) {
      const saved = this.settings()?.periodStartDay ?? 1;
      this.startDay.set(saved > 1 ? saved : 21);
    }
  }

  onStart(value: string | undefined): void {
    const d = Number(value);
    if (Number.isInteger(d) && d >= 2 && d <= 28) this.startDay.set(d);
    this.periodError.set(null);
  }

  /** Previous, current and next month with the period being edited — the pop-up's preview. */
  readonly timeline = computed<StepperStep[]>(() => this.timelineFor(this.startDay()));

  private timelineFor(start: number): StepperStep[] {
    const now = new Date();
    return [-1, 0, 1].map(offset => {
      const ref = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      const r = this.range(ref.getFullYear(), ref.getMonth(), start);
      return {
        title: this.monthName(ref.getFullYear(), ref.getMonth()),
        subtitle: this.dm(r.from) + ' → ' + this.dm(r.to),
        icon: offset === 0 ? 'today' : 'calendar_month',
      };
    });
  }

  readonly periodDirty = computed(() => {
    const s = this.settings();
    return !!s && (s.periodStartDay > 1 ? s.periodStartDay : 1) !== this.startDay();
  });

  resetPeriod(): void {
    const s = this.settings();
    if (s) this.startDay.set(s.periodStartDay > 1 ? s.periodStartDay : 1);
    this.periodError.set(null);
  }

  savePeriod(): void {
    const id = this.paysId();
    if (id == null || this.saving()) return;
    const start = this.startDay();
    this.saving.set(true);
    this.periodError.set(null);
    this.api.saveLeavePeriod(id, start, start > 1 ? start - 1 : null).subscribe({
      next: s => { this.saving.set(false); this.apply(s); this.periodModal?.close(); },
      error: err => { this.saving.set(false); this.periodError.set(errorText(err) ?? this.t('PAYROLL.ADMIN.ERROR')); },
    });
  }

  // ── Clôture mensuelle (V46) ──────────────────────────────────────────────

  readonly canEditClosing = computed(() =>
    PAYROLL_CLOSE_PERIOD_PERMISSIONS.some(code => this.userStore.hasPermission(code)));
  readonly closingDayDraft = signal<number | null>(null);
  readonly autoDelayDraft = signal<number | null>(null);
  readonly inputDeadlineDraft = signal<number | null>(null);
  readonly plRequiresDraft = signal(true);
  readonly closingError = signal<string | null>(null);
  private readonly closingTpl = viewChild.required<TemplateRef<unknown>>('closingTpl');
  closingModal: ModalRef | null = null;

  /** « Novembre 2026 : objectif le 25/11/2026, clôture automatique dans la nuit suivant le 30/11/2026 ». */
  closingExampleText(day: number | null, delay: number | null, inputDeadlineDay: number | null = null): string | null {
    const now = new Date();
    const ex = autoCloseExample(day, delay, now.getFullYear(), now.getMonth() + 1);
    const lock = inputDeadlineDate(inputDeadlineDay, now.getFullYear(), now.getMonth() + 1);
    if (!ex && !lock) return null;
    const fmt = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString(this.locale());
    const month = now.toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' });
    const label = month.charAt(0).toUpperCase() + month.slice(1);
    const lockText = lock ? this.t('PAYROLL.LEAVE_SETTINGS.INPUT_LOCK_AFTER', { date: fmt(lock) }) : null;
    if (!ex) return `${label}${this.translate.currentLang() === 'en' ? ': ' : ' : '}${lockText}`;
    const base = ex.autoClose
      ? this.t('PAYROLL.LEAVE_SETTINGS.CLOSING_EXAMPLE_AUTO', { month: label, target: fmt(ex.target), auto: fmt(ex.autoClose) })
      : this.t('PAYROLL.LEAVE_SETTINGS.CLOSING_EXAMPLE', { month: label, target: fmt(ex.target) });
    return lockText ? `${base}, ${lockText}` : base;
  }

  openClosing(): void {
    const s = this.settings();
    this.closingDayDraft.set(s?.closingDay ?? null);
    this.autoDelayDraft.set(s?.autoCloseDelayDays ?? null);
    this.inputDeadlineDraft.set(s?.inputDeadlineDay ?? null);
    this.plRequiresDraft.set(s?.plRequiresPayrollClosure !== false);
    this.closingError.set(null);
    this.closingModal = this.modal.open({
      title: this.t('PAYROLL.LEAVE_SETTINGS.CLOSING_CARD_TITLE'),
      icon: 'event_available',
      body: this.closingTpl(),
      size: 'md',
      closeOnBackdrop: false,
    });
  }

  saveClosing(): void {
    const id = this.paysId();
    if (id == null || this.saving()) return;
    this.saving.set(true);
    this.closingError.set(null);
    this.api.saveLeaveClosing(id, this.closingDayDraft(), this.autoDelayDraft(), this.inputDeadlineDraft(),
        this.plRequiresDraft()).subscribe({
      next: s => { this.saving.set(false); this.apply(s); this.closingModal?.close(); },
      error: err => { this.saving.set(false); this.closingError.set(errorText(err) ?? this.t('PAYROLL.ADMIN.ERROR')); },
    });
  }

  // ── Types d'absence ───────────────────────────────────────────────────────

  private label(r: LeaveTypeRuleDto): string {
    return (this.translate.currentLang() === 'en' ? r.labelEn : r.labelFr) || r.code;
  }

  /** « 1 type retenu sur 14 » under the block title. */
  readonly deductedSummary = computed(() => {
    const list = this.settings()?.leaveTypes ?? [];
    return this.t('PAYROLL.LEAVE_SETTINGS.DEDUCTED_SUMMARY', {
      count: list.filter(r => r.deductsSalary).length, total: list.length,
    });
  });

  private yesNo(): SelectOption[] {
    return [
      { value: 'yes', label: this.t('PAYROLL.LEAVE_SETTINGS.DEDUCTED') },
      { value: 'no',  label: this.t('PAYROLL.LEAVE_SETTINGS.PAID') },
    ];
  }

  readonly filterFields = computed<FilterField[]>(() => {
    const all = this.t('PAYROLL.SALARY_ADVANCES.FILTER.ALL');
    return [
      { name: 'deducts', label: this.t('PAYROLL.LEAVE_SETTINGS.COL_DEDUCTS'), type: 'select', placeholder: all, options: this.yesNo() },
      { name: 'balance', label: this.t('PAYROLL.LEAVE_SETTINGS.COL_BALANCE'), type: 'multiselect', placeholder: all, options: [
        { value: 'CONGE',   label: this.t('PAYROLL.LEAVE_SETTINGS.BALANCE_CONGE') },
        { value: 'MALADIE', label: this.t('PAYROLL.LEAVE_SETTINGS.BALANCE_MALADIE') },
        { value: 'NONE',    label: this.t('PAYROLL.LEAVE_SETTINGS.BALANCE_NONE') },
      ] },
      { name: 'rh', label: this.t('PAYROLL.LEAVE_SETTINGS.COL_RH'), type: 'multiselect', placeholder: all, options: [
        { value: 'active',   label: this.t('PAYROLL.LEAVE_SETTINGS.RH_ACTIVE') },
        { value: 'inactive', label: this.t('PAYROLL.LEAVE_SETTINGS.RH_INACTIVE') },
        { value: 'removed',  label: this.t('PAYROLL.LEAVE_SETTINGS.RH_REMOVED') },
      ] },
    ];
  });

  /** Solde utilisé par un type : CONGE / MALADIE, sinon NONE. */
  private balanceKey(r: LeaveTypeRuleDto): string {
    return r.tracksBalance && r.balanceField ? r.balanceField.toUpperCase() : 'NONE';
  }

  /** Statut du type dans le catalogue RH : active / inactive / removed. */
  private rhKey(r: LeaveTypeRuleDto): string {
    return !r.inCatalogue ? 'removed' : r.active ? 'active' : 'inactive';
  }

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    const seed = pickValue(this.filters(), 'deducts');
    return {
      title: this.t('PAYROLL.SALARY_ADVANCES.FILTER.TITLE'),
      triggerLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.TRIGGER'),
      applyLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.APPLY'),
      cancelLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.CANCEL'),
      resetLabel: this.t('PAYROLL.SALARY_ADVANCES.FILTER.RESET'),
      align: 'right',
      initialValues: { deducts: seed ? [seed] : [], balance: many(this.filters()['balance']), rh: many(this.filters()['rh']) },
    };
  });

  /** Search and filters go back to the first page, as on the other payroll lists. */
  onSearch(value: string): void {
    this.search.set(value);
    this.pager.go(0);
  }

  onFilters(value: FilterResult): void {
    this.filters.set(value);
    this.pager.go(0);
  }

  readonly columns = computed<TableColumn[]>(() => [
    { key: 'type',    label: this.t('PAYROLL.LEAVE_SETTINGS.COL_TYPE'), type: 'custom', sortable: true,
      sortAccessor: row => String(row['type']) },
    { key: 'balance', label: this.t('PAYROLL.LEAVE_SETTINGS.COL_BALANCE'), type: 'badge', sortable: true },
    { key: 'rh',      label: this.t('PAYROLL.LEAVE_SETTINGS.COL_RH'), type: 'badge', sortable: true },
    { key: 'deducts', label: this.t('PAYROLL.LEAVE_SETTINGS.COL_DEDUCTS'), type: 'custom', sortable: true,
      sortAccessor: row => (row['deductsValue'] ? 1 : 0) },
    { key: 'updatedAt', label: this.t('PAYROLL.LEAVE_SETTINGS.COL_UPDATED'), type: 'date', sortable: true,
      format: { locale: this.locale(), dateStyle: 'short' } },
  ]);

  readonly rows = computed<TableRow[]>(() => {
    const list = this.settings()?.leaveTypes ?? [];
    const q = this.search().trim().toLowerCase();
    const deducts = pickValue(this.filters(), 'deducts');
    const balances = many(this.filters()['balance']);
    const rhs = many(this.filters()['rh']);
    return list
      .filter(r => (!q || this.label(r).toLowerCase().includes(q) || r.code.toLowerCase().includes(q))
        && (!deducts || r.deductsSalary === (deducts === 'yes'))
        && (balances.length === 0 || balances.includes(this.balanceKey(r)))
        && (rhs.length === 0 || rhs.includes(this.rhKey(r))))
      .map(r => ({
        /** Jamais modifié : vide (trié en dernier par la table). */
        updatedAt: r.updatedAt ?? null,
        type: this.label(r),
        code: r.code,
        balance: {
          label: r.tracksBalance && r.balanceField
            ? this.t('PAYROLL.LEAVE_SETTINGS.BALANCE_' + r.balanceField.toUpperCase())
            : this.t('PAYROLL.LEAVE_SETTINGS.BALANCE_NONE'),
          options: { variant: r.tracksBalance && r.balanceField ? 'info' : 'neutral', size: 'sm' },
        } satisfies BadgeCell,
        rh: {
          label: this.t(!r.inCatalogue ? 'PAYROLL.LEAVE_SETTINGS.RH_REMOVED'
            : r.active ? 'PAYROLL.LEAVE_SETTINGS.RH_ACTIVE' : 'PAYROLL.LEAVE_SETTINGS.RH_INACTIVE'),
          options: { variant: !r.inCatalogue ? 'danger' : r.active ? 'success' : 'neutral', size: 'sm', dot: true },
        } satisfies BadgeCell,
        deductsValue: r.deductsSalary,
        _source: r,
      }));
  });

  /** Sorted over the whole list, then cut in pages of the chosen size. */
  readonly pager = new AdminPager(() => this.rows(), () => this.columns());

  private readonly memory = rememberAdminState('leave-settings', {
    search: this.search, filters: this.filters, page: this.pager.page, sort: this.pager.sort,
  });

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false, hoverable: true,
    ...tableTools(this.translate),
    ...delegatedSort(untracked(this.pager.sort)),
    rowId: row => (row['_source'] as LeaveTypeRuleDto).code,
    emptyMessage: this.t('PAYROLL.LEAVE_SETTINGS.EMPTY'),
  }));

  setRule(r: LeaveTypeRuleDto, deducts: boolean): void {
    const id = this.paysId();
    if (id == null || this.saving() || r.deductsSalary === deducts) return;
    this.saving.set(true);
    this.ruleError.set(null);
    this.api.saveLeaveRule(id, r.code, deducts).subscribe({
      next: s => {
        this.saving.set(false);
        this.settings.set(s);
        // L'interrupteur enregistre au clic : on le confirme.
        this.notification.success(this.t(deducts ? 'PAYROLL.LEAVE_SETTINGS.DED_SAVED_ON' : 'PAYROLL.LEAVE_SETTINGS.DED_SAVED_OFF',
          { type: this.label(r) }));
      },
      error: err => {
        this.saving.set(false);
        const message = errorText(err) ?? this.t('PAYROLL.ADMIN.ERROR');
        // The toggle had already moved: reload what is saved, then say why it failed.
        this.load(id);
        this.ruleError.set(message);
      },
    });
  }
}

function errorText(err: unknown): string | null {
  const body = (err as { error?: { detail?: string; message?: string } } | null)?.error;
  return body?.detail ?? body?.message ?? null;
}

/** Valeurs d'un `multiselect` appliqué — ou d'un ancien `select` mémorisé (`string`). */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter(x => x != null && x !== '').map(String);
  return v == null || v === '' ? [] : [String(v)];
}

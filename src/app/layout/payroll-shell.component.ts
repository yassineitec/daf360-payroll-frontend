import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component,
  Injector, OnInit, computed, inject,
} from '@angular/core';
import { Router, NavigationEnd, RouterOutlet, ActivatedRoute } from '@angular/router';
import { filter, map } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { CountryPickerComponent, RadialMenuComponent, SideNavComponent } from '@khalilrebhiitec/daf360';
import { CountryPickerService } from '../core/country-picker.service';
import { HelpCenterComponent } from '../shared/guide/help-center.component';
import { HelpChatComponent } from '../shared/guide/help-chat.component';
import type { NavItem, RadialMenuConfig, RadialMenuItem, SideNavConfig } from '@khalilrebhiitec/daf360';
import { UserStore } from '../core/user.store';
import { CURRENCY_GLYPHS, CurrencyService, SUPPORTED_CURRENCIES } from '../core/currency.service';
import { RemoteStylesService } from '../core/remote-styles.service';
import { PAYROLL_NAV_DEFS, activeNavRoute, type PayrollNavDef } from '../core/payroll-nav';
import { environment } from '../../environments/environment';
import { CurrencySwitchComponent } from './currency-switch.component';

@Component({
  selector: 'app-payroll-shell',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, SideNavComponent, CountryPickerComponent, RadialMenuComponent, HelpCenterComponent, HelpChatComponent, CurrencySwitchComponent],
  templateUrl: './payroll-shell.component.html',
  styleUrl: './payroll-shell.component.scss',
})
export class PayrollShellComponent implements OnInit {
  private readonly userStore    = inject(UserStore);
  private readonly router       = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly remoteStyles = inject(RemoteStylesService);
  private readonly injector     = inject(Injector);
  private readonly cdr          = inject(ChangeDetectorRef);
  private readonly translate    = inject(TranslateService);
  /** Sélecteur de pays du bas de la barre latérale (lib 5.19.0) — chargé dès l'ouverture. */
  readonly countryPicker = (() => { const s = inject(CountryPickerService); s.load(); return s; })();
  private readonly currencySvc  = inject(CurrencyService);

  ngOnInit(): void {
    this.remoteStyles.injectStyles(environment.stylesUrl);
    this.cdr.detectChanges();
  }

  private readonly rawUrl = toSignal(
    this.router.events.pipe(
      filter(e => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url, injector: this.injector },
  );

  /**
   * The URL reduced to a nav segment — `daf-side-nav` compares by strict equality, so
   * handing it the absolute `/payroll/simulator` left every entry unlit. See
   * `core/payroll-nav.ts`.
   */
  readonly activeRoute = computed(() => activeNavRoute(this.rawUrl() ?? ''));

  /**
   * Libellés du sélecteur de pays, traduits ICI (TranslateService enfant de la paie, qui a les
   * clés `PAYROLL.*`) et non dans CountryPickerService, racine, qui ne les voit pas.
   * « Tous les pays » : première ligne du menu en multi-pays.
   */
  readonly allCountriesLabel = computed<string | undefined>(() => {
    this.translate.currentLang();
    if (!this.countryPicker.multiCountry()) return undefined;
    return this.translate.instant('PAYROLL.PAYSLIPS.HISTORY.FILTER_ALL_PAYS');
  });

  /** « 2 pays » / « 2 countries » : la lib a un défaut français (`n => `${n} pays``), sans i18n. */
  readonly severalLabel = computed<(n: number) => string>(() => {
    this.translate.currentLang();
    return (n: number) => this.translate.instant('PAYROLL.COMMON.COUNTRIES_SELECTED', { n });
  });

  /** Translated like `hr-shell`/`fact-shell`: `currentLang()` is read so the section
   *  label re-translates on a language switch (`instant` alone is not reactive). */
  readonly sideNavConfig = computed<SideNavConfig>(() => {
    this.translate.currentLang();
    return {
      sectionLabel: this.translate.instant('PAYROLL.layout.SECTION'),
      // Pas de `collapsible` / `resizable` (lib ≥ 5.22.0) : le rail payroll garde sa largeur
      // fixe de 256px, sans bouton réduire ni poignée.
    };
  });

  private mapNavDefs(defs: PayrollNavDef[]): NavItem[] {
    return defs
      .filter(def => !def.hiddenInSidebar)
      .filter(def =>
        !def.permissions.length ||
        def.permissions.some(code => this.userStore.hasPermission(code)),
      )
      .map((def): NavItem | null => {
        if (def.children?.length) {
          // A group with none of its children visible has nothing to open — drop it,
          // same as `NavItem.children` doc requires (a parent with no reachable screen
          // must not be rendered).
          const children = this.mapNavDefs(def.children);
          return children.length
            ? { id: def.id, label: this.translate.instant(def.labelKey), icon: def.icon, children }
            : null;
        }
        return { id: def.id, label: this.translate.instant(def.labelKey), icon: def.icon, route: def.route };
      })
      .filter((item): item is NavItem => item !== null);
  }

  /** Entries the user is allowed to see. Codes live in `core/payroll-nav.ts` and are the
   *  same ones the route guards enforce, so the sidebar can't offer a page that bounces. */
  readonly navItems = computed<NavItem[]>(() => {
    this.translate.currentLang();
    return this.mapNavDefs(PAYROLL_NAV_DEFS);
  });

  onNavClick(item: NavItem): void {
    if (item.route) {
      this.router.navigate([item.route], { relativeTo: this.activatedRoute });
    }
  }

  // ── Display-currency picker (daf-radial-menu) ──────────────────────────────
  // Same pattern as finance's `fact-shell`: the FAB stands in for the current choice, the
  // menu only reports a click, `CurrencyService` stays the single writer since it's what
  // persists the pick and what every page's `money()`/conversion reads back.

  readonly currentCurrency = this.currencySvc.display;

  readonly currencyItems = computed<RadialMenuItem[]>(() => {
    this.translate.currentLang();
    return SUPPORTED_CURRENCIES.map(code => ({
      id: code,
      glyph: CURRENCY_GLYPHS[code],
      label: this.translate.instant(`PAYROLL.COMMON.CURRENCY.${code}`),
    }));
  });

  readonly currencyMenuConfig = computed<RadialMenuConfig>(() => {
    this.translate.currentLang();
    return {
      label: this.translate.instant('PAYROLL.COMMON.CURRENCY.TITLE'),
      maxVisible: SUPPORTED_CURRENCIES.length,
    };
  });

  onCurrencyPick(item: RadialMenuItem): void {
    this.currencySvc.setDisplay(item.id);
  }
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CardComponent, PageComponent, PageHeaderComponent } from '@khalilrebhiitec/daf360';
import type { CardOptions } from '@khalilrebhiitec/daf360';
import { UserStore } from '../../core/user.store';
import { PAYROLL_NAV_DEFS } from '../../core/payroll-nav';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';

/**
 * Guide de la page. `target` = un `data-guide` du gabarit (ou du shell : la bulle
 * d'assistant, « Aide & guides ») ; `selector` = un élément de la lib (la bulle des devises).
 */
const step = (key: string, icon: string, target?: string, selector?: string): GuideStep => ({
  icon, titleKey: `GUIDE.HOME.${key}_TITLE`, textKey: `GUIDE.HOME.${key}_TEXT`, target, selector,
});
const GUIDE_STEPS: GuideStep[] = [
  step('WELCOME',    'waving_hand'),
  step('MODULES',    'apps',      'home-modules'),
  step('SIMULATION', 'calculate', 'home-card-simulation-history'),
  step('RUN',        'payments',  'home-card-payslips'),
  step('SETTINGS',   'settings',  'home-card-admin'),
  step('CURRENCY',   'currency_exchange', 'currency-switch'),
  step('CHAT',       'chat',      'help-chat'),
  step('HELP',       'help',      'help-center'),
];

interface ModuleCard {
  id:      string;
  route:   string;
  options: CardOptions;
}

type Tone = 'primary' | 'secondary' | 'tertiary' | 'teal' | 'warning' | 'danger';

/** Tone → `daf-card` icon classes, same literal lib tokens as the finance home. */
const TONE_ICON: Record<Tone, { iconColor: string; iconBg: string }> = {
  primary:   { iconColor: 'text-primary',   iconBg: 'bg-primary/10'   },
  secondary: { iconColor: 'text-secondary', iconBg: 'bg-secondary/10' },
  tertiary:  { iconColor: 'text-tertiary',  iconBg: 'bg-tertiary/10'  },
  teal:      { iconColor: 'text-teal',      iconBg: 'bg-teal/10'      },
  warning:   { iconColor: 'text-warning',   iconBg: 'bg-warning/10'   },
  danger:    { iconColor: 'text-danger',    iconBg: 'bg-danger/10'    },
};

/** Card tone per nav id — an id missing here falls back to `primary`. */
const MODULE_TONE: Record<string, Tone> = {
  'simulation-history':   'primary',
  'simulator':            'primary',
  'payslips':             'teal',
  'salary-advances':      'secondary',
  'employee-config':      'secondary',
  'cohort':               'tertiary',
  'engine-results':       'teal',
  'remunerations':        'teal',
  'period-closure':       'teal',
  'candidate-simulation': 'tertiary',
  'calibration':          'secondary',
  'admin':                'danger',
  'budget':               'warning',
};

/**
 * Accueil paie — same shape as the finance home: daf-page + daf-page-header, then one card
 * per screen. Cards come from `PAYROLL_NAV_DEFS`, the same list as the sidebar, filtered on
 * the same permission codes, so the page never offers a card the route guard would bounce.
 * Groups ("Simulation", "Administration") are flattened: the home lists screens, not menu folders.
 * Only the entries the sidebar shows get a card (`hiddenInSidebar` ones are left out).
 */
@Component({
  selector: 'app-payroll-home',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, PageComponent, PageHeaderComponent, CardComponent, PageGuideComponent],
  templateUrl: './home.component.html',
})
export class HomeComponent {
  private readonly userStore      = inject(UserStore);
  private readonly router         = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly translate      = inject(TranslateService);

  readonly guideSteps = GUIDE_STEPS;

  readonly firstName = computed(() => (this.userStore.currentUser()?.fullName ?? '').split(' ')[0]);

  /** `currentLang()` is read so titles re-translate on a language switch — `daf-card`
   *  takes an options object, so the pipe can't do it. */
  readonly moduleCards = computed<ModuleCard[]>(() => {
    this.translate.currentLang();
    this.userStore.permissions();

    return PAYROLL_NAV_DEFS
      .flatMap(def => def.children ?? [def])
      // Mêmes entrées que la barre latérale (2026-12-30, à la demande de l'utilisateur) : les
      // écrans masqués du menu (simulateur, cohorte, offres) n'ont plus de carte, « Historique »
      // en a une à leur place.
      .filter(def => !!def.route && def.id !== 'accueil' && !def.hiddenInSidebar)
      .filter(def =>
        !def.permissions.length ||
        def.permissions.some(code => this.userStore.hasPermission(code)),
      )
      .map(def => ({
        id:    def.id,
        route: def.route!,
        options: {
          variant:     'glass',
          padding:     'md',
          radius:      'xl',
          hoverable:   true,
          clickable:   true,
          fullHeight:  true,
          icon:        def.icon,
          iconFilled:  true,
          ...TONE_ICON[MODULE_TONE[def.id] ?? 'primary'],
          // Hors du menu, le groupe n'est plus là pour compléter « Individuelle » → nom complet.
          title:       this.translate.instant(def.fullLabelKey ?? def.labelKey),
          description: this.translate.instant(`PAYROLL.HOME.DESC.${def.labelKey.split('.').pop()}`),
        } satisfies CardOptions,
      }));
  });

  navigateTo(route: string): void {
    this.router.navigate(['../', route], { relativeTo: this.activatedRoute });
  }
}

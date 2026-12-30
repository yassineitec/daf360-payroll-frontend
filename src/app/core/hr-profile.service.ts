import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import type { ConfigurableListValueDto } from './hr-ref-api.service';

export interface HrContractType {
  code: string;
  labelFr: string;
  labelEn: string;
}

export interface EmployeeListItem {
  userId: number;
  profileId: number | null;
  fullName: string;
  /** Matricule paie — employee_profiles.payroll_matricule, e.g. "01", "206".
   *  Le champ JSON garde le nom `employeeId` : seule sa source a changé côté rh-service
   *  (il venait de Users.employee_id, NULL pour tous les profils en prod). */
  employeeId: string | null;
  paysId: number | null;
  paysLabel: string | null;
  contractType: string | null;
  department: string | null;
  lifecycleStatus: string | null;
  /** Relatif (`/api/hr/profiles/{id}/photo`) — à passer par `HrProfileService.photoSrc()`. */
  photoUrl?: string | null;
}

/** `FilterOptionsDto` de daf360-rh-service. */
/** Department choices in the UI language (`lang` = `translate.currentLang()`); `value` unchanged. */
export function departmentFilterOptions(
  opts: EmployeeFilterOptions | null, lang: string | null | undefined,
): { value: string; label: string }[] {
  const isEn = (lang ?? '').startsWith('en');
  return (opts?.departments ?? []).map(d => ({ value: d.value, label: (isEn && d.labelEn) || d.label }));
}

/**
 * Contract-type code (employee_profiles.contract_type, a free varchar holding CDI/CDD/… and
 * PERMANENT/FIXED_TERM/…) → its label via PAYROLL.COMMON.CONTRACT_TYPE_CODE.*; an unknown
 * code shows as itself rather than as a raw translation key.
 */
export function contractTypeLabel(code: string, translate: { instant(key: string): string }): string {
  const key = 'PAYROLL.COMMON.CONTRACT_TYPE_CODE.' + code;
  const label = translate.instant(key);
  return label === key ? code : label;
}

export interface EmployeeFilterOptions {
  /** `label` = FR, `labelEn` = EN (admin RH) — `value` reste le libellé FR envoyé au filtre. */
  departments:   { value: string; label: string; labelEn?: string | null }[];
  grades:        { value: string; label: string }[];
  pays:          { value: string; label: string }[];
  contractTypes: string[];
}

/** Statuts de cycle de vie (`LifecycleStatus` du service RH), dans l'ordre du parcours. */
export const LIFECYCLE_STATUSES = [
  'PRE_ONBOARDING', 'ACTIVE', 'ON_LEAVE', 'ON_MISSION', 'OFFBOARDING', 'TERMINATED', 'ARCHIVED',
] as const;

export interface EmployeePage {
  content: EmployeeListItem[];
  totalElements: number;
  totalPages: number;
  last: boolean;
}

@Injectable({ providedIn: 'root' })
export class HrProfileService {
  private readonly base = environment.hrApiUrl;

  constructor(private http: HttpClient) {}

  searchEmployees(search: string = '', paysId?: number | null, size = 20): Observable<EmployeePage> {
    let params = new HttpParams().set('size', size).set('page', 0);
    if (search.trim()) params = params.set('search', search.trim());
    if (paysId != null) params = params.set('pays', paysId);
    return this.http.get<EmployeePage>(`${this.base}/api/hr/profiles/employees`, { params });
  }

  /** Paginated variant for the `/payroll/engine-results` directory — same endpoint, but
   *  the caller drives `page` (0-indexed) instead of always reading the first page. */
  listEmployees(opts: {
    /** Un pays, ou plusieurs (`179,53`, drapeaux de la barre) — envoyé en `pays`. */
    search?: string; paysId?: number | string | null;
    /** Un ou plusieurs (multi-sélection) — paramètres répétés `status=A&status=B`. */
    status?: string | string[] | null;
    department?: string | string[] | null; contract?: string | string[] | null; page: number; size: number;
    /** `colonne,asc|desc` — colonnes admises par le service RH (EmployeeProfileService.EMPLOYEE_SORT_COLUMNS). */
    sort?: string | null;
  }): Observable<EmployeePage> {
    let params = new HttpParams().set('size', opts.size).set('page', opts.page);
    if (opts.search?.trim()) params = params.set('search', opts.search.trim());
    if (opts.paysId != null && opts.paysId !== '') params = params.set('pays', String(opts.paysId));
    // Sans `status`, le service RH ne renvoie que les collaborateurs en poste
    // (ACTIVE / ON_LEAVE / ON_MISSION, ou sans fiche) ; avec, uniquement ces statuts.
    // `department` = libellé FR du département, `contract` = code brut de
    // employee_profiles.contract_type — les valeurs de `getFilterOptions()`.
    // Multi-sélection : un paramètre répété par valeur (jamais joint par virgule).
    const each = (v: string | string[] | null | undefined) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
    for (const s of each(opts.status))     params = params.append('status', s);
    for (const d of each(opts.department)) params = params.append('department', d);
    for (const c of each(opts.contract))   params = params.append('contract', c);
    if (opts.sort) params = params.set('sort', opts.sort);
    return this.http.get<EmployeePage>(`${this.base}/api/hr/profiles/employees`, { params });
  }

  /** Valeurs des listes déroulantes du filtre collaborateurs (`/api/hr/profiles/filter-options`).
   *  Listes vides si le service RH est indisponible — le filtre reste utilisable. */
  getFilterOptions(): Observable<EmployeeFilterOptions> {
    return this.http.get<EmployeeFilterOptions>(`${this.base}/api/hr/profiles/filter-options`)
      .pipe(catchError(() => of({ departments: [], grades: [], pays: [], contractTypes: [] })));
  }

  /** Types de contrat du pays (`GET /api/hr/lists/CONTRACT_TYPE?pays=`, admin RH › listes
   *  configurables › Type de contrat) : valeurs globales + celles du pays, actives seulement.
   *  L'ancien appel visait `/api/hr/ref/contract-types`, que le rh-service n'expose pas : le
   *  404 était avalé par le `catchError` et toutes les listes « Contrat » restaient vides.
   *  Codes rognés (l'admin en stocke avec des espaces) et dédoublonnés sans tenir compte de
   *  la casse : une valeur du pays et une valeur globale peuvent porter le même code. */
  getContractTypes(paysId?: number | null): Observable<HrContractType[]> {
    let params = new HttpParams();
    if (paysId != null) params = params.set('pays', paysId);
    return this.http.get<ConfigurableListValueDto[]>(`${this.base}/api/hr/lists/CONTRACT_TYPE`, { params })
      .pipe(
        map(values => {
          const seen = new Set<string>();
          const types: HrContractType[] = [];
          for (const v of values ?? []) {
            const code = v.valueCode?.trim();
            if (!code || v.isActive === false || seen.has(code.toUpperCase())) continue;
            seen.add(code.toUpperCase());
            types.push({ code, labelFr: v.labelFr, labelEn: v.labelEn ?? v.labelFr });
          }
          return types;
        }),
        catchError(() => of([])),
      );
  }

  /** Fiche complète (`GET /api/hr/profiles/{id}`, par `profileId`) — carte « Détails » de
   *  `/payroll/engine-results/:employeeId`. */
  getProfile(profileId: number): Observable<EmployeeProfileDetail> {
    return this.http.get<EmployeeProfileDetail>(`${this.base}/api/hr/profiles/${profileId}`);
  }

  /** `photoUrl` est stocké relatif (`/api/hr/profiles/{id}/photo`, servi sans jeton) —
   *  préfixé ici par l'URL du service RH ; `null` quand le profil n'a pas de photo. */
  photoSrc(photoUrl: string | null | undefined): string | null {
    const url = photoUrl?.trim();
    if (!url) return null;
    // Already absolute (SharePoint, CDN) or inline: used as is — prefixing would break it.
    if (/^(https?:|data:|blob:)/i.test(url)) return url;
    return `${this.base}${url.startsWith('/') ? '' : '/'}${url}`;
  }
}

/**
 * Sous-ensemble de `EmployeeProfileResponseDto` (daf360-rh-service) lu par la paie. Les champs
 * sensibles (banque, CIN, passeport, n° SS, matricule fiscal) sont masqués par le service RH
 * pour les appelants sans droit RH — ils ne sont volontairement pas déclarés ici.
 */
export interface EmployeeProfileDetail {
  id: number;
  userId: number;
  fullName: string | null;
  matricule: string | null;
  paysLabel: string | null;
  lifecycleStatus: string | null;
  photoUrl: string | null;
  // Contrat
  hireDate: string | null;          // ISO yyyy-MM-dd
  contractType: string | null;
  contractEndDate: string | null;
  probationEndDate: string | null;
  isOnProbation: boolean | null;
  regimeLabelFr: string | null;
  // Poste
  department: string | null;
  grade: string | null;
  discipline: string | null;
  nogLevel: string | null;
  // Paie
  maritalStatus: string | null;
  numberOfChildren: number | null;
  cnssNumber: string | null;
  cnssAffiliationDate: string | null;
}

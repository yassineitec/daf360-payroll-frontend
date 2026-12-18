import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { CurrencyService, currentMonthKey } from './currency.service';
import { environment } from '../../environments/environment';

/** Taux mensuels de la finance (`GET /ref/fx-rates?month=`), depuis le 2026-12-08. */
describe('CurrencyService', () => {
  let httpMock: HttpTestingController;
  const DISPLAY_KEY = 'payroll_display_currency';
  const URL = environment.payrollApiUrl + '/api/payroll/ref/fx-rates';
  const now = currentMonthKey();

  beforeEach(() => {
    localStorage.removeItem(DISPLAY_KEY);
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.removeItem(DISPLAY_KEY);
  });

  function flushMonth(month: string, rows: object[]): void {
    httpMock.expectOne(r => r.url === URL && r.params.get('month') === month).flush(rows);
  }

  it('loads the current month and never calls a public rate API', () => {
    const service = TestBed.inject(CurrencyService);
    flushMonth(now, [{ currencyCode: 'TND', rateToEur: 0.3 }]);
    httpMock.expectNone('https://open.exchangerate-api.com/v6/latest/EUR');
    expect(service.rates()['TND']).toBeCloseTo(1 / 0.3, 6);
  });

  it('convert() uses the rate of the requested month', () => {
    const service = TestBed.inject(CurrencyService);
    flushMonth(now, [{ currencyCode: 'TND', rateToEur: 0.3 }]);
    service.ensureMonth('2026-03');
    flushMonth('2026-03', [{ currencyCode: 'TND', rateToEur: 0.29 }]);

    expect(service.convert(100, 'TND', 'EUR')).toBeCloseTo(30, 6);
    expect(service.convert(100, 'TND', 'EUR', '2026-03')).toBeCloseTo(29, 6);
  });

  it('convert() leaves the amount unchanged when a rate is missing (never a guessed rate)', () => {
    const service = TestBed.inject(CurrencyService);
    flushMonth(now, [{ currencyCode: 'TND', rateToEur: 0.3 }]);
    expect(service.canConvert('GBP', 'EUR')).toBe(false);
    expect(service.convert(100, 'GBP', 'EUR')).toBe(100);
  });

  it('flags provisional rates as approximate', () => {
    const service = TestBed.inject(CurrencyService);
    flushMonth(now, [{ currencyCode: 'TND', rateToEur: 0.3, approximate: true }, { currencyCode: 'USD', rateToEur: 0.9 }]);
    expect(service.isApproximate('TND', 'EUR')).toBe(true);
    expect(service.isApproximate('USD', 'EUR')).toBe(false);
    expect(service.needsFallbackRate('TND')).toBe(true);
    expect(service.needsFallbackRate('USD')).toBe(false);
    expect(service.needsFallbackRate('GBP')).toBe(true);
  });

  it('remembers the display currency', () => {
    const service = TestBed.inject(CurrencyService);
    flushMonth(now, []);
    service.setDisplay('USD');
    expect(localStorage.getItem(DISPLAY_KEY)).toBe('USD');
    service.setDisplay(null);
    expect(localStorage.getItem(DISPLAY_KEY)).toBeNull();
  });
});

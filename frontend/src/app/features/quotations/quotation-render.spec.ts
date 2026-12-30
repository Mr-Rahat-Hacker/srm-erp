import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, expect, it } from 'vitest';
import { QuotationComparisonComponent } from './quotation-comparison.component';
import { SupplierQuotationsComponent } from './supplier-quotations.component';

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
});

it('renders buyer RFQ options after the request completes without another click', async () => {
  const fixture = TestBed.createComponent(QuotationComparisonComponent);
  await fixture.whenStable();
  TestBed.inject(HttpTestingController).expectOne('/api/v1/rfqs')
    .flush({ data: [{ rfqId: '1', title: 'Bearings' }] });
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('select').textContent).toContain('Bearings');
});

it('shows submitted quotations to the supplier without another click', async () => {
  const fixture = TestBed.createComponent(SupplierQuotationsComponent);
  await fixture.whenStable();
  TestBed.inject(HttpTestingController).expectOne('/api/v1/supplier/rfqs')
    .flush({ data: [{ rfqId: '1', title: 'Bearings', quotationStatus: 'SUBMITTED' }] });
  await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('SUBMITTED');
});

it('saves entered prices before submitting and refreshes the supplier list', async () => {
  const fixture = TestBed.createComponent(SupplierQuotationsComponent);
  const http = TestBed.inject(HttpTestingController);
  const url = '/api/v1/supplier/rfqs';
  const rfq = { rfqId: '1', title: 'Washers', currencyCode: 'INR',
    submissionDeadline: '2099-01-01T00:00:00Z', lines: [{ rfqLineId: 'L' }] };
  const find = (selector: string) => fixture.nativeElement.querySelector(selector);
  await fixture.whenStable();
  http.expectOne(url).flush({ data: [rfq] });
  await fixture.whenStable();
  find('button.text-button').click();
  http.expectOne(url + '/1').flush({ data: { ...rfq, quotationVersions: [] } });
  await fixture.whenStable();
  for (const [name, value] of [['validityDate', '2099-02-01'], ['leadTimeDays', '7'], ['basic-0', '12']]) {
    const input = name === 'basic-0' ? find('input[required]') : find('input[name="' + name + '"]');
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  await fixture.whenStable();
  expect(find('button.primary-button').disabled).toBe(true);
  find('button[type=submit]').click();
  const save = http.expectOne(url + '/1/quotation');
  expect(save.request.body.lines[0].basicUnitPrice).toBe(12);
  const draft = { ...save.request.body, versionStatus: 'DRAFT', versionNumber: 1 };
  save.flush({ data: { ...rfq, quotationVersions: [draft] } });
  await fixture.whenStable();
  expect(find('button.primary-button').disabled).toBe(false);
  find('button.primary-button').click();
  http.expectOne(url + '/1/quotation/submit').flush({
    data: { ...rfq, quotationVersions: [{ ...draft, versionStatus: 'SUBMITTED' }] }
  });
  await fixture.whenStable();
  expect(find('tbody').textContent).toContain('SUBMITTED');
  http.verify();
});

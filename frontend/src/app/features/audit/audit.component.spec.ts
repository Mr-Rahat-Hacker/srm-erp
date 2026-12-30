import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, expect, it } from 'vitest';
import { AuditComponent } from './audit.component';

describe('Audit pagination', () => {
  it('retains applied filters and cutoff until a fresh search', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const component = TestBed.createComponent(AuditComponent).componentInstance;
    const request = () => http.expectOne(req => req.url === '/api/v1/audit-events/page');
    const cutoff = '2026-11-22T10:00:00Z';
    const data = { items: [], totalElements: 30, totalPages: 2, cutoff };
    component.action = ' RFQ ';
    component.search();
    request().flush({ data });
    component.action = 'EDIT';
    component.changePage(-1);
    component.changePage(1);
    const next = request();
    expect(next.request.params.get('action')).toBe('RFQ');
    expect(next.request.params.get('to')).toBe(cutoff);
    expect(next.request.params.get('page')).toBe('1');
    next.flush({ data });
    component.changePage(1);
    component.changePage(-1);
    request().flush({ data });
    component.search();
    const fresh = request();
    expect(fresh.request.params.has('to')).toBe(false);
    expect(fresh.request.params.get('action')).toBe('EDIT');
    expect(fresh.request.params.get('page')).toBe('0');
    fresh.flush({ data });
    http.verify();
  });
});

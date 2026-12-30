import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuditEvent, AuditSearchFilters } from './audit.models';
import { AuditService } from './audit.service';

@Component({
  selector: 'app-audit',
  imports: [DatePipe, FormsModule],
  templateUrl: './audit.component.html',
  styleUrl: './audit.component.scss',
})
export class AuditComponent implements OnInit {
  private readonly audit = inject(AuditService);
  private readonly changes = inject(ChangeDetectorRef);
  private applied: AuditSearchFilters = {};
  events: AuditEvent[] = [];
  action = '';
  entityType = '';
  rfqId = '';
  actorUserId = '';
  from = '';
  to = '';
  page = 0;
  pageSize = 25;
  totalElements = 0;
  totalPages = 0;
  loading = false;
  error = '';

  ngOnInit(): void { this.search(); }

  search(): void {
    if (this.loading) return;
    this.loadPage(0, {
      action: this.action.trim() || undefined,
      entityType: this.entityType.trim() || undefined,
      rfqId: this.rfqId.trim() || undefined,
      actorUserId: this.actorUserId.trim() || undefined,
      from: this.from ? new Date(this.from).toISOString() : undefined,
      to: this.to ? new Date(this.to).toISOString() : undefined,
    });
  }

  changePage(delta: number): void {
    const next = this.page + delta;
    if (next < 0 || next >= this.totalPages || this.loading) return;
    this.loadPage(next, this.applied);
  }

  private loadPage(page: number, filters: AuditSearchFilters): void {
    this.loading = true;
    this.error = '';
    this.audit.search({ ...filters, page, size: this.pageSize }).subscribe({
      next: (response) => {
        this.applied = { ...filters, to: response.data.cutoff };
        this.page = page;
        this.events = response.data?.items ?? [];
        this.totalElements = response.data?.totalElements ?? 0;
        this.totalPages = response.data?.totalPages ?? 0;
        this.loading = false;
        this.changes.markForCheck();
      },
      error: (error: HttpErrorResponse) => {
        this.error = error.error?.message ?? 'Unable to retrieve audit events.';
        this.loading = false;
        this.changes.markForCheck();
      },
    });
  }
}

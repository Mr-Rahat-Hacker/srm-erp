# SRM Platform

Independent, cloud-based Supplier Relationship Management application.

## Product vision

Digitize supplier onboarding, qualification, RFQ, quotation/bidding, commercial evaluation, negotiation, approval, award and supplier communication workflows.

**The first release is SRM, not a full Procurement ERP.** The platform complements SAP in complex manufacturing environments; it does not replace SAP master-data ownership or procurement execution.

## First-release modules

1. Supplier self-registration and company profile
2. Supplier contacts and document upload (GST, PAN, certifications)
3. Internal supplier verification, qualification, correction request, approval and rejection
4. Mapping an existing SAP Vendor Code after the authorized SAP process creates the vendor
5. RFQ creation using SAP Material Code references (no Material Master creation in SRM)
6. RFQ invitation to multiple approved suppliers and supplier portal
7. Supplier quotation / bid submission
8. Quotation comparison and commercial evaluation
9. Negotiation rounds and version-controlled revised quotations
10. Supplier recommendation, justification and configurable approval
11. Award decision and selected / unsuccessful supplier notifications
12. Email notifications, audit trail, status tracking, dashboards and reports

## Explicitly excluded from initial SRM release

- Material Master creation or maintenance
- SAP Vendor Master / Business Partner creation
- Purchase Requisition creation
- Purchase Order creation or execution
- Goods Receipt / GRN
- Invoice verification
- MRP
- Schedule Agreement execution

SAP remains responsible for SAP master data and complex manufacturing procurement execution. SRM uses SAP Material Codes as RFQ references and maps an existing SAP Vendor Code.

## Final initial-SRM integration milestone

Controlled creation or update of SAP Purchase Info Records (PIR) and relevant purchasing rates/conditions, subject to authorized SAP APIs, validations, approvals and audit logging.

## Future direction

After the SRM release is proven, the product may expand into broader cloud procurement for organizations without a complete ERP procurement process. This is future scope, not a first-release commitment.

## Security and access control

The first release includes backend-enforced Role-Based Access Control (RBAC), supplier organization data isolation, approval-task assignment checks, segregation of duties, a read-only auditor role and a separately controlled Super Admin role for platform governance. An append-only audit trail records important security and business actions. See [RBAC role and permission matrix](docs/requirements/rbac-role-permission-matrix.md) and [Audit Log Specification](docs/requirements/audit-log-specification.md).

For production, set `SRM_JWT_SECRET` to a randomly generated value of at least 32 UTF-8 bytes and configure `DB_URL`, `DB_USERNAME`, and `DB_PASSWORD`. Activate the `prod` or `production` profile; the backend refuses to start without these values and disables the public API documentation endpoints in those profiles. Development uses a process-random JWT key when the variable is omitted, so tokens expire on restart.

## Technology

- Frontend: Angular
- Backend: Java + Spring Boot REST APIs
- Database: PostgreSQL
- Supplier and RFQ substring search uses the PostgreSQL `pg_trgm` extension; the migration principal must be permitted to install it.
- Security: Spring Security, JWT and role-based access control
- Notifications: SMTP / JavaMailSender with logs and retry handling
- Development: GitHub Codespaces

## Repository guide

- [Software Requirements Specification (SRS)](docs/requirements/software-requirements-specification.md)
- [Product scope](docs/requirements/mvp-scope.md)
- [SRM workflow](docs/requirements/srm-workflow.md)
- [Architecture](docs/architecture/overview.md)

## Current status

The repository now contains working supplier registration and qualification, RFQ/invitation, versioned quotations, evaluation, negotiation, approval and award workflows, notifications, audit search, reporting, and a controlled SAP PIR outbox/gateway adapter. Backend unit and PostgreSQL integration tests, Angular unit tests, and the Angular production build run in GitHub Actions.

Award approvals are routed by active administrator-configured currency and amount policies with ordered stages of up to 10 active approvers. Ranges use an inclusive minimum and exclusive maximum, cannot overlap within a currency, and every applied policy is audited; requests without a matching policy are blocked. Email delivery and SAP gateway calls require deployment-specific SMTP and authorized gateway configuration before live integration.

## Procurement API smoke test

After running `mvn verify` in `backend`, run `bash scripts/test-procurement.sh` from the repository root. Use Java 21, Python 3, curl and a local PostgreSQL 16 Docker container on port 5432. Set `PG_CONTAINER` to its name or ID (default `srm-db`). The development role `srm_user` must be able to create databases and install pgcrypto and pg_trgm. Use the same local DB_PASSWORD as the backend. Keep port 8091 free.

The script starts the packaged API against a temporary database, creates synthetic users, exercises supplier onboarding, RFQ publication, quotation, negotiation, evaluation and two-stage approval, then verifies the award and queued integrations. It disables outbound SAP and email delivery. The exit trap stops the test API and drops the temporary database. GitHub Actions runs this test in the backend job.

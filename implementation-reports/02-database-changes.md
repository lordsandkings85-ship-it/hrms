# 02 — Database Changes

## Additive Prisma Migration
- Migration file: `backend/prisma/migrations/20261214_oauth_email_integration/migration.sql`
- Existing tables (`AttendanceLog`, `DailyWorkReport`, `Employee`, `Company`, `Payslip`, `EmployeeMailConfig`) were **not modified or dropped**; all historical records remain intact.

## New Models Added
| Model | Purpose | Key Constraints / Indexes |
| --- | --- | --- |
| `EmployeeEmailConnection` | Explicit OAuth mailbox state machine & encrypted token storage | `@unique(employeeId)`, `@@index([companyId, status])`, `@@index([normalizedEmail])` |
| `EmployeeEmailOtp` | Hashed 6-digit Resend OTP challenges (5m expiry, 5 max attempts) | `@@index([employeeId, normalizedEmail, createdAt])` |
| `OAuthStateChallenge` | Single-use hashed OAuth state & encrypted PKCE verifier bound to `employeeId` + `verifiedEmail` | `@unique(stateHash)`, `@@index([employeeId, createdAt])` |
| `CompanyEmailIntegrationSettings` | Company policy toggles (`autoSendEnabled`, `employeeCanEditCc`, `gmailEnabled`, `microsoftEnabled`, `permittedCcDomains`, template header/footer, `testMode`) | `@unique(companyId)` |
| `EmployeeReportEmailSettings` | Per-employee toggle (`autoSendEnabled`, `useCompanyDefaults`) | `@unique(employeeId)`, `@@index([companyId])` |
| `ReportCcRecipient` | Normalized child table for `COMPANY_DEFAULT` and `EMPLOYEE` CC recipients | `@@unique([scope, companyId, employeeId, email])` |
| `DailyCheckoutReport` | Immutable post-checkout JSON snapshot preserving attendance date & HRMS/employee data | `@@unique([attendanceLogId, reportVersion])`, `@@index([employeeId, attendanceDate])` |
| `EmailDeliveryLog` | Durable outbox job + attempt counters, backoff timestamps, provider message ID & status | `@unique(idempotencyKey)`, `@@index([status, nextRetryAt])` |
| `EmailAuditLog` | Audited trail for OTP, OAuth connect/mismatch/disconnect, CC changes, test mail & admin retries | `@@index([companyId, createdAt])`, `@@index([employeeId, createdAt])` |

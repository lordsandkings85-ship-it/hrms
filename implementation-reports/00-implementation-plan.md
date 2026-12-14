# 00 — Implementation Plan: Personal Mailbox Daily Checkout Report System

## Objective
Extend Workora HRMS so every employee can verify a personal Gmail, Outlook, Hotmail, or Microsoft 365 mailbox via Resend OTP + OAuth 2.0 (`gmail.send` / Microsoft Graph `Mail.Send`) and have an immutable daily work report automatically queued and emailed at checkout—with zero impact on existing attendance, payroll, leave, shift, or authentication workflows.

## Delivery Phases Executed
1. **Phase 0 — Codebase Discovery**: Audited NestJS modules, Prisma MySQL schema, JWT/PermissionsGuard, `AttendanceService`, `ScheduleModule`, React Router + `Layout.tsx`, and Electron `desktop/electron/`.
2. **Phase 1 — Database & Encryption**: Added `EmployeeEmailConnection`, `EmployeeEmailOtp`, `OAuthStateChallenge`, `CompanyEmailIntegrationSettings`, `EmployeeReportEmailSettings`, `ReportCcRecipient`, `DailyCheckoutReport`, `EmailDeliveryLog`, and `EmailAuditLog` via [schema.prisma](file:///d:/work/HRMS/backend/prisma/schema.prisma) and [migration.sql](file:///d:/work/HRMS/backend/prisma/migrations/20261214_oauth_email_integration/migration.sql), plus versioned AES-256-GCM encryption in [token-crypto.service.ts](file:///d:/work/HRMS/backend/src/modules/email-integration/services/token-crypto.service.ts).
3. **Phase 2 — OTP & OAuth Providers**: Implemented `ResendOtpService`, `GmailProviderAdapter`, `MicrosoftGraphProviderAdapter` (`@azure/msal-node`), and `EmailProviderAdapter` abstraction.
4. **Phase 3 — Report Snapshots, Templates & Durable Queue**: Implemented `DailyReportSnapshotService`, HTML/text template (`daily-report-email.template.ts`), and `EmailDeliveryQueueService` (`@Cron` + idempotency keys + exponential backoff).
5. **Phase 4 — Checkout Hook & API Surface**: Integrated post-commit non-blocking enqueue into `AttendanceService.checkOut` / `checkOutNoWork` and exposed self-service, report, and Admin endpoints.
6. **Phase 5 — Frontend Employee & Admin UI**: Added **Employee → Settings → Email Integration** (`EmailIntegrationPage.tsx`), **Admin → Settings → Email Integration** (`AdminEmailIntegrationPage.tsx`), and checkout status integration in `MyAttendancePage.tsx`.
7. **Phase 6 & 7 — Verification & Documentation**: Ran Jest test suite, TypeScript builds (backend, frontend, desktop), and compiled `implementation-reports/00`–`10`.

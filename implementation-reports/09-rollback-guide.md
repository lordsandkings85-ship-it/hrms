# 09 — Rollback Guide

## Immediate Feature Disable (Zero Code / Zero DB Changes)
1. In **Admin → Settings → Email Integration** (`/admin/email-integration`), uncheck **Enable automatic checkout emails** (`autoSendEnabled = false`), OR set `DAILY_REPORT_EMAIL_ENABLED="false"` in backend env.
2. Attendance check-in, check-out, No-Work check-out, leave, and payroll continue running normally; checkout reports simply record `SKIPPED`.

## Application Rollback
1. Redeploy the previous backend/frontend release image or Git commit.
2. Because all new schema objects (`EmployeeEmailConnection`, `EmployeeEmailOtp`, `OAuthStateChallenge`, `CompanyEmailIntegrationSettings`, `EmployeeReportEmailSettings`, `ReportCcRecipient`, `DailyCheckoutReport`, `EmailDeliveryLog`, `EmailAuditLog`) were added purely via additive `CREATE TABLE` statements and `AttendanceLog` / `DailyWorkReport` / `Payroll` tables were not altered destructively, rolling back application code requires **no destructive SQL rollback**.
3. If an individual compromised mailbox must be invalidated without rolling back the app, Admin/HR can click **Disconnect** in **Admin → Settings → Email Integration** (`POST /api/v1/admin/email-integration/connections/:employeeId/disconnect`), which revokes and erases encrypted tokens with an audit log entry.

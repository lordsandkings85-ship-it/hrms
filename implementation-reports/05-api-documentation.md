# 05 — Backend API Documentation

All routes are prefixed with `/api/v1` and require a valid Bearer JWT unless explicitly noted as an OAuth provider browser callback.

## Employee Email Integration (`/email-integration`)
- `GET /email-integration/status` — Returns connection state machine (`NOT_CONNECTED` | `OTP_PENDING` | `OTP_VERIFIED` | `OAUTH_PENDING` | `CONNECTED` | `TOKEN_EXPIRED` | `REAUTH_REQUIRED` | `DISCONNECTED` | `ERROR`), verified email, fixed `To`, CC summary, policy flags, and latest delivery status. Never returns tokens.
- `POST /email-integration/otp/request` (`{ email, provider? }`) — Sends 6-digit OTP via Resend (`60s` cooldown, `429` rate limits).
- `POST /email-integration/otp/verify` (`{ email, otp }`) — Validates OTP hash, attempts, and expiry.
- `POST /email-integration/gmail/connect` — Generates single-use PKCE/state authorization URL (`gmail.send`, `openid`, `email`). Requires recent OTP verification or reconnect context.
- `GET /email-integration/gmail/callback` — Provider callback (no JWT header; authenticated via hashed single-use `OAuthStateChallenge`). Verifies normalized mailbox matches OTP email and stores AES-256-GCM encrypted tokens.
- `POST /email-integration/outlook/connect` & `GET /email-integration/outlook/callback` — Microsoft Entra / MSAL PKCE flow (`Mail.Send`, `openid`, `email`, `profile`, `offline_access`, `User.Read`).
- `POST /email-integration/reconnect` — Reauthorizes expired/revoked mailbox connection.
- `POST /email-integration/disconnect` — Revokes token best-effort, clears stored secrets, marks `DISCONNECTED`.
- `POST /email-integration/test` — Sends `[TEST]` report from connected mailbox to `hello@lordsandkingsagro.com`; logs `EmailDeliveryLog` (`isTest: true`) + `EmailAuditLog` without touching attendance.
- `GET /email-integration/cc` & `PUT /email-integration/cc` (`{ ccRecipients?, useCompanyDefaults? }`) — View/update personal CC list subject to company policy (`employeeCanEditCc`, `permittedCcDomains`, To exclusion).

## Employee Daily Reports (`/daily-reports`)
- `GET /daily-reports?page=1&pageSize=20` — Paginated daily checkout report snapshots & latest email delivery statuses for the authenticated employee only.
- `GET /daily-reports/:id` — Employee-owned snapshot + full delivery log history.
- `GET /daily-reports/:id/email-status` — Delivery logs for the report.
- `POST /daily-reports/:id/retry` — Manually retries failed/skipped report delivery when mailbox is `CONNECTED`.

## Admin & HR Settings (`/admin/email-integration`)
- Guarded by `JwtAuthGuard` + `PermissionsGuard` (`settings:view` / `settings:edit`, non-bypassable prefix).
- `GET /admin/email-integration/settings` & `PUT /admin/email-integration/settings`
- `GET /admin/email-integration/connections?status=&page=&pageSize=` — Never exposes OAuth tokens.
- `POST /admin/email-integration/connections/:employeeId/disconnect` (`{ reason? }`) — Audited disconnect.
- `GET /admin/email-integration/delivery-logs?status=&employeeId=&page=&pageSize=`
- `POST /admin/email-integration/delivery-logs/:id/retry`

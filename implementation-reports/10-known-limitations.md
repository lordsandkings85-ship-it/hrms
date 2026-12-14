# 10 — Known Limitations & External Prerequisites

1. **External Provider Credentials Required for Live Sending**:
   - `RESEND_API_KEY` + verified `RESEND_FROM_EMAIL`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, and `MICROSOFT_CLIENT_ID`/`MICROSOFT_CLIENT_SECRET` are intentionally omitted from the repository and must be set in backend `.env` / hosting secret store before live OTP or OAuth flows work outside mocked unit tests.
2. **Google `gmail.send` OAuth Production Verification**:
   - `https://www.googleapis.com/auth/gmail.send` is a Google sensitive/restricted scope. Until your Google Cloud OAuth consent screen completes Google's verification process, only accounts explicitly added as **Test users** (or internal Workspace domain users if set to Internal) can complete Gmail authorization.
3. **Microsoft 365 Tenant Consent Policies**:
   - Personal `@outlook.com` / `@hotmail.com` accounts work under `MICROSOFT_TENANT_ID=common`, while organizational Microsoft 365 accounts may require Microsoft Entra admin consent depending on tenant security policy.
4. **Delivery Confirmation Semantics**:
   - Microsoft Graph `/v1.0/me/sendMail` returns HTTP `202 Accepted` (`ACCEPTED_BY_PROVIDER`), which means Microsoft accepted the message for processing rather than guaranteeing final inbox delivery. Gmail returns `200 OK` with message ID (`SENT`). Neither provider exposes downstream SMTP bounce webhooks through delegated `gmail.send` / `Mail.Send` scopes.
5. **Queue Execution Architecture**:
   - No live Redis server is configured in `backend/src/app.module.ts`, so the durable delivery outbox runs on MySQL (`EmailDeliveryLog`) via `ScheduleModule` (`@Cron`) + immediate async wake-up (`setImmediate`). In a multi-instance cluster, `updateMany` atomic claiming prevents duplicate sends, and adding Redis/BullMQ later requires only swappable transport in `EmailDeliveryQueueService`.
6. **Electron Desktop OAuth Return**:
   - Electron opens OAuth URLs in the system browser (`shell.openExternal`). Employees complete consent in Chrome/Edge while `EmailIntegrationPage` polls `/email-integration/status` every 3s during `OAUTH_PENDING` so the desktop UI updates automatically without requiring custom OS deep-link protocol handlers.

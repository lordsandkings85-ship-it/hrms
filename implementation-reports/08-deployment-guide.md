# 08 — Deployment Guide

## 1. Environment Variables (Backend Only)
Set these on the backend host (never expose via `VITE_` variables):
- `DATABASE_URL`
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`
- `ENCRYPTION_KEY` (32+ bytes)
- `EMAIL_TOKEN_ENCRYPTION_KEY` (dedicated 32+ byte secret; optional `EMAIL_TOKEN_ENCRYPTION_PREVIOUS_KEY` during rotation)
- `EMAIL_OAUTH_STATE_SECRET` (32+ byte HMAC key)
- `FRONTEND_URL` (e.g. `https://workora-hrms.vercel.app`)
- `CORS_ORIGINS` (comma-separated frontend origins)
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL`
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID=common`, `MICROSOFT_REDIRECT_URI`
- `DAILY_REPORT_EMAIL_ENABLED="true"`
- `DAILY_REPORT_TO_EMAIL="hello@lordsandkingsagro.com"`
- `DAILY_REPORT_DEFAULT_CC="chidambaram.ms@gmail.com,mickyrocky@gmail.com"`

## 2. Database Migration
Review `backend/prisma/migrations/20261214_oauth_email_integration/migration.sql` against a staging backup before applying to production MySQL. All statements are strictly additive (`CREATE TABLE`).

## 3. Build & Deploy Sequence
1. Apply reviewed additive SQL migration to database and run `npx prisma generate`.
2. Deploy backend (`npm run build && npm run start:prod`).
3. Deploy frontend (`npm run build` on Vercel) and verify `/#/settings/email-integration` and `/#/admin/email-integration`.
4. Verify in staging:
   - Resend OTP delivery & 6-digit verification
   - Gmail OAuth authorization & test email from authenticated personal mailbox
   - Outlook / Microsoft 365 OAuth authorization & `202 Accepted` delivery stage
   - Checkout post-commit report snapshot & queue dispatch without blocking checkout API

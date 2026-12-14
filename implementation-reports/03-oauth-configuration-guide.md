# 03 — OAuth Provider Configuration Guide

## A. Google Cloud (Gmail OAuth 2.0 — `gmail.send`)
1. Open Google Cloud Console and select or create your production project.
2. Enable **Gmail API** under **APIs & Services → Library**.
3. Configure **OAuth consent screen** (External or Internal if Workspace-only):
   - Add scopes: `https://www.googleapis.com/auth/gmail.send`, `openid`, `email`.
   - Do **not** add `gmail.readonly` or full mailbox access scopes.
4. Create **OAuth 2.0 Client ID** (`Web application`):
   - **Authorized redirect URIs**:
     - `http://localhost:5000/api/v1/email-integration/gmail/callback`
     - `https://<your-backend-domain>/api/v1/email-integration/gmail/callback`
5. Set backend env vars: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`.
6. **Production Verification Note**: `https://www.googleapis.com/auth/gmail.send` is classified by Google as a **Restricted/Sensitive scope**. Until Google OAuth App Verification completes, only Google accounts listed under **Test users** (or internal Workspace org users) can authorize the app.

## B. Microsoft Entra ID (Outlook / Hotmail / Microsoft 365 — `Mail.Send`)
1. Open Microsoft Entra admin center → **App registrations → New registration**.
2. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts** (`MICROSOFT_TENANT_ID=common`).
3. Redirect URI (`Web`):
   - `http://localhost:5000/api/v1/email-integration/outlook/callback`
   - `https://<your-backend-domain>/api/v1/email-integration/outlook/callback`
4. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**:
   - Add `Mail.Send`, `User.Read`, `openid`, `email`, `profile`, `offline_access`.
   - Do **not** grant application-wide `Mail.Send` (send-as) permissions.
5. Create a Client Secret under **Certificates & secrets** and set `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID=common`, `MICROSOFT_REDIRECT_URI`.
6. Note: Microsoft 365 organizational accounts may require tenant admin consent if the user's Microsoft 365 tenant restricts user consent for delegated `Mail.Send`.

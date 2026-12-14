# 06 — Security Review

## Key Controls Verified
1. **Least-Privilege Provider Scopes**: Gmail requests only `gmail.send` + `openid` + `email`; Microsoft requests only delegated `Mail.Send` + `openid` + `email` + `profile` + `offline_access` + `User.Read`. No inbox reading/deletion scopes exist.
2. **Proof of Mailbox Ownership (Anti-Substitution)**: Employees must verify a 6-digit single-use OTP delivered to the exact target email before OAuth, and the OAuth callback rejects connections unless the provider's authoritative identity (`userinfo` / Graph `/me`) strictly equals the OTP-verified email.
3. **CSRF & Code Replay Protection**: Cryptographically random `state` is stored solely as an HMAC-SHA256 digest (`stateHash`) with 10-min expiry, bound to `employeeId` + `provider`, and atomically consumed (`updateMany` where `consumedAt IS NULL`) alongside PKCE `S256`.
4. **Encrypted Token Storage & Rotation**: Access and refresh tokens / MSAL cache blobs are encrypted via `TokenCryptoService` using AES-256-GCM (`k1:v2:<iv>:<tag>:<cipher>`) with `EMAIL_TOKEN_ENCRYPTION_KEY` + rotation support via `EMAIL_TOKEN_ENCRYPTION_PREVIOUS_KEY`. Tokens are never returned in any API response or written to logs.
5. **Policy & Tenant Isolation**: `hello@lordsandkingsagro.com` is fixed server-side; employees cannot spoof `From` addresses or access other employees'/companies' tokens, reports, or delivery logs; `/admin/email-integration` is enforced via `PermissionsGuard`.
6. **XSS / Injection Hygiene**: All user-entered remarks, names, and reasons in HTML email templates are escaped via `esc()`, and CC inputs are validated and deduplicated server-side.

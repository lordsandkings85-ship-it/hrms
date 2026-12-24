import { BadRequestException, Injectable } from '@nestjs/common';
import { GmailOAuthCredentials, normalizeEmail } from '../email-integration.config';
import {
  EmailProviderAdapter,
  EmailProviderError,
  ProviderAuthUrlParams,
  ProviderIdentity,
  ProviderSendRequest,
  ProviderSendResult,
  ProviderTokenBundle,
} from './email-provider.adapter';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

export const GMAIL_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'openid',
  'email',
];

function encodeHeaderUtf8(value: string): string {
  const clean = String(value || '').replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function buildMimeRawMessage(req: ProviderSendRequest): string {
  const boundary = `workora_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const fromHeader = req.fromDisplayName
    ? `${encodeHeaderUtf8(req.fromDisplayName)} <${req.authenticatedFrom}>`
    : `<${req.authenticatedFrom}>`;

  const headers = [
    `From: ${fromHeader}`,
    `To: ${req.to.join(', ')}`,
    ...(req.cc.length > 0 ? [`Cc: ${req.cc.join(', ')}`] : []),
    ...(req.replyTo ? [`Reply-To: ${req.replyTo.replace(/[\r\n]+/g, '').trim()}`] : []),
    `Subject: ${encodeHeaderUtf8(req.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];

  const body = [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(req.text || '', 'utf8').toString('base64'),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(req.html || '', 'utf8').toString('base64'),
    '',
    `--${boundary}--`,
  ].join('\r\n');

  return Buffer.from(body, 'utf8').toString('base64url');
}

@Injectable()
export class GmailProviderAdapter implements EmailProviderAdapter {
  readonly provider = 'GMAIL' as const;

  private getConfig(override?: Partial<GmailOAuthCredentials>) {
    const clientId = (override?.clientId ?? process.env.GOOGLE_CLIENT_ID)?.trim() || '';
    const clientSecret = (override?.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET)?.trim() || '';
    const redirectUri = (override?.redirectUri ?? process.env.GOOGLE_REDIRECT_URI)?.trim() || '';
    return { clientId, clientSecret, redirectUri };
  }

  isConfigured(override?: Partial<GmailOAuthCredentials>): boolean {
    const { clientId, clientSecret, redirectUri } = this.getConfig(override);
    return Boolean(clientId && clientSecret && redirectUri);
  }

  private assertConfigured(override?: Partial<GmailOAuthCredentials>) {
    const cfg = this.getConfig(override);
    if (!cfg.clientId || !cfg.clientSecret || !cfg.redirectUri) {
      throw new BadRequestException(
        'Gmail OAuth is not configured on the server (set Client ID / Client Secret in Admin -> Email Integration or backend env vars).',
      );
    }
    return cfg;
  }

  async getAuthorizationUrl(params: ProviderAuthUrlParams): Promise<string> {
    const { clientId, redirectUri } = this.assertConfigured(params.credentials as GmailOAuthCredentials | undefined);
    const qs = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GMAIL_OAUTH_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent select_account',
      include_granted_scopes: 'false',
      state: params.state,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
      ...(params.loginHint ? { login_hint: params.loginHint } : {}),
    });
    return `${GOOGLE_AUTH_URL}?${qs.toString()}`;
  }

  async exchangeAuthorizationCode(params: {
    code: string;
    codeVerifier: string;
    credentials?: GmailOAuthCredentials;
  }): Promise<ProviderTokenBundle> {
    const { clientId, clientSecret, redirectUri } = this.assertConfigured(params.credentials);
    const body = new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: params.codeVerifier,
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || !data.access_token) {
      const code = String(data.error || `HTTP_${res.status}`);
      const desc = String(data.error_description || 'Google OAuth code exchange failed');
      throw new EmailProviderError(
        desc,
        code,
        code === 'invalid_grant' ? 'REAUTH_REQUIRED' : 'PERMANENT',
        res.status,
      );
    }

    const expiresIn = Number(data.expires_in || 3600);
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      grantedScopes: String(data.scope || GMAIL_OAUTH_SCOPES.join(' ')),
    };
  }

  async getAuthenticatedMailbox(accessToken: string): Promise<ProviderIdentity> {
    const res = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || !data.email) {
      throw new EmailProviderError(
        'Could not verify authenticated Gmail address',
        `USERINFO_${res.status}`,
        res.status === 401 ? 'REAUTH_REQUIRED' : 'RETRYABLE',
        res.status,
      );
    }
    if (data.email_verified === false) {
      throw new EmailProviderError(
        'Google account email address is not verified',
        'EMAIL_NOT_VERIFIED',
        'PERMANENT',
        403,
      );
    }
    return {
      email: normalizeEmail(String(data.email)),
      subjectId: String(data.sub || data.email),
    };
  }

  async refreshAccessToken(params: {
    encryptedCacheOrRefreshToken: string;
    credentials?: GmailOAuthCredentials;
  }): Promise<ProviderTokenBundle> {
    const cfg = this.getConfig(params.credentials);
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new BadRequestException(
        'Gmail OAuth client credentials are not configured on the server.',
      );
    }
    const body = new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: params.encryptedCacheOrRefreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || !data.access_token) {
      const errCode = String(data.error || `HTTP_${res.status}`);
      const isRevoked =
        errCode === 'invalid_grant' ||
        errCode === 'unauthorized_client' ||
        res.status === 400 ||
        res.status === 401;
      throw new EmailProviderError(
        String(data.error_description || 'Google refresh token rejected; reauthorization required'),
        errCode,
        isRevoked ? 'REAUTH_REQUIRED' : 'RETRYABLE',
        res.status,
      );
    }

    const expiresIn = Number(data.expires_in || 3600);
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || params.encryptedCacheOrRefreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      grantedScopes: String(data.scope || GMAIL_OAUTH_SCOPES.join(' ')),
    };
  }

  async sendMessage(req: ProviderSendRequest): Promise<ProviderSendResult> {
    const raw = buildMimeRawMessage(req);
    const res = await fetch(GMAIL_SEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${req.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;

    if (!res.ok) {
      const apiErr = data.error || {};
      const message = String(apiErr.message || `Gmail API error ${res.status}`);
      const status = res.status;
      if (status === 401 || status === 403) {
        const isInsufficientPerm = /insufficient|scope|revoked|invalid/i.test(message);
        throw new EmailProviderError(
          message,
          `GMAIL_${status}`,
          status === 401 || isInsufficientPerm ? 'REAUTH_REQUIRED' : 'PERMANENT',
          status,
        );
      }
      if (status === 429) {
        throw new EmailProviderError(message, 'GMAIL_RATE_LIMIT', 'RATE_LIMITED', status);
      }
      if (status >= 500) {
        throw new EmailProviderError(message, `GMAIL_${status}`, 'RETRYABLE', status);
      }
      throw new EmailProviderError(message, `GMAIL_${status}`, 'PERMANENT', status);
    }

    return {
      providerMessageId: data.id ? String(data.id) : null,
      deliveryStage: 'SENT',
    };
  }

  async revokeAuthorization(tokenOrRefreshToken?: string | null): Promise<void> {
    if (!tokenOrRefreshToken) return;
    try {
      await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenOrRefreshToken)}`, {
        method: 'POST',
      });
    } catch {
      // Best-effort remote revocation; local connection is always invalidated.
    }
  }

  async validateConnection(accessToken: string): Promise<boolean> {
    try {
      await this.getAuthenticatedMailbox(accessToken);
      return true;
    } catch {
      return false;
    }
  }
}

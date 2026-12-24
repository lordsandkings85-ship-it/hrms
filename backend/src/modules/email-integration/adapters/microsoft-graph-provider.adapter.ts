import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfidentialClientApplication, ICachePlugin, TokenCacheContext } from '@azure/msal-node';
import { MicrosoftOAuthCredentials, normalizeEmail } from '../email-integration.config';
import {
  EmailProviderAdapter,
  EmailProviderError,
  ProviderAuthUrlParams,
  ProviderIdentity,
  ProviderSendRequest,
  ProviderSendResult,
  ProviderTokenBundle,
} from './email-provider.adapter';

const GRAPH_ME_URL = 'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName,displayName';
const GRAPH_SEND_MAIL_URL = 'https://graph.microsoft.com/v1.0/me/sendMail';

export const MICROSOFT_OAUTH_SCOPES = [
  'Mail.Send',
  'openid',
  'email',
  'profile',
  'offline_access',
  'User.Read',
];

function createInMemoryCachePlugin(initialSerialized?: string | null): {
  plugin: ICachePlugin;
  exportCache: () => string;
} {
  let snapshot = initialSerialized || '';
  return {
    plugin: {
      beforeCacheAccess: async (cacheContext: TokenCacheContext) => {
        if (snapshot) cacheContext.tokenCache.deserialize(snapshot);
      },
      afterCacheAccess: async (cacheContext: TokenCacheContext) => {
        if (cacheContext.cacheHasChanged) {
          snapshot = cacheContext.tokenCache.serialize();
        }
      },
    },
    exportCache: () => snapshot,
  };
}

function classifyMsalError(err: any): EmailProviderError {
  const code = String(err?.errorCode || err?.code || 'MSAL_ERROR');
  const message = String(err?.errorMessage || err?.message || 'Microsoft authentication failed');
  const reauthPatterns =
    /invalid_grant|interaction_required|consent_required|login_required|AADSTS53003|AADSTS50057|AADSTS70008|revoked|expired/i;
  const kind = reauthPatterns.test(`${code} ${message}`)
    ? 'REAUTH_REQUIRED'
    : /network|timeout|ENOTFOUND|ECONNRESET|429/i.test(`${code} ${message}`)
      ? 'RETRYABLE'
      : 'REAUTH_REQUIRED';
  return new EmailProviderError(message, code, kind, err?.statusCode);
}

@Injectable()
export class MicrosoftGraphProviderAdapter implements EmailProviderAdapter {
  readonly provider = 'MICROSOFT' as const;

  private getConfig(override?: Partial<MicrosoftOAuthCredentials>) {
    const clientId = (override?.clientId ?? process.env.MICROSOFT_CLIENT_ID)?.trim() || '';
    const clientSecret = (override?.clientSecret ?? process.env.MICROSOFT_CLIENT_SECRET)?.trim() || '';
    const tenantId = (override?.tenantId ?? process.env.MICROSOFT_TENANT_ID)?.trim() || 'common';
    const redirectUri = (override?.redirectUri ?? process.env.MICROSOFT_REDIRECT_URI)?.trim() || '';
    return {
      clientId,
      clientSecret,
      tenantId,
      redirectUri,
      authority: `https://login.microsoftonline.com/${tenantId}`,
    };
  }

  isConfigured(override?: Partial<MicrosoftOAuthCredentials>): boolean {
    const { clientId, clientSecret, redirectUri } = this.getConfig(override);
    return Boolean(clientId && clientSecret && redirectUri);
  }

  private assertConfigured(override?: Partial<MicrosoftOAuthCredentials>) {
    const cfg = this.getConfig(override);
    if (!cfg.clientId || !cfg.clientSecret || !cfg.redirectUri) {
      throw new BadRequestException(
        'Microsoft Outlook OAuth is not configured on the server (set Client ID / Client Secret in Admin -> Email Integration or backend env vars).',
      );
    }
    return cfg;
  }

  private buildMsalApp(
    cacheSerialized?: string | null,
    override?: Partial<MicrosoftOAuthCredentials>,
  ) {
    const cfg = this.assertConfigured(override);
    const cache = createInMemoryCachePlugin(cacheSerialized);
    const app = new ConfidentialClientApplication({
      auth: {
        clientId: cfg.clientId,
        authority: cfg.authority,
        clientSecret: cfg.clientSecret,
      },
      cache: {
        cachePlugin: cache.plugin,
      },
    });
    return { app, cfg, exportCache: cache.exportCache };
  }

  async getAuthorizationUrl(params: ProviderAuthUrlParams): Promise<string> {
    const { app, cfg } = this.buildMsalApp(undefined, params.credentials as MicrosoftOAuthCredentials | undefined);
    return app.getAuthCodeUrl({
      scopes: MICROSOFT_OAUTH_SCOPES,
      redirectUri: cfg.redirectUri,
      state: params.state,
      codeChallenge: params.codeChallenge,
      codeChallengeMethod: 'S256',
      prompt: 'select_account',
      ...(params.loginHint ? { loginHint: params.loginHint } : {}),
    });
  }

  async exchangeAuthorizationCode(params: {
    code: string;
    codeVerifier: string;
    credentials?: MicrosoftOAuthCredentials;
  }): Promise<ProviderTokenBundle> {
    const { app, cfg, exportCache } = this.buildMsalApp(undefined, params.credentials);
    try {
      const result = await app.acquireTokenByCode({
        code: params.code,
        scopes: MICROSOFT_OAUTH_SCOPES,
        redirectUri: cfg.redirectUri,
        codeVerifier: params.codeVerifier,
      });
      if (!result?.accessToken) {
        throw new EmailProviderError('Microsoft token exchange returned no access token', 'NO_TOKEN', 'PERMANENT');
      }
      const serializedCache = exportCache() || app.getTokenCache().serialize();
      return {
        accessToken: result.accessToken,
        refreshToken: serializedCache,
        expiresAt: result.expiresOn || new Date(Date.now() + 3600 * 1000),
        grantedScopes: (result.scopes || MICROSOFT_OAUTH_SCOPES).join(' '),
        rawCacheJson: serializedCache,
      };
    } catch (err: any) {
      if (err instanceof EmailProviderError) throw err;
      throw classifyMsalError(err);
    }
  }

  async getAuthenticatedMailbox(accessToken: string): Promise<ProviderIdentity> {
    const res = await fetch(GRAPH_ME_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    const mail = normalizeEmail(data.mail || data.userPrincipalName);
    if (!res.ok || !mail) {
      throw new EmailProviderError(
        String(data.error?.message || 'Could not resolve authenticated Microsoft mailbox'),
        `GRAPH_ME_${res.status}`,
        res.status === 401 ? 'REAUTH_REQUIRED' : 'RETRYABLE',
        res.status,
      );
    }
    return {
      email: mail,
      subjectId: String(data.id || mail),
    };
  }

  async refreshAccessToken(params: {
    encryptedCacheOrRefreshToken: string;
    credentials?: MicrosoftOAuthCredentials;
  }): Promise<ProviderTokenBundle> {
    const cfg = this.getConfig(params.credentials);
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new BadRequestException('Microsoft Outlook OAuth credentials are not configured on the server.');
    }
    const { app, exportCache } = this.buildMsalApp(params.encryptedCacheOrRefreshToken, {
      ...cfg,
      redirectUri: cfg.redirectUri || 'http://localhost',
    });
    try {
      const accounts = await app.getTokenCache().getAllAccounts();
      if (!accounts || accounts.length === 0) {
        throw new EmailProviderError(
          'No Microsoft account in cached token state; please reconnect Outlook.',
          'MSAL_NO_ACCOUNT',
          'REAUTH_REQUIRED',
        );
      }
      const result = await app.acquireTokenSilent({
        account: accounts[0],
        scopes: MICROSOFT_OAUTH_SCOPES,
        forceRefresh: true,
      });
      if (!result?.accessToken) {
        throw new EmailProviderError('Microsoft silent refresh failed', 'MSAL_REFRESH_FAILED', 'REAUTH_REQUIRED');
      }
      const serializedCache = exportCache() || app.getTokenCache().serialize();
      return {
        accessToken: result.accessToken,
        refreshToken: serializedCache,
        expiresAt: result.expiresOn || new Date(Date.now() + 3600 * 1000),
        grantedScopes: (result.scopes || MICROSOFT_OAUTH_SCOPES).join(' '),
        rawCacheJson: serializedCache,
      };
    } catch (err: any) {
      if (err instanceof EmailProviderError) throw err;
      throw classifyMsalError(err);
    }
  }

  async sendMessage(req: ProviderSendRequest): Promise<ProviderSendResult> {
    const replyTo = req.replyTo?.replace(/[\r\n]+/g, '').trim();
    const payload = {
      message: {
        subject: req.subject,
        body: {
          contentType: 'HTML',
          content: req.html,
        },
        toRecipients: req.to.map((address) => ({ emailAddress: { address } })),
        ...(req.cc.length > 0
          ? { ccRecipients: req.cc.map((address) => ({ emailAddress: { address } })) }
          : {}),
        ...(replyTo ? { replyTo: [{ emailAddress: { address: replyTo } }] } : {}),
      },
      saveToSentItems: true,
    };

    const res = await fetch(GRAPH_SEND_MAIL_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${req.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (res.status === 202 || res.ok) {
      const requestId = res.headers.get('request-id') || res.headers.get('x-ms-request-id') || null;
      return {
        providerMessageId: requestId,
        deliveryStage: 'ACCEPTED_BY_PROVIDER',
      };
    }

    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    const errCode = String(data.error?.code || `GRAPH_${res.status}`);
    const message = String(data.error?.message || `Microsoft Graph error ${res.status}`);

    if (res.status === 401 || res.status === 403 || /ErrorAccessDenied|InvalidAuthenticationToken/i.test(errCode)) {
      throw new EmailProviderError(message, errCode, 'REAUTH_REQUIRED', res.status);
    }
    if (res.status === 429) {
      throw new EmailProviderError(message, errCode, 'RATE_LIMITED', res.status);
    }
    if (res.status >= 500) {
      throw new EmailProviderError(message, errCode, 'RETRYABLE', res.status);
    }
    throw new EmailProviderError(message, errCode, 'PERMANENT', res.status);
  }

  async revokeAuthorization(): Promise<void> {
    // Microsoft Graph tokens are cleared locally by invalidating encrypted MSAL cache.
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

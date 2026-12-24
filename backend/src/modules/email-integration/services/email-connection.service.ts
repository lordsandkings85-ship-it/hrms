import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  DEFAULT_CC_RECIPIENTS,
  deriveBackendCallbackUri,
  FIXED_PRIMARY_TO_EMAIL,
  getFrontendRedirectBase,
  GmailOAuthCredentials,
  inspectEmailIntegrationEnv,
  MailboxProvider,
  MicrosoftOAuthCredentials,
  normalizeAndValidateCcList,
  normalizeEmail,
} from '../email-integration.config';
import { EmailProviderAdapter, EmailProviderError, ProviderOAuthCredentials } from '../adapters/email-provider.adapter';
import { GmailProviderAdapter } from '../adapters/gmail-provider.adapter';
import { MicrosoftGraphProviderAdapter } from '../adapters/microsoft-graph-provider.adapter';
import { isGroupWideUser } from '../../../utils/group-access.util';
import { TokenCryptoService } from './token-crypto.service';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OTP_VERIFICATION_VALIDITY_MS = 30 * 60 * 1000;
export const OAUTH_APP_GOOGLE_PROVIDER = 'email_oauth_google';
export const OAUTH_APP_MICROSOFT_PROVIDER = 'email_oauth_microsoft';

@Injectable()
export class EmailConnectionService {
  private readonly logger = new Logger(EmailConnectionService.name);

  constructor(
    private prisma: PrismaService,
    private cryptoSvc: TokenCryptoService,
    private gmail: GmailProviderAdapter,
    private microsoft: MicrosoftGraphProviderAdapter,
  ) {}

  getAdapter(provider: MailboxProvider): EmailProviderAdapter {
    return provider === 'MICROSOFT' ? this.microsoft : this.gmail;
  }

  async resolveEmployeeContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        companyId: true,
        employeeId: true,
        employee: {
          select: {
            id: true,
            companyId: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
            company: { select: { id: true, name: true, displayName: true, timezone: true } },
          },
        },
      },
    });
    if (!user?.employee) {
      throw new NotFoundException('Employee profile is not linked to the signed-in account');
    }
    return {
      userId: user.id,
      companyId: user.employee.companyId || user.companyId,
      employee: user.employee,
    };
  }

  async ensureCompanySettings(companyId: string) {
    let settings = await this.prisma.companyEmailIntegrationSettings.findUnique({
      where: { companyId },
    });
    if (!settings) {
      settings = await this.prisma.companyEmailIntegrationSettings.create({
        data: { companyId },
      });
    }
    const ccRows = await this.prisma.reportCcRecipient.findMany({
      where: { companyId, scope: 'COMPANY_DEFAULT' },
      orderBy: { createdAt: 'asc' },
    });
    if (ccRows.length === 0) {
      for (const email of DEFAULT_CC_RECIPIENTS) {
        if (email !== FIXED_PRIMARY_TO_EMAIL) {
          await this.prisma.reportCcRecipient.create({
            data: { scope: 'COMPANY_DEFAULT', companyId, employeeId: null, email },
          }).catch(() => undefined);
        }
      }
    }
    const defaultCc = await this.prisma.reportCcRecipient.findMany({
      where: { companyId, scope: 'COMPANY_DEFAULT' },
      orderBy: { createdAt: 'asc' },
    });
    return { settings, defaultCc: defaultCc.map((r) => r.email) };
  }

  private async readStoredOAuthAppConfig(companyId: string, provider: MailboxProvider): Promise<Record<string, any> | null> {
    if (!this.prisma.integration?.findUnique) return null;
    const key = provider === 'GMAIL' ? OAUTH_APP_GOOGLE_PROVIDER : OAUTH_APP_MICROSOFT_PROVIDER;
    const row = await this.prisma.integration
      .findUnique({
        where: { companyId_provider: { companyId, provider: key } },
      })
      .catch(() => null);
    if (!row || !row.config || typeof row.config !== 'object') return null;
    return row.config as Record<string, any>;
  }

  async resolveEffectiveOAuthCredentials(
    companyId: string,
    provider: MailboxProvider,
    fallbackRedirectUri?: string,
  ): Promise<{ credentials: ProviderOAuthCredentials; source: 'ENV' | 'COMPANY_ADMIN' } | null> {
    const stored = await this.readStoredOAuthAppConfig(companyId, provider);
    if (provider === 'GMAIL') {
      const envId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
      const envSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
      const envRedirect = process.env.GOOGLE_REDIRECT_URI?.trim() || '';
      const storedRedirect = typeof stored?.redirectUri === 'string' ? stored.redirectUri.trim() : '';
      const redirectUri = envRedirect || storedRedirect || fallbackRedirectUri || deriveBackendCallbackUri('GMAIL');
      if (envId && envSecret) {
        return {
          source: 'ENV',
          credentials: { clientId: envId, clientSecret: envSecret, redirectUri } satisfies GmailOAuthCredentials,
        };
      }
      const dbId = typeof stored?.clientId === 'string' ? stored.clientId.trim() : '';
      const encSecret = typeof stored?.encryptedClientSecret === 'string' ? stored.encryptedClientSecret.trim() : '';
      if (dbId && encSecret) {
        try {
          const clientSecret = this.cryptoSvc.decrypt(encSecret);
          if (clientSecret) {
            return {
              source: 'COMPANY_ADMIN',
              credentials: { clientId: dbId, clientSecret, redirectUri } satisfies GmailOAuthCredentials,
            };
          }
        } catch (err: any) {
          this.logger.warn(`Failed to decrypt company Google OAuth secret for ${companyId}: ${err?.message || err}`);
        }
      }
      return null;
    }

    const envId = process.env.MICROSOFT_CLIENT_ID?.trim() || '';
    const envSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim() || '';
    const envTenant = process.env.MICROSOFT_TENANT_ID?.trim() || 'common';
    const envRedirect = process.env.MICROSOFT_REDIRECT_URI?.trim() || '';
    const storedRedirect = typeof stored?.redirectUri === 'string' ? stored.redirectUri.trim() : '';
    const redirectUri = envRedirect || storedRedirect || fallbackRedirectUri || deriveBackendCallbackUri('MICROSOFT');
    if (envId && envSecret) {
      return {
        source: 'ENV',
        credentials: {
          clientId: envId,
          clientSecret: envSecret,
          tenantId: envTenant,
          redirectUri,
        } satisfies MicrosoftOAuthCredentials,
      };
    }
    const dbId = typeof stored?.clientId === 'string' ? stored.clientId.trim() : '';
    const encSecret = typeof stored?.encryptedClientSecret === 'string' ? stored.encryptedClientSecret.trim() : '';
    const dbTenant = (typeof stored?.tenantId === 'string' ? stored.tenantId.trim() : '') || 'common';
    if (dbId && encSecret) {
      try {
        const clientSecret = this.cryptoSvc.decrypt(encSecret);
        if (clientSecret) {
          return {
            source: 'COMPANY_ADMIN',
            credentials: {
              clientId: dbId,
              clientSecret,
              tenantId: dbTenant,
              redirectUri,
            } satisfies MicrosoftOAuthCredentials,
          };
        }
      } catch (err: any) {
        this.logger.warn(`Failed to decrypt company Microsoft OAuth secret for ${companyId}: ${err?.message || err}`);
      }
    }
    return null;
  }

  async getMaskedCompanyOAuthApps(companyId: string, fallbackGoogleRedirect?: string, fallbackMsRedirect?: string) {
    const [googleStored, msStored, googleEffective, msEffective] = await Promise.all([
      this.readStoredOAuthAppConfig(companyId, 'GMAIL'),
      this.readStoredOAuthAppConfig(companyId, 'MICROSOFT'),
      this.resolveEffectiveOAuthCredentials(companyId, 'GMAIL', fallbackGoogleRedirect),
      this.resolveEffectiveOAuthCredentials(companyId, 'MICROSOFT', fallbackMsRedirect),
    ]);
    return {
      google: {
        configured: Boolean(googleEffective),
        source: googleEffective?.source || 'NONE',
        clientId:
          process.env.GOOGLE_CLIENT_ID?.trim() ||
          (typeof googleStored?.clientId === 'string' ? googleStored.clientId.trim() : '') ||
          '',
        redirectUri:
          process.env.GOOGLE_REDIRECT_URI?.trim() ||
          (typeof googleStored?.redirectUri === 'string' ? googleStored.redirectUri.trim() : '') ||
          fallbackGoogleRedirect ||
          deriveBackendCallbackUri('GMAIL'),
        hasClientSecret: Boolean(
          process.env.GOOGLE_CLIENT_SECRET?.trim() || googleStored?.encryptedClientSecret,
        ),
      },
      microsoft: {
        configured: Boolean(msEffective),
        source: msEffective?.source || 'NONE',
        clientId:
          process.env.MICROSOFT_CLIENT_ID?.trim() ||
          (typeof msStored?.clientId === 'string' ? msStored.clientId.trim() : '') ||
          '',
        tenantId:
          process.env.MICROSOFT_TENANT_ID?.trim() ||
          (typeof msStored?.tenantId === 'string' ? msStored.tenantId.trim() : '') ||
          'common',
        redirectUri:
          process.env.MICROSOFT_REDIRECT_URI?.trim() ||
          (typeof msStored?.redirectUri === 'string' ? msStored.redirectUri.trim() : '') ||
          fallbackMsRedirect ||
          deriveBackendCallbackUri('MICROSOFT'),
        hasClientSecret: Boolean(
          process.env.MICROSOFT_CLIENT_SECRET?.trim() || msStored?.encryptedClientSecret,
        ),
      },
    };
  }

  async saveCompanyOAuthApps(
    companyId: string,
    actorId: string,
    dto: {
      googleClientId?: string;
      googleClientSecret?: string;
      googleRedirectUri?: string;
      clearGoogle?: boolean;
      microsoftClientId?: string;
      microsoftClientSecret?: string;
      microsoftTenantId?: string;
      microsoftRedirectUri?: string;
      clearMicrosoft?: boolean;
      applyToAllCompanies?: boolean;
    },
    isSuperAdmin = false,
  ) {
    if (!this.prisma.integration) {
      throw new BadRequestException('Integration storage is unavailable');
    }

    let targetCompanyIds = [companyId];
    if (isSuperAdmin && dto.applyToAllCompanies !== false && this.prisma.company?.findMany) {
      const allCompanies = await this.prisma.company.findMany({ select: { id: true } }).catch(() => []);
      if (allCompanies.length > 0) {
        targetCompanyIds = Array.from(new Set([companyId, ...allCompanies.map((c) => c.id)]));
      }
    }

    const updatedProviders: string[] = [];

    if (dto.clearGoogle) {
      await this.prisma.integration.deleteMany({
        where: { companyId: { in: targetCompanyIds }, provider: OAUTH_APP_GOOGLE_PROVIDER },
      });
      updatedProviders.push('GMAIL_CLEARED');
    } else if (
      dto.googleClientId !== undefined ||
      dto.googleClientSecret !== undefined ||
      dto.googleRedirectUri !== undefined
    ) {
      const prev = (await this.readStoredOAuthAppConfig(companyId, 'GMAIL')) || {};
      const clientId = (dto.googleClientId !== undefined ? dto.googleClientId : prev.clientId || '').trim();
      const redirectUri = (dto.googleRedirectUri !== undefined ? dto.googleRedirectUri : prev.redirectUri || '').trim();
      if (redirectUri && !/^https?:\/\/[^\s]+$/i.test(redirectUri)) {
        throw new BadRequestException('Google Redirect URI must be a valid http(s) URL');
      }
      const nextSecret = dto.googleClientSecret?.trim()
        ? this.cryptoSvc.encrypt(dto.googleClientSecret.trim())
        : prev.encryptedClientSecret || null;
      if (!clientId) {
        throw new BadRequestException('Google Client ID is required');
      }
      if (!nextSecret) {
        throw new BadRequestException('Google Client Secret is required when configuring Gmail OAuth for the first time');
      }
      for (const cid of targetCompanyIds) {
        await this.prisma.integration.upsert({
          where: { companyId_provider: { companyId: cid, provider: OAUTH_APP_GOOGLE_PROVIDER } },
          create: {
            companyId: cid,
            provider: OAUTH_APP_GOOGLE_PROVIDER,
            status: 'connected',
            config: { clientId, encryptedClientSecret: nextSecret, redirectUri },
          },
          update: {
            status: 'connected',
            config: { clientId, encryptedClientSecret: nextSecret, redirectUri },
          },
        });
      }
      updatedProviders.push('GMAIL_SAVED');
    }

    if (dto.clearMicrosoft) {
      await this.prisma.integration.deleteMany({
        where: { companyId: { in: targetCompanyIds }, provider: OAUTH_APP_MICROSOFT_PROVIDER },
      });
      updatedProviders.push('MICROSOFT_CLEARED');
    } else if (
      dto.microsoftClientId !== undefined ||
      dto.microsoftClientSecret !== undefined ||
      dto.microsoftTenantId !== undefined ||
      dto.microsoftRedirectUri !== undefined
    ) {
      const prev = (await this.readStoredOAuthAppConfig(companyId, 'MICROSOFT')) || {};
      const clientId = (dto.microsoftClientId !== undefined ? dto.microsoftClientId : prev.clientId || '').trim();
      const tenantId = (dto.microsoftTenantId !== undefined ? dto.microsoftTenantId : prev.tenantId || 'common').trim() || 'common';
      const redirectUri = (dto.microsoftRedirectUri !== undefined ? dto.microsoftRedirectUri : prev.redirectUri || '').trim();
      if (redirectUri && !/^https?:\/\/[^\s]+$/i.test(redirectUri)) {
        throw new BadRequestException('Microsoft Redirect URI must be a valid http(s) URL');
      }
      const nextSecret = dto.microsoftClientSecret?.trim()
        ? this.cryptoSvc.encrypt(dto.microsoftClientSecret.trim())
        : prev.encryptedClientSecret || null;
      if (!clientId) {
        throw new BadRequestException('Microsoft Client ID is required');
      }
      if (!nextSecret) {
        throw new BadRequestException('Microsoft Client Secret is required when configuring Outlook OAuth for the first time');
      }
      for (const cid of targetCompanyIds) {
        await this.prisma.integration.upsert({
          where: { companyId_provider: { companyId: cid, provider: OAUTH_APP_MICROSOFT_PROVIDER } },
          create: {
            companyId: cid,
            provider: OAUTH_APP_MICROSOFT_PROVIDER,
            status: 'connected',
            config: { clientId, encryptedClientSecret: nextSecret, tenantId, redirectUri },
          },
          update: {
            status: 'connected',
            config: { clientId, encryptedClientSecret: nextSecret, tenantId, redirectUri },
          },
        });
      }
      updatedProviders.push('MICROSOFT_SAVED');
    }

    if (updatedProviders.length > 0) {
      await this.prisma.emailAuditLog.create({
        data: {
          actorId,
          companyId,
          action: 'ADMIN_OAUTH_APP_UPDATED',
          metadata: { changes: updatedProviders, companiesUpdated: targetCompanyIds.length },
        },
      });
    }

    return this.getMaskedCompanyOAuthApps(companyId);
  }

  async getStatus(userId: string) {
    const ctx = await this.resolveEmployeeContext(userId);
    const [conn, empSettings, companyBundle, empCcRows, latestDelivery, gmailCreds, msCreds] = await Promise.all([
      this.prisma.employeeEmailConnection.findUnique({ where: { employeeId: ctx.employee.id } }),
      this.prisma.employeeReportEmailSettings.findUnique({ where: { employeeId: ctx.employee.id } }),
      this.ensureCompanySettings(ctx.companyId),
      this.prisma.reportCcRecipient.findMany({
        where: { employeeId: ctx.employee.id, scope: 'EMPLOYEE' },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.emailDeliveryLog.findFirst({
        where: { employeeId: ctx.employee.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          subject: true,
          sentAt: true,
          acceptedAt: true,
          safeErrorMessage: true,
          isTest: true,
          createdAt: true,
        },
      }),
      this.resolveEffectiveOAuthCredentials(ctx.companyId, 'GMAIL'),
      this.resolveEffectiveOAuthCredentials(ctx.companyId, 'MICROSOFT'),
    ]);

    const envStatus = inspectEmailIntegrationEnv();
    const useCompanyDefaults = empSettings ? empSettings.useCompanyDefaults : true;
    const effectiveCc = useCompanyDefaults
      ? companyBundle.defaultCc
      : empCcRows.map((r) => r.email);

    return {
      status: conn?.status || 'NOT_CONNECTED',
      provider: (conn?.provider as MailboxProvider | undefined) || null,
      connectedEmail: conn?.normalizedEmail || null,
      pendingEmail: conn?.pendingEmail || null,
      pendingOtpVerified: Boolean(
        conn?.pendingOtpVerifiedAt &&
          Date.now() - conn.pendingOtpVerifiedAt.getTime() < OTP_VERIFICATION_VALIDITY_MS,
      ),
      connectedAt: conn?.connectedAt || null,
      lastUsedAt: conn?.lastUsedAt || null,
      disconnectedAt: conn?.disconnectedAt || null,
      lastErrorCode: conn?.lastErrorCode || null,
      lastErrorMessage: conn?.lastErrorMessage || null,
      fixedTo: FIXED_PRIMARY_TO_EMAIL,
      cc: {
        useCompanyDefaults,
        employeeCanEditCc: companyBundle.settings.employeeCanEditCc,
        companyDefaults: companyBundle.defaultCc,
        employeeOverrides: empCcRows.map((r) => r.email),
        effectiveCc,
        permittedCcDomains: companyBundle.settings.permittedCcDomains || '',
      },
      policy: {
        autoSendEnabled:
          companyBundle.settings.autoSendEnabled && (empSettings?.autoSendEnabled ?? true),
        companyAutoSendEnabled: companyBundle.settings.autoSendEnabled,
        requireConnectedMailbox: companyBundle.settings.requireConnectedMailbox,
        requireOtpVerification: companyBundle.settings.requireOtpVerification,
        otpRequired: Boolean(companyBundle.settings.requireOtpVerification && envStatus.resendConfigured),
        gmailEnabled: companyBundle.settings.gmailEnabled && Boolean(gmailCreds),
        microsoftEnabled: companyBundle.settings.microsoftEnabled && Boolean(msCreds),
        companyGmailEnabled: companyBundle.settings.gmailEnabled,
        companyMicrosoftEnabled: companyBundle.settings.microsoftEnabled,
        gmailConfigured: Boolean(gmailCreds),
        microsoftConfigured: Boolean(msCreds),
        gmailConfigSource: gmailCreds?.source || 'NONE',
        microsoftConfigSource: msCreds?.source || 'NONE',
        resendConfigured: envStatus.resendConfigured,
      },
      latestDelivery,
    };
  }

  async beginOAuthConnect(params: {
    userId: string;
    provider: MailboxProvider;
    isReconnect?: boolean;
    emailHint?: string;
    requestOrigin?: string;
    callbackRedirectUri?: string;
  }) {
    const ctx = await this.resolveEmployeeContext(params.userId);
    const { settings } = await this.ensureCompanySettings(ctx.companyId);
    const envStatus = inspectEmailIntegrationEnv();
    const otpRequired = Boolean(settings.requireOtpVerification && envStatus.resendConfigured);

    if (params.provider === 'GMAIL' && !settings.gmailEnabled) {
      throw new BadRequestException('Gmail integration is disabled by company policy');
    }
    if (params.provider === 'MICROSOFT' && !settings.microsoftEnabled) {
      throw new BadRequestException('Microsoft Outlook integration is disabled by company policy');
    }

    const adapter = this.getAdapter(params.provider);
    const resolvedCreds = await this.resolveEffectiveOAuthCredentials(
      ctx.companyId,
      params.provider,
      params.callbackRedirectUri,
    );
    if (!resolvedCreds) {
      throw new BadRequestException(
        `${params.provider === 'GMAIL' ? 'Gmail' : 'Microsoft Outlook'} OAuth credentials are not configured yet. Ask your Admin to configure Client ID & Secret under Admin -> Email Integration.`,
      );
    }

    const conn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: ctx.employee.id },
    });

    const hasFreshPendingOtp = Boolean(
      conn?.pendingEmail &&
        conn.pendingOtpVerifiedAt &&
        Date.now() - conn.pendingOtpVerifiedAt.getTime() < OTP_VERIFICATION_VALIDITY_MS,
    );

    let verifiedEmail: string | null = null;
    if (hasFreshPendingOtp && conn?.pendingEmail) {
      verifiedEmail = normalizeEmail(conn.pendingEmail);
    } else if (
      params.isReconnect &&
      conn?.normalizedEmail &&
      ['CONNECTED', 'TOKEN_EXPIRED', 'REAUTH_REQUIRED', 'ERROR'].includes(conn.status)
    ) {
      verifiedEmail = normalizeEmail(conn.normalizedEmail);
    }

    if (otpRequired && !verifiedEmail) {
      throw new BadRequestException(
        'Please enter your personal email and complete the 6-digit OTP verification first.',
      );
    }

    const challengeVerifiedEmail = verifiedEmail || '';
    const loginHint = verifiedEmail || (params.emailHint ? normalizeEmail(params.emailHint) : undefined);

    const state = this.cryptoSvc.randomToken(32);
    const stateHash = this.cryptoSvc.hashSecret(state, 'oauth-state');
    const pkce = this.cryptoSvc.generatePkcePair();
    const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);

    await this.prisma.$transaction([
      this.prisma.oAuthStateChallenge.create({
        data: {
          stateHash,
          employeeId: ctx.employee.id,
          companyId: ctx.companyId,
          provider: params.provider,
          verifiedEmail: challengeVerifiedEmail,
          codeVerifierEncrypted: this.cryptoSvc.encrypt(pkce.verifier),
          redirectTarget: `${getFrontendRedirectBase(params.requestOrigin)}/#/settings/email-integration`,
          expiresAt,
        },
      }),
      // Preserve an active CONNECTED session if reconnecting or switching providers
      ...(conn?.status === 'CONNECTED'
        ? []
        : [
            this.prisma.employeeEmailConnection.upsert({
              where: { employeeId: ctx.employee.id },
              create: {
                employeeId: ctx.employee.id,
                companyId: ctx.companyId,
                provider: params.provider,
                pendingEmail: loginHint || null,
                status: 'OAUTH_PENDING',
              },
              update: {
                provider: params.provider,
                ...(loginHint ? { pendingEmail: loginHint } : {}),
                status: 'OAUTH_PENDING',
              },
            }),
          ]),
      this.prisma.emailAuditLog.create({
        data: {
          actorId: params.userId,
          companyId: ctx.companyId,
          employeeId: ctx.employee.id,
          action: params.isReconnect ? 'OAUTH_RECONNECT_STARTED' : 'OAUTH_CONNECT_STARTED',
          metadata: { provider: params.provider, verifiedEmail: challengeVerifiedEmail || null, otpRequired },
        },
      }),
    ]);

    const authorizationUrl = await adapter.getAuthorizationUrl({
      state,
      codeChallenge: pkce.challenge,
      loginHint,
      credentials: resolvedCreds.credentials,
    });

    return { authorizationUrl, expiresAt };
  }

  async handleOAuthCallback(params: {
    provider: MailboxProvider;
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
    callbackRedirectUri?: string;
  }): Promise<{ ok: boolean; redirectUrl: string; message: string }> {
    const fallbackRedirect = `${getFrontendRedirectBase()}/#/settings/email-integration`;

    if (!params.state) {
      return {
        ok: false,
        redirectUrl: `${fallbackRedirect}?oauth=error&reason=missing_state`,
        message: 'Missing OAuth state parameter',
      };
    }

    const stateHash = this.cryptoSvc.hashSecret(params.state, 'oauth-state');
    const now = new Date();
    const challenge = await this.prisma.oAuthStateChallenge.findUnique({ where: { stateHash } });

    if (!challenge || challenge.provider !== params.provider) {
      return {
        ok: false,
        redirectUrl: `${fallbackRedirect}?oauth=error&reason=invalid_state`,
        message: 'Invalid or unrecognized OAuth authorization state',
      };
    }

    const targetBase = challenge.redirectTarget || fallbackRedirect;

    // Atomic single-use state claim prevents replay / parallel race
    const claimed = await this.prisma.oAuthStateChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count === 0) {
      return {
        ok: false,
        redirectUrl: `${targetBase}?oauth=error&reason=expired_or_replayed_state`,
        message: 'OAuth authorization session expired or was already used. Please try again.',
      };
    }

    if (params.error || !params.code) {
      await this.prisma.emailAuditLog.create({
        data: {
          actorId: challenge.employeeId,
          companyId: challenge.companyId,
          employeeId: challenge.employeeId,
          action: 'OAUTH_CALLBACK_CANCELLED',
          metadata: { provider: params.provider, error: params.error || 'missing_code' },
        },
      });
      return {
        ok: false,
        redirectUrl: `${targetBase}?oauth=error&reason=${encodeURIComponent(params.error || 'access_denied')}`,
        message: params.errorDescription || 'Provider authorization was cancelled or denied.',
      };
    }

    const adapter = this.getAdapter(params.provider);
    const existingConn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: challenge.employeeId },
    });

    try {
      const resolvedCreds = await this.resolveEffectiveOAuthCredentials(
        challenge.companyId,
        params.provider,
        params.callbackRedirectUri,
      );
      if (!resolvedCreds) {
        throw new BadRequestException('OAuth provider credentials are no longer configured on the server.');
      }
      const codeVerifier = this.cryptoSvc.decrypt(challenge.codeVerifierEncrypted);
      const bundle = await adapter.exchangeAuthorizationCode({
        code: params.code,
        codeVerifier,
        credentials: resolvedCreds.credentials,
      });
      const identity = await adapter.getAuthenticatedMailbox(bundle.accessToken);
      const authenticatedEmail = normalizeEmail(identity.email);
      const verifiedEmail = normalizeEmail(challenge.verifiedEmail);

      if (verifiedEmail && authenticatedEmail !== verifiedEmail) {
        await this.prisma.emailAuditLog.create({
          data: {
            actorId: challenge.employeeId,
            companyId: challenge.companyId,
            employeeId: challenge.employeeId,
            action: 'OAUTH_MAILBOX_MISMATCH',
            metadata: {
              provider: params.provider,
              expectedEmail: verifiedEmail,
              authenticatedEmail,
            },
          },
        });
        if (!existingConn || existingConn.status !== 'CONNECTED') {
          await this.prisma.employeeEmailConnection.updateMany({
            where: { employeeId: challenge.employeeId },
            data: {
              status: 'ERROR',
              lastErrorCode: 'MAILBOX_MISMATCH',
              lastErrorMessage: `Authorized account (${authenticatedEmail}) does not match OTP-verified email (${verifiedEmail}).`,
            },
          });
        }
        return {
          ok: false,
          redirectUrl: `${targetBase}?oauth=error&reason=mailbox_mismatch`,
          message: `Mailbox mismatch: you authorized ${authenticatedEmail}, which does not match your OTP-verified email ${verifiedEmail}.`,
        };
      }

      const encryptedAccessToken = this.cryptoSvc.encrypt(bundle.accessToken);
      const rawRefresh = bundle.rawCacheJson || bundle.refreshToken;
      const encryptedRefreshToken = rawRefresh
        ? this.cryptoSvc.encrypt(rawRefresh)
        : existingConn?.encryptedRefreshToken || null;

      await this.prisma.$transaction([
        this.prisma.employeeEmailConnection.upsert({
          where: { employeeId: challenge.employeeId },
          create: {
            employeeId: challenge.employeeId,
            companyId: challenge.companyId,
            provider: params.provider,
            normalizedEmail: authenticatedEmail,
            providerSubjectId: identity.subjectId,
            status: 'CONNECTED',
            encryptedAccessToken,
            encryptedRefreshToken,
            tokenExpiresAt: bundle.expiresAt || null,
            grantedScopes: bundle.grantedScopes,
            connectedAt: now,
            disconnectedAt: null,
            pendingEmail: null,
            pendingOtpVerifiedAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
          },
          update: {
            provider: params.provider,
            normalizedEmail: authenticatedEmail,
            providerSubjectId: identity.subjectId,
            status: 'CONNECTED',
            encryptedAccessToken,
            ...(encryptedRefreshToken ? { encryptedRefreshToken } : {}),
            tokenExpiresAt: bundle.expiresAt || null,
            grantedScopes: bundle.grantedScopes,
            connectedAt: now,
            disconnectedAt: null,
            pendingEmail: null,
            pendingOtpVerifiedAt: null,
            lastErrorCode: null,
            lastErrorMessage: null,
          },
        }),
        this.prisma.emailAuditLog.create({
          data: {
            actorId: challenge.employeeId,
            companyId: challenge.companyId,
            employeeId: challenge.employeeId,
            action: 'OAUTH_CONNECTED',
            metadata: { provider: params.provider, email: authenticatedEmail },
          },
        }),
      ]);

      return {
        ok: true,
        redirectUrl: `${targetBase}?oauth=success&provider=${params.provider.toLowerCase()}`,
        message: `${authenticatedEmail} verified and connected via ${params.provider}.`,
      };
    } catch (err: any) {
      const safeMsg = String(err?.message || 'OAuth authorization failed').slice(0, 300);
      this.logger.warn(`OAuth callback failure (${params.provider}, emp=${challenge.employeeId}): ${safeMsg}`);

      if (!existingConn || existingConn.status !== 'CONNECTED') {
        await this.prisma.employeeEmailConnection.updateMany({
          where: { employeeId: challenge.employeeId },
          data: {
            status: 'ERROR',
            lastErrorCode: String(err?.code || 'OAUTH_ERROR'),
            lastErrorMessage: safeMsg,
          },
        });
      }
      await this.prisma.emailAuditLog.create({
        data: {
          actorId: challenge.employeeId,
          companyId: challenge.companyId,
          employeeId: challenge.employeeId,
          action: 'OAUTH_CALLBACK_FAILED',
          metadata: { provider: params.provider, errorCode: err?.code || 'OAUTH_ERROR' },
        },
      });
      return {
        ok: false,
        redirectUrl: `${targetBase}?oauth=error&reason=provider_error`,
        message: safeMsg,
      };
    }
  }

  async getValidAccessToken(connectionId: string): Promise<{ accessToken: string; email: string; provider: MailboxProvider }> {
    const conn = await this.prisma.employeeEmailConnection.findUnique({ where: { id: connectionId } });
    if (!conn || conn.status !== 'CONNECTED' || !conn.normalizedEmail) {
      throw new EmailProviderError('Employee mailbox is not connected', 'NOT_CONNECTED', 'PERMANENT');
    }

    const provider = (conn.provider === 'MICROSOFT' ? 'MICROSOFT' : 'GMAIL') as MailboxProvider;
    const adapter = this.getAdapter(provider);

    const isFresh =
      conn.encryptedAccessToken &&
      conn.tokenExpiresAt &&
      conn.tokenExpiresAt.getTime() - Date.now() > 120_000;

    if (isFresh && conn.encryptedAccessToken) {
      return {
        accessToken: this.cryptoSvc.decrypt(conn.encryptedAccessToken),
        email: conn.normalizedEmail,
        provider,
      };
    }

    if (!conn.encryptedRefreshToken) {
      await this.markReauthRequired(conn.id, 'NO_REFRESH_TOKEN', 'No refresh token stored; reconnect required.');
      throw new EmailProviderError('Reauthorization required', 'NO_REFRESH_TOKEN', 'REAUTH_REQUIRED');
    }

    try {
      const refreshSecret = this.cryptoSvc.decrypt(conn.encryptedRefreshToken);
      const resolvedCreds = await this.resolveEffectiveOAuthCredentials(conn.companyId, provider);
      const bundle = await adapter.refreshAccessToken({
        encryptedCacheOrRefreshToken: refreshSecret,
        credentials: resolvedCreds?.credentials,
      });
      const encryptedAccessToken = this.cryptoSvc.encrypt(bundle.accessToken);
      const nextRefreshRaw = bundle.rawCacheJson || bundle.refreshToken;
      const encryptedRefreshToken = nextRefreshRaw
        ? this.cryptoSvc.encrypt(nextRefreshRaw)
        : conn.encryptedRefreshToken;

      await this.prisma.employeeEmailConnection.update({
        where: { id: conn.id },
        data: {
          encryptedAccessToken,
          encryptedRefreshToken,
          tokenExpiresAt: bundle.expiresAt || null,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });

      return {
        accessToken: bundle.accessToken,
        email: conn.normalizedEmail,
        provider,
      };
    } catch (err: any) {
      const isReauth = err instanceof EmailProviderError && err.kind === 'REAUTH_REQUIRED';
      if (isReauth) {
        await this.markReauthRequired(conn.id, err.code, err.message);
      }
      throw err;
    }
  }

  async markReauthRequired(connectionId: string, code: string, message: string) {
    await this.prisma.employeeEmailConnection.updateMany({
      where: { id: connectionId, status: { in: ['CONNECTED', 'TOKEN_EXPIRED'] } },
      data: {
        status: 'REAUTH_REQUIRED',
        lastErrorCode: code.slice(0, 120),
        lastErrorMessage: message.slice(0, 500),
      },
    });
  }

  async disconnectEmployeeMailbox(params: {
    employeeId: string;
    companyId: string;
    actorId: string;
    isAdminAction?: boolean;
    reason?: string;
  }) {
    let conn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: params.employeeId },
    });
    if (!conn && params.isAdminAction) {
      conn = await this.prisma.employeeEmailConnection.findUnique({
        where: { id: params.employeeId },
      });
    }
    if (!conn) {
      return { disconnected: true };
    }
    const groupWide = params.isAdminAction
      ? await isGroupWideUser(this.prisma, params.actorId)
      : false;
    if (!groupWide && conn.companyId !== params.companyId) {
      throw new ForbiddenException('Mailbox does not belong to this company');
    }

    const adapter = this.getAdapter((conn.provider === 'MICROSOFT' ? 'MICROSOFT' : 'GMAIL') as MailboxProvider);
    try {
      let encryptedToken: string | null = null;
      if (conn.encryptedRefreshToken) {
        encryptedToken = conn.encryptedRefreshToken;
      } else if (conn.encryptedAccessToken) {
        encryptedToken = conn.encryptedAccessToken;
      }
      const token = encryptedToken ? this.cryptoSvc.decrypt(encryptedToken) : null;
      await adapter.revokeAuthorization(token);
    } catch {
      // Ignore decryption/remote revoke failures during explicit disconnect
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.employeeEmailConnection.update({
        where: { id: conn.id },
        data: {
          status: 'DISCONNECTED',
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
          pendingEmail: null,
          pendingOtpVerifiedAt: null,
          disconnectedAt: now,
          lastErrorCode: null,
          lastErrorMessage: params.reason || null,
        },
      }),
      this.prisma.emailAuditLog.create({
        data: {
          actorId: params.actorId,
          companyId: conn.companyId,
          employeeId: conn.employeeId,
          action: params.isAdminAction ? 'ADMIN_MAILBOX_DISCONNECTED' : 'MAILBOX_DISCONNECTED',
          metadata: { provider: conn.provider, reason: params.reason || null },
        },
      }),
    ]);

    return { disconnected: true, status: 'DISCONNECTED' };
  }

  async getEmployeeCc(userId: string) {
    const ctx = await this.resolveEmployeeContext(userId);
    const [bundle, empSettings, empRows] = await Promise.all([
      this.ensureCompanySettings(ctx.companyId),
      this.prisma.employeeReportEmailSettings.findUnique({ where: { employeeId: ctx.employee.id } }),
      this.prisma.reportCcRecipient.findMany({
        where: { employeeId: ctx.employee.id, scope: 'EMPLOYEE' },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const useCompanyDefaults = empSettings ? empSettings.useCompanyDefaults : true;
    const overrides = empRows.map((r) => r.email);
    return {
      fixedTo: FIXED_PRIMARY_TO_EMAIL,
      useCompanyDefaults,
      employeeCanEditCc: bundle.settings.employeeCanEditCc,
      permittedCcDomains: bundle.settings.permittedCcDomains || '',
      companyDefaults: bundle.defaultCc,
      employeeOverrides: overrides,
      effectiveCc: useCompanyDefaults ? bundle.defaultCc : overrides,
    };
  }

  async updateEmployeeCc(
    userId: string,
    body: { ccRecipients?: string[]; useCompanyDefaults?: boolean },
  ) {
    const ctx = await this.resolveEmployeeContext(userId);
    const bundle = await this.ensureCompanySettings(ctx.companyId);

    if (!bundle.settings.employeeCanEditCc) {
      throw new ForbiddenException('Editing CC recipients is disabled by company policy');
    }

    if (body.useCompanyDefaults) {
      await this.prisma.$transaction([
        this.prisma.employeeReportEmailSettings.upsert({
          where: { employeeId: ctx.employee.id },
          create: {
            employeeId: ctx.employee.id,
            companyId: ctx.companyId,
            useCompanyDefaults: true,
          },
          update: { useCompanyDefaults: true },
        }),
        this.prisma.reportCcRecipient.deleteMany({
          where: { employeeId: ctx.employee.id, scope: 'EMPLOYEE' },
        }),
        this.prisma.emailAuditLog.create({
          data: {
            actorId: userId,
            companyId: ctx.companyId,
            employeeId: ctx.employee.id,
            action: 'EMPLOYEE_CC_RESTORED_DEFAULTS',
          },
        }),
      ]);
      return this.getEmployeeCc(userId);
    }

    const validated = normalizeAndValidateCcList(
      body.ccRecipients || [],
      FIXED_PRIMARY_TO_EMAIL,
      bundle.settings.permittedCcDomains,
    );

    await this.prisma.$transaction([
      this.prisma.employeeReportEmailSettings.upsert({
        where: { employeeId: ctx.employee.id },
        create: {
          employeeId: ctx.employee.id,
          companyId: ctx.companyId,
          useCompanyDefaults: false,
        },
        update: { useCompanyDefaults: false },
      }),
      this.prisma.reportCcRecipient.deleteMany({
        where: { employeeId: ctx.employee.id, scope: 'EMPLOYEE' },
      }),
      ...validated.map((email) =>
        this.prisma.reportCcRecipient.create({
          data: {
            scope: 'EMPLOYEE',
            companyId: ctx.companyId,
            employeeId: ctx.employee.id,
            email,
            createdBy: userId,
          },
        }),
      ),
      this.prisma.emailAuditLog.create({
        data: {
          actorId: userId,
          companyId: ctx.companyId,
          employeeId: ctx.employee.id,
          action: 'EMPLOYEE_CC_UPDATED',
          metadata: { ccRecipients: validated },
        },
      }),
    ]);

    return this.getEmployeeCc(userId);
  }

  async resolveRecipientsForEmployee(employeeId: string, companyId: string) {
    const [bundle, empSettings, empRows] = await Promise.all([
      this.ensureCompanySettings(companyId),
      this.prisma.employeeReportEmailSettings.findUnique({ where: { employeeId } }),
      this.prisma.reportCcRecipient.findMany({
        where: { employeeId, scope: 'EMPLOYEE' },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const to =
      bundle.settings.testMode && bundle.settings.testRecipientOverride?.trim()
        ? [normalizeEmail(bundle.settings.testRecipientOverride)]
        : [FIXED_PRIMARY_TO_EMAIL];

    // Never send emails to CC recipients when company Test Mode is enabled.
    let cc = bundle.defaultCc;
    if (bundle.settings.testMode) {
      cc = [];
    } else if (bundle.settings.employeeCanEditCc && empSettings && !empSettings.useCompanyDefaults) {
      cc = empRows.map((r) => r.email);
    }

    const autoSendEnabled =
      bundle.settings.autoSendEnabled && (empSettings?.autoSendEnabled ?? true);

    return { to, cc: cc.filter((e) => !to.includes(e)), autoSendEnabled, settings: bundle.settings };
  }
}

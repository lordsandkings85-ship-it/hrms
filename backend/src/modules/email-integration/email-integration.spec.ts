import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { TokenCryptoService } from './services/token-crypto.service';
import { ResendOtpService } from './services/resend-otp.service';
import { GmailProviderAdapter } from './adapters/gmail-provider.adapter';
import { MicrosoftGraphProviderAdapter } from './adapters/microsoft-graph-provider.adapter';
import { EmailConnectionService } from './services/email-connection.service';
import {
  FIXED_PRIMARY_TO_EMAIL,
  getFrontendRedirectBase,
  normalizeAndValidateCcList,
} from './email-integration.config';
import { renderDailyReportEmail } from './templates/daily-report-email.template';
import { AttendanceService } from '../hr/attendance/attendance.service';

describe('TokenCryptoService', () => {
  const prevEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it('encrypts and decrypts OAuth tokens using AES-256-GCM and supports key rotation', () => {
    process.env.EMAIL_TOKEN_ENCRYPTION_KEY = 'old-key-value-32-bytes-minimum-len';
    const oldCrypto = new TokenCryptoService();
    const encrypted = oldCrypto.encrypt('refresh-secret-token-123');
    expect(encrypted.startsWith('k1:v2:')).toBe(true);
    expect(encrypted).not.toContain('refresh-secret-token-123');

    process.env.EMAIL_TOKEN_ENCRYPTION_PREVIOUS_KEY = 'old-key-value-32-bytes-minimum-len';
    process.env.EMAIL_TOKEN_ENCRYPTION_KEY = 'new-rotated-key-32-bytes-minimum';
    const rotatedCrypto = new TokenCryptoService();
    expect(rotatedCrypto.decrypt(encrypted)).toBe('refresh-secret-token-123');

    const freshEncrypted = rotatedCrypto.encrypt('fresh-token');
    expect(rotatedCrypto.decrypt(freshEncrypted)).toBe('fresh-token');
  });
});

describe('CC validation & policy rules', () => {
  it('normalizes, deduplicates, blocks primary To duplication, and enforces permitted domains', () => {
    expect(
      normalizeAndValidateCcList([' Chidambaram.MS@gmail.com ', 'chidambaram.ms@gmail.com', 'mickyrocky@gmail.com']),
    ).toEqual(['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com']);

    expect(() => normalizeAndValidateCcList([FIXED_PRIMARY_TO_EMAIL])).toThrow(BadRequestException);
    expect(() => normalizeAndValidateCcList(['not-an-email'])).toThrow(BadRequestException);
    expect(() =>
      normalizeAndValidateCcList(['user@yahoo.com'], FIXED_PRIMARY_TO_EMAIL, 'lordsandkingsagro.com, gmail.com'),
    ).toThrow(BadRequestException);
  });
});

describe('ResendOtpService', () => {
  const prevEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = 'test-encryption-key-32-bytes-min!!';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'noreply@lordsandkingsagro.com';
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, text: async () => '{}' }) as any);
  });

  afterEach(() => {
    process.env = { ...prevEnv };
    global.fetch = originalFetch;
  });

  it('creates hashed single-use OTP, enforces 60s cooldown, and rejects max failed attempts & expiry', async () => {
    const store: any[] = [];
    const prisma: any = {
      employee: { findUnique: jest.fn(async () => ({ id: 'e-1', firstName: 'Hari', lastName: 'B' })) },
      employeeEmailOtp: {
        count: jest.fn(async () => 0),
        findFirst: jest.fn(async () => store[store.length - 1] || null),
        updateMany: jest.fn(async () => ({ count: 0 })),
        create: jest.fn(async (args: any) => {
          const row = { id: `otp-${store.length + 1}`, attempts: 0, consumedAt: null, invalidatedAt: null, createdAt: new Date(), ...args.data };
          store.push(row);
          return row;
        }),
        update: jest.fn(async (args: any) => {
          const idx = store.findIndex((r) => r.id === args.where.id);
          if (idx >= 0) store[idx] = { ...store[idx], ...args.data };
          return store[idx];
        }),
      },
      employeeEmailConnection: {
        findUnique: jest.fn(async () => null),
        upsert: jest.fn(async () => ({})),
      },
      emailAuditLog: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };

    const cryptoSvc = new TokenCryptoService();
    const svc = new ResendOtpService(prisma, cryptoSvc);

    const res = await svc.requestOtp({
      employeeId: 'e-1',
      companyId: 'c-1',
      email: 'Employee@Gmail.com',
      provider: 'GMAIL',
      actorId: 'u-1',
    });
    expect(res.sent).toBe(true);
    expect(res.email).toBe('employee@gmail.com');
    expect((res as any).otp).toBeUndefined();

    // Cooldown triggers 429 on immediate resend
    await expect(
      svc.requestOtp({
        employeeId: 'e-1',
        companyId: 'c-1',
        email: 'employee@gmail.com',
        actorId: 'u-1',
      }),
    ).rejects.toThrow(HttpException);

    // Wrong OTP increments attempts and locks on 5th
    for (let i = 0; i < 5; i++) {
      await expect(
        svc.verifyOtp({ employeeId: 'e-1', companyId: 'c-1', email: 'employee@gmail.com', otp: '000000', actorId: 'u-1' }),
      ).rejects.toThrow(BadRequestException);
    }
    expect(store[0].attempts).toBe(5);
    expect(store[0].invalidatedAt).toBeInstanceOf(Date);

    // Expired OTP rejected
    store[0].invalidatedAt = null;
    store[0].attempts = 0;
    store[0].expiresAt = new Date(Date.now() - 1000);
    await expect(
      svc.verifyOtp({ employeeId: 'e-1', companyId: 'c-1', email: 'employee@gmail.com', otp: '123456', actorId: 'u-1' }),
    ).rejects.toThrow('Verification code expired');

    // Valid OTP verifies cleanly
    const freshCode = '654321';
    store[0].expiresAt = new Date(Date.now() + 60_000);
    store[0].otpHash = cryptoSvc.hashSecret(freshCode, 'otp:e-1:employee@gmail.com');
    const verified = await svc.verifyOtp({
      employeeId: 'e-1',
      companyId: 'c-1',
      email: 'employee@gmail.com',
      otp: freshCode,
      actorId: 'u-1',
    });
    expect(verified.verified).toBe(true);
    expect(store[0].consumedAt).toBeInstanceOf(Date);
  });
});

describe('EmailConnectionService OAuth state, replay & mailbox mismatch protection', () => {
  const prevEnv = { ...process.env };
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = 'test-encryption-key-32-bytes-min!!';
    process.env.GOOGLE_CLIENT_ID = 'g-id';
    process.env.GOOGLE_CLIENT_SECRET = 'g-sec';
    process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5000/api/v1/email-integration/gmail/callback';
    process.env.MICROSOFT_CLIENT_ID = 'ms-id';
    process.env.MICROSOFT_CLIENT_SECRET = 'ms-sec';
    process.env.MICROSOFT_REDIRECT_URI = 'http://localhost:5000/api/v1/email-integration/outlook/callback';
  });
  afterEach(() => {
    process.env = { ...prevEnv };
  });

  it('rejects replayed state and rejects mismatched OAuth mailbox while keeping prior connection', async () => {
    const cryptoSvc = new TokenCryptoService();
    const challenge: any = {
      id: 'st-1',
      stateHash: cryptoSvc.hashSecret('raw-state', 'oauth-state'),
      employeeId: 'e-1',
      companyId: 'c-1',
      provider: 'GMAIL',
      verifiedEmail: 'verified@gmail.com',
      codeVerifierEncrypted: cryptoSvc.encrypt('pkce-verifier'),
      redirectTarget: 'http://localhost:5173/#/settings/email-integration',
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
    };

    const prisma: any = {
      oAuthStateChallenge: {
        findUnique: jest.fn(async () => challenge),
        updateMany: jest.fn(async () => {
          if (challenge.consumedAt) return { count: 0 };
          challenge.consumedAt = new Date();
          return { count: 1 };
        }),
      },
      employeeEmailConnection: {
        findUnique: jest.fn(async () => ({ id: 'c-1', status: 'CONNECTED', normalizedEmail: 'old@gmail.com' })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        upsert: jest.fn(async () => ({})),
      },
      emailAuditLog: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };

    const gmail: any = {
      isConfigured: () => true,
      exchangeAuthorizationCode: jest.fn(async () => ({
        accessToken: 'at-1',
        refreshToken: 'rt-1',
        expiresAt: new Date(Date.now() + 3600_000),
        grantedScopes: 'gmail.send openid email',
      })),
      getAuthenticatedMailbox: jest.fn(async () => ({ email: 'attacker@gmail.com', subjectId: 'sub-x' })),
    };

    const svc = new EmailConnectionService(prisma, cryptoSvc, gmail, new MicrosoftGraphProviderAdapter());
    const mismatchRes = await svc.handleOAuthCallback({ provider: 'GMAIL', code: 'auth-code', state: 'raw-state' });
    expect(mismatchRes.ok).toBe(false);
    expect(mismatchRes.redirectUrl).toContain('mailbox_mismatch');
    expect(prisma.employeeEmailConnection.upsert).not.toHaveBeenCalled();

    // Replaying same state returns expired/replayed error
    const replayRes = await svc.handleOAuthCallback({ provider: 'GMAIL', code: 'auth-code', state: 'raw-state' });
    expect(replayRes.ok).toBe(false);
    expect(replayRes.redirectUrl).toContain('expired_or_replayed_state');
  });

  it('disables CC updates when admin sets employeeCanEditCc = false', async () => {
    const prisma: any = {
      user: {
        findUnique: jest.fn(async () => ({
          id: 'u-1',
          companyId: 'c-1',
          employee: { id: 'e-1', companyId: 'c-1', firstName: 'A', employeeCode: 'E1' },
        })),
      },
      companyEmailIntegrationSettings: {
        findUnique: jest.fn(async () => ({ companyId: 'c-1', employeeCanEditCc: false, autoSendEnabled: true })),
      },
      reportCcRecipient: { findMany: jest.fn(async () => [{ email: 'chidambaram.ms@gmail.com' }]) },
    };
    const svc = new EmailConnectionService(
      prisma,
      new TokenCryptoService(),
      new GmailProviderAdapter(),
      new MicrosoftGraphProviderAdapter(),
    );
    await expect(svc.updateEmployeeCc('u-1', { ccRecipients: ['x@y.com'] })).rejects.toThrow(ForbiddenException);
  });

  it('allows direct 1-click Gmail OAuth connect when Resend OTP is not required', async () => {
    const cryptoSvc = new TokenCryptoService();
    let storedChallenge: any = null;

    const prisma: any = {
      user: {
        findUnique: jest.fn(async () => ({
          id: 'u-1',
          companyId: 'c-1',
          employee: { id: 'e-1', companyId: 'c-1', firstName: 'Hari', employeeCode: 'E1' },
        })),
      },
      companyEmailIntegrationSettings: {
        findUnique: jest.fn(async () => ({
          companyId: 'c-1',
          requireOtpVerification: false,
          gmailEnabled: true,
          microsoftEnabled: true,
        })),
      },
      reportCcRecipient: { findMany: jest.fn(async () => [{ email: 'chidambaram.ms@gmail.com' }]) },
      employeeEmailConnection: {
        findUnique: jest.fn(async () => null),
        upsert: jest.fn(async () => ({})),
      },
      oAuthStateChallenge: {
        create: jest.fn(async (args: any) => {
          storedChallenge = { id: 'st-direct', consumedAt: null, ...args.data };
          return storedChallenge;
        }),
        findUnique: jest.fn(async () => storedChallenge),
        updateMany: jest.fn(async () => {
          storedChallenge.consumedAt = new Date();
          return { count: 1 };
        }),
      },
      emailAuditLog: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    };

    const gmail: any = {
      isConfigured: () => true,
      getAuthorizationUrl: jest.fn(async (p: any) => `https://accounts.google.com/o/oauth2/v2/auth?state=${p.state}`),
      exchangeAuthorizationCode: jest.fn(async () => ({
        accessToken: 'at-direct',
        refreshToken: 'rt-direct',
        expiresAt: new Date(Date.now() + 3600_000),
        grantedScopes: 'gmail.send openid email',
      })),
      getAuthenticatedMailbox: jest.fn(async () => ({ email: 'directuser@gmail.com', subjectId: 'sub-9' })),
    };

    const svc = new EmailConnectionService(prisma, cryptoSvc, gmail, new MicrosoftGraphProviderAdapter());
    const authStart = await svc.beginOAuthConnect({ userId: 'u-1', provider: 'GMAIL' });
    const rawState = new URL(authStart.authorizationUrl).searchParams.get('state')!;
    const cb = await svc.handleOAuthCallback({ provider: 'GMAIL', code: 'g-code', state: rawState });

    expect(cb.ok).toBe(true);
    expect(cb.redirectUrl).toContain('oauth=success');
    expect(prisma.employeeEmailConnection.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          status: 'CONNECTED',
          normalizedEmail: 'directuser@gmail.com',
        }),
      }),
    );
  });
});

describe('Gmail & Microsoft adapters + HTML escaping + Checkout non-blocking queue', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('escapes HTML user remarks in daily report template and uses exact subject format', () => {
    const { subject, html, text } = renderDailyReportEmail(
      {
        attendanceDateIso: '2026-12-14',
        attendanceDateLabel: 'Mon, 14 Dec, 2026',
        timezone: 'Asia/Kolkata',
        employee: {
          id: 'e-1',
          name: 'Hari Balaji',
          employeeCode: 'LAK1803',
          department: 'Tech',
          designation: 'Dev',
          companyName: 'Lords & Kings',
        },
        attendance: {
          checkInLabel: '09:30 am',
          checkOutLabel: '06:45 pm',
          shiftLabel: 'Shift 1 (09:30–18:30)',
          workedDuration: '09:15',
          extraDuration: '00:15',
          attendanceStatus: 'FULL_DAY_PRESENT',
          lateStatus: 'On Time',
          checkoutType: 'Normal',
        },
        workSummary: {
          completedWork: '<script>alert(1)</script> Shipped OAuth mailer',
          projectTasks: ['[done] HRMS — OAuth Integration'],
          timesheetHours: 8,
        },
      },
      { authenticatedSender: 'hari@gmail.com' },
    );

    expect(subject).toBe('Daily Work Report - Hari Balaji - 2026-12-14');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('Attendance Summary');
    expect(html).not.toContain('Working Duration');
    expect(text).not.toContain('ATTENDANCE SUMMARY');
    expect(text).toContain('Shipped OAuth mailer');
  });

  it('returns ACCEPTED_BY_PROVIDER on Microsoft Graph 202 Accepted response', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 202,
      headers: new Map([['request-id', 'graph-req-123']]),
    }) as any);

    const ms = new MicrosoftGraphProviderAdapter();
    const res = await ms.sendMessage({
      accessToken: 'ms-token',
      authenticatedFrom: 'user@outlook.com',
      to: ['hello@lordsandkingsagro.com'],
      cc: ['chidambaram.ms@gmail.com'],
      subject: 'Daily Work Report - Test - 2026-12-14',
      html: '<p>Hi</p>',
      text: 'Hi',
    });

    expect(res).toEqual({
      providerMessageId: 'graph-req-123',
      deliveryStage: 'ACCEPTED_BY_PROVIDER',
    });
  });

  it('checkout never fails or blocks when email queue enqueue throws or mailbox is disconnected', async () => {
    const prisma: any = {
      attendanceLog: {
        findUnique: jest.fn(async () => ({
          id: 'log-1',
          employeeId: 'e-1',
          date: new Date('2026-12-14T00:00:00.000Z'),
          checkIn: new Date(Date.now() - 9 * 60 * 60000),
          checkOut: null,
          requiredMinutes: 540,
          attendanceStatus: null,
          isWeeklyOff: false,
          compOffCredited: false,
          dailyWorkReport: null,
          employee: { id: 'e-1', companyId: 'c-1' },
        })),
        update: jest.fn((args: any) => args),
      },
      user: { findUnique: jest.fn(async () => ({ employeeId: 'e-1' })) },
      shiftAssignment: { findFirst: jest.fn(async () => null) },
      attendancePolicy: { findMany: jest.fn(async () => []) },
      permissionRequest: { findMany: jest.fn(async () => []) },
      dailyWorkReport: { upsert: jest.fn((args: any) => ({ id: 'rep-1', ...args.create })) },
      $transaction: jest.fn(async () => [{ id: 'log-1' }, { id: 'rep-1' }]),
    };

    const emailQueue: any = {
      enqueueCheckoutReport: jest.fn(async () => {
        throw new Error('Provider outage');
      }),
    };

    const attendance = new AttendanceService(prisma, { create: jest.fn() } as any, undefined, emailQueue);
    const out = await attendance.checkOut('c-1', 'log-1', 'u-1', { reportContent: 'Completed work.' });
    expect(out).toEqual([{ id: 'log-1' }, { id: 'rep-1' }]);
    expect(emailQueue.enqueueCheckoutReport).toHaveBeenCalledWith({
      attendanceLogId: 'log-1',
      remarksOverride: 'Completed work.',
      pendingWorkOverride: undefined,
    });
  });

  it('stores encrypted Admin OAuth credentials in Integration, masks secrets, and redirects back to allowed Vercel origin', async () => {
    const prevEnv = { ...process.env };
    process.env.ENCRYPTION_KEY = 'test-encryption-key-32-bytes-min!!';
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_REDIRECT_URI;

    try {
      let savedIntegration: any = null;
      const challenges: any[] = [];
      const prisma: any = {
        integration: {
          findUnique: jest.fn(async () => savedIntegration),
          upsert: jest.fn(async (args: any) => {
            savedIntegration = { companyId: 'c-1', provider: 'email_oauth_google', ...args.create };
            return savedIntegration;
          }),
          deleteMany: jest.fn(async () => ({ count: 0 })),
        },
        user: {
          findUnique: jest.fn(async () => ({
            id: 'u-1',
            companyId: 'c-1',
            employeeId: 'e-1',
            employee: { id: 'e-1', companyId: 'c-1', firstName: 'Hari', lastName: 'B' },
          })),
        },
        companyEmailIntegrationSettings: {
          findUnique: jest.fn(async () => ({
            companyId: 'c-1',
            autoSendEnabled: true,
            employeeCanEditCc: true,
            requireConnectedMailbox: false,
            requireOtpVerification: false,
            gmailEnabled: true,
            microsoftEnabled: true,
          })),
        },
        reportCcRecipient: { findMany: jest.fn(async () => [{ email: 'chidambaram.ms@gmail.com' }]) },
        employeeEmailConnection: { findUnique: jest.fn(async () => null), upsert: jest.fn() },
        oAuthStateChallenge: {
          create: jest.fn(async (args: any) => {
            challenges.push(args.data);
            return args.data;
          }),
        },
        emailAuditLog: { create: jest.fn() },
        $transaction: jest.fn(async (ops: any[]) => ops),
      };

      const cryptoSvc = new TokenCryptoService();
      const service = new EmailConnectionService(
        prisma,
        cryptoSvc,
        new GmailProviderAdapter(),
        new MicrosoftGraphProviderAdapter(),
      );

      const masked = await service.saveCompanyOAuthApps('c-1', 'admin-1', {
        googleClientId: 'demo-client-id.apps.googleusercontent.com',
        googleClientSecret: 'super-secret-value-xyz',
        googleRedirectUri: 'https://hrms-backend-rl2c.onrender.com/api/v1/email-integration/gmail/callback',
      });

      expect(masked.google.configured).toBe(true);
      expect(masked.google.source).toBe('COMPANY_ADMIN');
      expect(masked.google.hasClientSecret).toBe(true);
      expect(JSON.stringify(masked)).not.toContain('super-secret-value-xyz');
      expect(savedIntegration.config.encryptedClientSecret.startsWith('k1:v2:')).toBe(true);

      const auth = await service.beginOAuthConnect({
        userId: 'u-1',
        provider: 'GMAIL',
        requestOrigin: 'https://hrms.lordsandkings.co',
      });

      expect(auth.authorizationUrl).toContain('demo-client-id.apps.googleusercontent.com');
      expect(auth.authorizationUrl).toContain(
        encodeURIComponent('https://hrms-backend-rl2c.onrender.com/api/v1/email-integration/gmail/callback'),
      );
      expect(challenges[0].redirectTarget).toBe(
        'https://hrms.lordsandkings.co/#/settings/email-integration',
      );
      expect(getFrontendRedirectBase('https://workora-hrms.vercel.app')).toBe(
        'https://workora-hrms.vercel.app',
      );
      expect(getFrontendRedirectBase('https://evil.attacker.example')).not.toContain('evil.attacker');
    } finally {
      process.env = { ...prevEnv };
    }
  });

  it('allows group-wide admin to disconnect a sibling company mailbox while blocking non-group cross-company admin', async () => {
    const updatedRows: any[] = [];
    const auditLogs: any[] = [];
    const prisma: any = {
      employeeEmailConnection: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.employeeId === 'emp-sibling'
            ? {
                id: 'conn-sib',
                employeeId: 'emp-sibling',
                companyId: 'co-sibling',
                provider: 'GMAIL',
                status: 'CONNECTED',
              }
            : null,
        ),
        update: jest.fn(async ({ data }: any) => {
          updatedRows.push(data);
          return data;
        }),
      },
      user: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id === 'super-admin-1') {
            return { isSuperAdmin: true, role: { isSystem: true, name: 'Super Admin' } };
          }
          return { isSuperAdmin: false, role: { isSystem: false, name: 'HR Manager' } };
        }),
      },
      emailAuditLog: {
        create: jest.fn(async ({ data }: any) => {
          auditLogs.push(data);
          return data;
        }),
      },
      $transaction: jest.fn(async (ops: any[]) => ops),
    };

    const svc = new EmailConnectionService(
      prisma,
      new TokenCryptoService(),
      new GmailProviderAdapter(),
      new MicrosoftGraphProviderAdapter(),
    );

    await expect(
      svc.disconnectEmployeeMailbox({
        employeeId: 'emp-sibling',
        companyId: 'co-parent',
        actorId: 'local-admin-1',
        isAdminAction: true,
      }),
    ).rejects.toThrow(ForbiddenException);

    const okRes = await svc.disconnectEmployeeMailbox({
      employeeId: 'emp-sibling',
      companyId: 'co-parent',
      actorId: 'super-admin-1',
      isAdminAction: true,
      reason: 'Admin cleanup',
    });

    expect(okRes).toEqual({ disconnected: true, status: 'DISCONNECTED' });
    expect(updatedRows[0].status).toBe('DISCONNECTED');
    expect(auditLogs[0].companyId).toBe('co-sibling');
    expect(auditLogs[0].employeeId).toBe('emp-sibling');
  });
});

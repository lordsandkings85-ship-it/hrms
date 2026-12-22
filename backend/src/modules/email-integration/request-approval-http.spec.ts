import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { DecimalToNumberInterceptor } from '../../common/interceptors/decimal-to-number.interceptor';
import { buildCorsOptionsDelegate, isSameServerOrigin } from '../../common/cors/cors-config';
import { NotificationsService } from '../notifications/notifications.service';
import { RequestApprovalActionController } from './controllers/request-approval-action.controller';
import { EmailIntegrationController } from './controllers/email-integration.controller';
import { AdminEmailIntegrationController } from './controllers/admin-email-integration.controller';
import { RequestApprovalEmailService } from './services/request-approval-email.service';
import { ApprovalActionRegistryService } from './services/approval-action-registry.service';
import { ManagementReplyMailerService } from './services/management-reply-mailer.service';
import { TokenCryptoService } from './services/token-crypto.service';
import { EmailConnectionService } from './services/email-connection.service';
import { DailyReportSnapshotService } from './services/daily-report-snapshot.service';
import { EmailDeliveryQueueService } from './services/email-delivery-queue.service';
import { ResendOtpService } from './services/resend-otp.service';
import { GmailProviderAdapter } from './adapters/gmail-provider.adapter';
import { MicrosoftGraphProviderAdapter } from './adapters/microsoft-graph-provider.adapter';

describe('RequestApprovalActionController HTTP Pipeline', () => {
  const OLD_ENV = process.env;
  let app: INestApplication;
  let baseUrl: string;
  let requestApprovals: RequestApprovalEmailService;
  const sentMessages: any[] = [];
  const replyMessages: any[] = [];
  const tokenRows: any[] = [];
  const dispatchRows: any[] = [];

  beforeAll(async () => {
    process.env = {
      ...OLD_ENV,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://hrms.lordsandkings.co,https://workora-hrms.vercel.app',
      EMAIL_TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
      EMAIL_OAUTH_STATE_SECRET: 'http-e2e-hmac-secret-1234567890abcdef',
    };

    const prismaMock: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'admin-1',
          companyId: 'co-1',
          employeeId: null,
          isSuperAdmin: true,
          securityBlocked: false,
          role: { isSystem: true },
        }),
        findFirst: jest.fn().mockResolvedValue({ id: 'admin-1' }),
      },
      employeeEmailConnection: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'conn-1',
          companyId: 'co-1',
          employeeId: 'emp-1',
          provider: 'GMAIL',
          normalizedEmail: 'lak1807@gmail.com',
          status: 'CONNECTED',
          employee: {
            id: 'emp-1',
            companyId: 'co-1',
            firstName: 'Sathish',
            lastName: 'Kumar',
            employeeCode: 'LAK1807',
            department: { name: 'IT' },
            company: { name: 'Lords & Kings', displayName: 'Lords & Kings Enterprises' },
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      approvalEmailDispatch: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          const row = { id: `disp-${dispatchRows.length + 1}`, ...data };
          dispatchRows.push(row);
          return row;
        }),
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          return dispatchRows.find((d) => d.id === where.id) || null;
        }),
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          const row = dispatchRows.find((d) => d.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        }),
      },
      emailApprovalToken: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          const row = {
            id: `tok-${tokenRows.length + 1}`,
            consumedAt: null,
            invalidatedAt: null,
            ...data,
          };
          tokenRows.push(row);
          return row;
        }),
        findUnique: jest.fn().mockImplementation(async ({ where, include }) => {
          const row = tokenRows.find((t) => t.tokenHash === where.tokenHash);
          if (!row) return null;
          if (include?.dispatch) {
            const disp = dispatchRows.find((d) => d.id === row.dispatchId) || null;
            return { ...row, dispatch: disp };
          }
          return row;
        }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          let count = 0;
          for (const t of tokenRows) {
            if (where.id && typeof where.id === 'string' && t.id !== where.id) continue;
            if (where.id?.not && t.id === where.id.not) continue;
            if (where.requestType && t.requestType !== where.requestType) continue;
            if (where.requestId && t.requestId !== where.requestId) continue;
            if (where.consumedAt === null && t.consumedAt !== null) continue;
            if (where.invalidatedAt === null && t.invalidatedAt !== null) continue;
            if (where.expiresAt?.gt && !(t.expiresAt > where.expiresAt.gt)) continue;
            Object.assign(t, data);
            count++;
          }
          return { count };
        }),
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          const row = tokenRows.find((t) => t.id === where.id);
          if (row) Object.assign(row, data);
          return row;
        }),
      },
      emailAuditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn().mockImplementation(async (ops: any[]) => Promise.all(ops)),
    };

    const connectionsMock: any = {
      getValidAccessToken: jest.fn().mockResolvedValue({
        accessToken: 'tok-abc',
        email: 'lak1807@gmail.com',
        provider: 'GMAIL',
      }),
      getAdapter: jest.fn().mockReturnValue({
        sendMessage: jest.fn().mockImplementation(async (msg) => {
          sentMessages.push(msg);
          return { deliveryStage: 'SENT', providerMessageId: 'msg-123' };
        }),
      }),
      resolveEmployeeContext: jest.fn().mockResolvedValue({
        companyId: 'co-1',
        employee: { id: 'emp-1' },
      }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }])],
      controllers: [
        RequestApprovalActionController,
        EmailIntegrationController,
        AdminEmailIntegrationController,
      ],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: { create: jest.fn() } },
        { provide: EmailConnectionService, useValue: connectionsMock },
        { provide: DailyReportSnapshotService, useValue: {} },
        { provide: EmailDeliveryQueueService, useValue: {} },
        { provide: ResendOtpService, useValue: {} },
        { provide: GmailProviderAdapter, useValue: {} },
        { provide: MicrosoftGraphProviderAdapter, useValue: {} },
        TokenCryptoService,
        ApprovalActionRegistryService,
        {
          provide: ManagementReplyMailerService,
          useValue: {
            sendFromManagement: jest.fn().mockImplementation(async (input) => {
              replyMessages.push(input);
              return {
                sent: true,
                fromEmail: 'hello@lordsandkingsagro.com',
                toEmail: input.toEmail,
                transport: 'RESEND',
              };
            }),
          },
        },
        RequestApprovalEmailService,
      ],
    }).compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    const httpAdapter = app.getHttpAdapter().getInstance();
    httpAdapter.set('trust proxy', 1);
    app.use(helmet());
    app.enableCors(buildCorsOptionsDelegate());
    app.use(json({ limit: '15mb' }));
    app.use(urlencoded({ extended: true, limit: '15mb' }));
    app.setGlobalPrefix('api/v1');
    app.useGlobalInterceptors(new DecimalToNumberInterceptor());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
      }),
    );

    await app.init();
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
    requestApprovals = moduleRef.get(RequestApprovalEmailService);
  });

  afterAll(async () => {
    if (app) await app.close();
    process.env = OLD_ENV;
  });

  it('handles real GET /review and POST /confirm (form-urlencoded) for TEST_LEAVE APPROVE & REJECT', async () => {
    await requestApprovals.sendTestLeaveEmail({
      companyId: 'co-1',
      actorUserId: 'admin-1',
      employeeId: 'emp-1',
    });

    const msg1 = sentMessages[sentMessages.length - 1];
    const approveMatch = /review\?token=([^"&\s]+)/.exec(msg1.text.split('Accept Request: ')[1]);
    const rawApprove = decodeURIComponent(approveMatch![1]);

    // 1. GET review page
    const revRes = await fetch(
      `${baseUrl}/email-integration/request-actions/review?token=${encodeURIComponent(rawApprove)}`,
    );
    const revHtml = await revRes.text();
    expect(revRes.status).toBe(200);
    expect(revHtml).toContain('Confirm Request Approval');
    expect(revHtml).toContain('action="/api/v1/email-integration/request-actions/confirm"');

    // 2. POST confirm with application/x-www-form-urlencoded + same-origin browser Origin header
    // (Simulates Render browser submit even when CORS_ORIGINS only lists frontend origins)
    const bodyParams = new URLSearchParams();
    bodyParams.set('token', rawApprove);
    bodyParams.set('note', 'Approved from HTTP E2E test');

    const selfOrigin = new URL(baseUrl).origin;
    const confRes = await fetch(`${baseUrl}/email-integration/request-actions/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: selfOrigin,
      },
      body: bodyParams.toString(),
    });
    const confHtml = await confRes.text();
    expect(confRes.status).toBe(200);
    expect(confHtml).toContain('Request Approved');
    expect(confHtml).toContain('hello@lordsandkingsagro.com');
    expect(confHtml).toContain('lak1807@gmail.com');
    expect(replyMessages.length).toBe(1);
    expect(replyMessages[0].toEmail).toBe('lak1807@gmail.com');

    // 2b. Verify untrusted foreign Origin does not receive Access-Control-Allow-Origin
    const evilRes = await fetch(`${baseUrl}/email-integration/request-actions/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://evil.example.com',
      },
      body: 'token=sample-test-preview&note=bad',
    });
    expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();
    expect(evilRes.status).toBe(400);

    // 3. Re-opening GET /review shows ALREADY_PROCESSED (200)
    const revAfterRes = await fetch(
      `${baseUrl}/email-integration/request-actions/review?token=${encodeURIComponent(rawApprove)}`,
    );
    expect(revAfterRes.status).toBe(200);
    expect(await revAfterRes.text()).toContain('Request Already Processed');

    // 4. Test REJECT flow on a second TEST_LEAVE email
    await requestApprovals.sendTestLeaveEmail({
      companyId: 'co-1',
      actorUserId: 'admin-1',
      employeeId: 'emp-1',
    });
    const msg2 = sentMessages[sentMessages.length - 1];
    const rejectMatch = /review\?token=([^"&\s]+)/.exec(msg2.text.split('Reject Request: ')[1]);
    const rawReject = decodeURIComponent(rejectMatch![1]);

    const revRej = await fetch(
      `${baseUrl}/email-integration/request-actions/review?token=${encodeURIComponent(rawReject)}`,
    );
    const revRejHtml = await revRej.text();
    expect(revRej.status).toBe(200);
    expect(revRejHtml).toContain('Confirm Request Rejection');
    expect(revRejHtml).toContain('Rejection Reason (Optional)');
    expect(revRejHtml).not.toContain('required minlength');

    const rejBody = new URLSearchParams();
    rejBody.set('token', rawReject);
    rejBody.set('note', '');
    // Simulate privacy mode / sandboxed webview sending Origin: null on form POST with NO rejection reason
    const confRej = await fetch(`${baseUrl}/email-integration/request-actions/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'null',
      },
      body: rejBody.toString(),
    });
    expect(confRej.status).toBe(200);
    expect(confRej.headers.get('access-control-allow-origin')).toBeNull();
    const rejConfHtml = await confRej.text();
    expect(rejConfHtml).toContain('Request Rejected');
    expect(replyMessages.length).toBe(2);
    expect(replyMessages[1].toEmail).toBe('lak1807@gmail.com');
    expect(replyMessages[1].subject).toContain('[REJECTED]');

    expect(
      isSameServerOrigin(
        {
          headers: {
            host: 'hrms-backend-rl2c.onrender.com',
            'x-forwarded-proto': 'https',
          },
          protocol: 'http',
        } as any,
        'https://hrms-backend-rl2c.onrender.com',
      ),
    ).toBe(true);
    expect(
      isSameServerOrigin(
        {
          headers: {
            host: 'hrms-backend-rl2c.onrender.com',
            'x-forwarded-proto': 'https',
          },
          protocol: 'https',
        } as any,
        'https://evil.example.com',
      ),
    ).toBe(false);
  });
});

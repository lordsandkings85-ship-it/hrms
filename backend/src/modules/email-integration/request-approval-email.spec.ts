import { TokenCryptoService } from './services/token-crypto.service';
import { ApprovalActionRegistryService } from './services/approval-action-registry.service';
import { RequestApprovalEmailService } from './services/request-approval-email.service';
import { renderRequestApprovalEmail } from './templates/request-approval-email.template';

describe('RequestApprovalEmailService & Templates', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      EMAIL_TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
      EMAIL_OAUTH_STATE_SECRET: 'request-approval-test-hmac-secret-1234',
    };
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('escapes HTML user input and includes Accept & Reject links', () => {
    const res = renderRequestApprovalEmail(
      {
        requestType: 'LEAVE',
        requestId: 'req-1',
        title: 'Casual Leave (2026-12-23)',
        summaryLine: 'Casual Leave (2026-12-23)',
        employeeName: 'Mahendran <script>alert(1)</script>',
        employeeCode: 'LAK1801',
        department: 'Finance',
        companyName: 'Lords & Kings Agro',
        submittedAtIso: '2026-12-22T06:00:00.000Z',
        details: [
          { label: 'Leave Type', value: 'Casual Leave (Paid)' },
          { label: 'Dates', value: '2026-12-23' },
        ],
        reason: 'Family event <b>important</b>',
      },
      {
        authenticatedSender: 'lak1801@gmail.com',
        approveUrl: 'https://api.example.com/review?token=approve123',
        rejectUrl: 'https://api.example.com/review?token=reject456',
        primaryToEmail: 'hello@lordsandkingsagro.com',
      },
    );

    expect(res.html).not.toContain('<script>');
    expect(res.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.html).toContain('&lt;b&gt;important&lt;/b&gt;');
    expect(res.html).toContain('Accept Request');
    expect(res.html).toContain('Reject Request');
    expect(res.html).toContain('https://api.example.com/review?token=approve123');
    expect(res.html).toContain('https://api.example.com/review?token=reject456');
    expect(res.text).toContain('Accept Request: https://api.example.com/review?token=approve123');
  });

  it('records SKIPPED dispatch and notifies employee when mailbox is not connected', async () => {
    const createdDispatches: any[] = [];
    const createdNotifications: any[] = [];
    const prisma: any = {
      employee: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'emp-1',
          firstName: 'Mahendran',
          lastName: 'Kumar',
          employeeCode: 'LAK1801',
          department: { name: 'Finance' },
          company: { id: 'co-1', name: 'Lords & Kings', displayName: 'Lords & Kings Agro' },
        }),
      },
      employeeEmailConnection: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      approvalEmailDispatch: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => {
          const row = { id: 'disp-1', ...data };
          createdDispatches.push(row);
          return row;
        }),
      },
    };
    const connections: any = {
      resolveRecipientsForEmployee: jest.fn().mockResolvedValue({
        to: ['hello@lordsandkingsagro.com'],
        cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
        autoSendEnabled: true,
        settings: { sendRequestApprovalEmails: true },
      }),
    };
    const notifications: any = {
      create: jest.fn().mockImplementation(async (n) => {
        createdNotifications.push(n);
        return n;
      }),
    };

    const svc = new RequestApprovalEmailService(
      prisma,
      connections,
      new TokenCryptoService(),
      new ApprovalActionRegistryService(),
      notifications,
    );

    const out = await svc.enqueueApprovalRequest({
      companyId: 'co-1',
      employeeId: 'emp-1',
      requestType: 'PERMISSION',
      requestId: 'perm-1',
      title: 'Permission Request (2026-12-23, 10:00–11:00)',
      summaryLine: '2026-12-23 (10:00–11:00, 60 min)',
      details: [{ label: 'Duration', value: '60 minutes' }],
      reason: 'Personal bank visit',
    });

    expect(out?.status).toBe('SKIPPED');
    expect(createdDispatches).toHaveLength(1);
    expect(createdNotifications).toHaveLength(1);
    expect(createdNotifications[0].type).toBe('EMAIL_INTEGRATION_ACTION_REQUIRED');
  });

  it('sends from employee connected mailbox with two-step action tokens and enforces reject reason & single-use', async () => {
    const cryptoSvc = new TokenCryptoService();
    const registry = new ApprovalActionRegistryService();
    let currentStatus = 'pending';
    const approveMock = jest.fn().mockImplementation(async () => {
      currentStatus = 'approved';
      return { status: 'approved' };
    });
    const rejectMock = jest.fn().mockImplementation(async () => {
      currentStatus = 'rejected';
      return { status: 'rejected' };
    });
    registry.register('PERMISSION', {
      getSummary: jest.fn().mockImplementation(async () => ({
        requestType: 'PERMISSION',
        requestId: 'perm-99',
        companyId: 'co-1',
        employeeId: 'emp-1',
        employeeName: 'Mahendran Kumar',
        employeeCode: 'LAK1801',
        department: 'Finance',
        companyName: 'Lords & Kings Agro',
        status: currentStatus,
        title: 'Permission Request (2026-12-23)',
        summaryLine: '2026-12-23 (10:00–11:00, 60 min)',
        details: [{ label: 'Duration', value: '60 minutes' }],
        reason: 'Hospital checkup',
      })),
      approve: approveMock,
      reject: rejectMock,
    });

    const tokenRows: any[] = [];
    const dispatchRow: any = {
      id: 'disp-99',
      companyId: 'co-1',
      employeeId: 'emp-1',
      requestType: 'PERMISSION',
      requestId: 'perm-99',
      connectionId: 'conn-1',
      provider: 'GMAIL',
      authenticatedSender: 'lak1801@gmail.com',
      toRecipients: 'hello@lordsandkingsagro.com',
      ccRecipients: 'chidambaram.ms@gmail.com, mickyrocky@gmail.com',
      subject: '[Workora Permission Request] Mahendran Kumar',
      payloadSnapshot: {
        requestType: 'PERMISSION',
        requestId: 'perm-99',
        title: 'Permission Request (2026-12-23)',
        summaryLine: '2026-12-23 (10:00–11:00, 60 min)',
        employeeName: 'Mahendran Kumar',
        employeeCode: 'LAK1801',
        department: 'Finance',
        companyName: 'Lords & Kings Agro',
        submittedAtIso: new Date().toISOString(),
        details: [{ label: 'Duration', value: '60 minutes' }],
        reason: 'Hospital checkup',
      },
      status: 'PENDING',
      attemptCount: 0,
    };

    const sendMessageMock = jest.fn().mockResolvedValue({
      providerMessageId: 'gmail-msg-1',
      deliveryStage: 'SENT',
    });

    const prisma: any = {
      approvalEmailDispatch: {
        updateMany: jest.fn().mockImplementation(async () => {
          dispatchRow.status = 'PROCESSING';
          dispatchRow.attemptCount += 1;
          return { count: 1 };
        }),
        findUnique: jest.fn().mockResolvedValue(dispatchRow),
        update: jest.fn().mockImplementation(async ({ data }) => {
          Object.assign(dispatchRow, data);
          return dispatchRow;
        }),
      },
      emailApprovalToken: {
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          let count = 0;
          for (const t of tokenRows) {
            if (where.id && t.id !== where.id) continue;
            if (where.id?.not && t.id === where.id.not) continue;
            if (where.dispatchId && t.dispatchId !== where.dispatchId) continue;
            if (where.requestId && t.requestId !== where.requestId) continue;
            if (where.consumedAt === null && t.consumedAt !== null) continue;
            if (where.invalidatedAt === null && t.invalidatedAt !== null) continue;
            Object.assign(t, data);
            count++;
          }
          return { count };
        }),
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
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          const found = tokenRows.find((t) => t.tokenHash === where.tokenHash);
          return found ? { ...found, dispatch: dispatchRow } : null;
        }),
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          const found = tokenRows.find((t) => t.id === where.id);
          if (found) Object.assign(found, data);
          return found;
        }),
      },
      employeeEmailConnection: {
        update: jest.fn().mockResolvedValue({}),
      },
      emailAuditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'approver-admin-user' }),
      },
      $transaction: jest.fn().mockImplementation(async (ops: any[]) => Promise.all(ops)),
    };

    const connections: any = {
      getValidAccessToken: jest.fn().mockResolvedValue({
        accessToken: 'tok',
        email: 'lak1801@gmail.com',
        provider: 'GMAIL',
      }),
      getAdapter: jest.fn().mockReturnValue({ sendMessage: sendMessageMock }),
    };

    const svc = new RequestApprovalEmailService(prisma, connections, cryptoSvc, registry);
    await svc.processDispatchJob('disp-99');

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const sentArgs = sendMessageMock.mock.calls[0][0];
    expect(sentArgs.authenticatedFrom).toBe('lak1801@gmail.com');
    expect(sentArgs.to).toEqual(['hello@lordsandkingsagro.com']);
    expect(sentArgs.cc).toEqual(['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com']);

    const approveMatch = /review\?token=([^"&\s]+)/.exec(sentArgs.text.split('Accept Request: ')[1]);
    const rejectMatch = /review\?token=([^"&\s]+)/.exec(sentArgs.text.split('Reject Request: ')[1]);
    expect(approveMatch?.[1]).toBeTruthy();
    expect(rejectMatch?.[1]).toBeTruthy();

    const rawApprove = decodeURIComponent(approveMatch![1]);
    const rawReject = decodeURIComponent(rejectMatch![1]);

    // 1. GET review MUST NOT mutate request state
    const reviewRes = await svc.reviewActionToken(rawApprove);
    expect(reviewRes.state).toBe('VALID');
    expect(reviewRes.action).toBe('APPROVE');
    expect(approveMock).not.toHaveBeenCalled();

    // 2. REJECT without reason is refused before consuming token
    const missingReason = await svc.confirmActionToken(rawReject, '');
    expect(missingReason.ok).toBe(false);
    expect(rejectMock).not.toHaveBeenCalled();

    // 3. Confirm APPROVE triggers domain service & invalidates sibling REJECT token
    const confirmApprove = await svc.confirmActionToken(rawApprove, 'Approved via mail');
    expect(confirmApprove.ok).toBe(true);
    expect(approveMock).toHaveBeenCalledWith('perm-99', 'co-1', 'approver-admin-user', 'Approved via mail');

    // 4. Replay of APPROVE or sibling REJECT reports already processed without double-executing
    const replay = await svc.confirmActionToken(rawReject, 'Late reject');
    expect(replay.ok).toBe(false);
    expect(replay.alreadyProcessed).toBe(true);
    expect(rejectMock).not.toHaveBeenCalled();
  });

  it('sends [TEST] Leave email strictly to hello@lordsandkingsagro.com with zero CC recipients and working Accept/Reject tokens', async () => {
    const sendMessageMock = jest.fn().mockResolvedValue({
      providerMessageId: 'test-leave-msg-1',
      deliveryStage: 'SENT',
    });
    const tokenRows: any[] = [];
    let dispatchRow: any = null;
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ isSuperAdmin: false, role: { isSystem: false, name: 'Admin' } }),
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
            firstName: 'SathishKumar',
            lastName: 'S',
            employeeCode: 'LAK1807',
            department: { name: 'Engineering' },
            company: { name: 'Lords & Kings', displayName: 'Lords & Kings Group' },
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      approvalEmailDispatch: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          dispatchRow = { id: 'disp-test-1', ...data };
          return dispatchRow;
        }),
        findUnique: jest.fn().mockImplementation(async ({ where }) =>
          dispatchRow && dispatchRow.id === where.id ? dispatchRow : null,
        ),
        update: jest.fn().mockImplementation(async ({ data }) => {
          Object.assign(dispatchRow, data);
          return dispatchRow;
        }),
      },
      emailApprovalToken: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          const row = { id: `tok-${tokenRows.length + 1}`, consumedAt: null, invalidatedAt: null, ...data };
          tokenRows.push(row);
          return row;
        }),
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          const found = tokenRows.find((t) => t.tokenHash === where.tokenHash);
          return found ? { ...found, dispatch: dispatchRow } : null;
        }),
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          let count = 0;
          for (const t of tokenRows) {
            if (where.id && typeof where.id === 'string' && t.id !== where.id) continue;
            if (where.id?.not && t.id === where.id.not) continue;
            if (where.requestId && t.requestId !== where.requestId) continue;
            if (where.consumedAt === null && t.consumedAt !== null) continue;
            if (where.invalidatedAt === null && t.invalidatedAt !== null) continue;
            Object.assign(t, data);
            count++;
          }
          return { count };
        }),
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          const found = tokenRows.find((t) => t.id === where.id);
          if (found) Object.assign(found, data);
          return found;
        }),
      },
      emailAuditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn().mockImplementation(async (ops: any[]) => Promise.all(ops)),
    };
    const connections: any = {
      getValidAccessToken: jest.fn().mockResolvedValue({
        accessToken: 'tok',
        email: 'lak1807@gmail.com',
        provider: 'GMAIL',
      }),
      getAdapter: jest.fn().mockReturnValue({ sendMessage: sendMessageMock }),
    };

    const svc = new RequestApprovalEmailService(
      prisma,
      connections,
      new TokenCryptoService(),
      new ApprovalActionRegistryService(),
    );
    svc.onModuleInit();

    const out = await svc.sendTestLeaveEmail({
      companyId: 'co-1',
      actorUserId: 'admin-1',
    });

    expect(out.ok).toBe(true);
    expect(out.to).toEqual(['hello@lordsandkingsagro.com']);
    expect(out.cc).toEqual([]);
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const sent = sendMessageMock.mock.calls[0][0];
    expect(sent.to).toEqual(['hello@lordsandkingsagro.com']);
    expect(sent.cc).toEqual([]);

    const approveMatch = /review\?token=([^"&\s]+)/.exec(sent.text.split('Accept Request: ')[1]);
    expect(approveMatch?.[1]).toBeTruthy();
    const rawApprove = decodeURIComponent(approveMatch![1]);

    const review = await svc.reviewActionToken(rawApprove);
    expect(review.state).toBe('VALID');
    expect(review.action).toBe('APPROVE');

    const confirm = await svc.confirmActionToken(rawApprove, 'Test approve OK');
    expect(confirm.ok).toBe(true);
    expect(confirm.summary?.status).toBe('approved');
  });
});

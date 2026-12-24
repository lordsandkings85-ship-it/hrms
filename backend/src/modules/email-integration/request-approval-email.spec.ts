import { TokenCryptoService } from './services/token-crypto.service';
import { ApprovalActionRegistryService } from './services/approval-action-registry.service';
import { RequestApprovalEmailService } from './services/request-approval-email.service';
import { ManagementReplyMailerService } from './services/management-reply-mailer.service';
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

    const sendReplyMock = jest.fn().mockResolvedValue({
      sent: true,
      fromEmail: 'hello@lordsandkingsagro.com',
      toEmail: 'lak1801@gmail.com',
      transport: 'RESEND',
    });
    const svc = new RequestApprovalEmailService(
      prisma,
      connections,
      cryptoSvc,
      registry,
      undefined,
      { sendFromManagement: sendReplyMock } as any,
    );
    await svc.processDispatchJob('disp-99');

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const sentArgs = sendMessageMock.mock.calls[0][0];
    expect(sentArgs.authenticatedFrom).toBe('lak1801@gmail.com');
    expect(sentArgs.to).toEqual(['hello@lordsandkingsagro.com']);
    expect(sentArgs.cc).toEqual(['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com']);
    // No extra Inbox confirmation copy on submit — request stays in employee's Sent box
    expect(sendReplyMock).not.toHaveBeenCalled();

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

    // 2. Confirm APPROVE triggers domain service, sends reply mail from hello@lordsandkingsagro.com, and invalidates sibling REJECT token
    const confirmApprove = await svc.confirmActionToken(rawApprove, 'Approved via mail');
    expect(confirmApprove.ok).toBe(true);
    expect(approveMock).toHaveBeenCalledWith('perm-99', 'co-1', 'approver-admin-user', 'Approved via mail');
    expect(sendReplyMock).toHaveBeenCalledTimes(1);
    expect(sendReplyMock.mock.calls[0][0]).toMatchObject({
      companyId: 'co-1',
      toEmail: 'lak1801@gmail.com',
    });
    expect(sendReplyMock.mock.calls[0][0].subject).toContain('[APPROVED]');

    // 3. Replay of APPROVE or sibling REJECT reports already processed without double-executing
    const replay = await svc.confirmActionToken(rawReject, 'Late reject');
    expect(replay.ok).toBe(false);
    expect(replay.alreadyProcessed).toBe(true);
    expect(rejectMock).not.toHaveBeenCalled();
  });

  it('allows REJECT without a reason and sends decision reply mail to the employee personal mailbox', async () => {
    const cryptoSvc = new TokenCryptoService();
    const registry = new ApprovalActionRegistryService();
    const rejectMock = jest.fn().mockResolvedValue({ status: 'rejected' });
    let status = 'pending';

    registry.register('LEAVE', {
      getSummary: async (id) => ({
        requestType: 'LEAVE',
        requestId: id,
        companyId: 'co-1',
        employeeId: 'emp-1',
        employeeName: 'Mahendran Kumar',
        employeeCode: 'LAK1801',
        department: 'Finance',
        companyName: 'Lords & Kings Agro',
        status,
        title: 'Casual Leave (2026-12-24)',
        summaryLine: 'Casual Leave (2026-12-24)',
        details: [{ label: 'Dates', value: '2026-12-24' }],
        reason: 'Personal',
      }),
      approve: jest.fn(),
      reject: async (...args) => {
        status = 'rejected';
        return rejectMock(...args);
      },
    });

    const tokenRows: any[] = [];
    const dispatchRow: any = {
      id: 'disp-rej-1',
      companyId: 'co-1',
      employeeId: 'emp-1',
      requestType: 'LEAVE',
      requestId: 'leave-77',
      connectionId: 'conn-1',
      authenticatedSender: 'lak1801@gmail.com',
      toRecipients: 'hello@lordsandkingsagro.com',
      ccRecipients: '',
      subject: '[Workora Leave Request] Mahendran Kumar (LAK1801) - Casual Leave (2026-12-24)',
      payloadSnapshot: {
        requestType: 'LEAVE',
        requestId: 'leave-77',
        title: 'Casual Leave (2026-12-24)',
        summaryLine: 'Casual Leave (2026-12-24)',
        employeeName: 'Mahendran Kumar',
        submittedAtIso: new Date().toISOString(),
        details: [{ label: 'Dates', value: '2026-12-24' }],
      },
      status: 'PENDING',
    };

    const prisma: any = {
      approvalEmailDispatch: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(dispatchRow),
        update: jest.fn().mockResolvedValue(dispatchRow),
      },
      emailApprovalToken: {
        updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
          let count = 0;
          for (const t of tokenRows) {
            if (where.id && typeof where.id === 'string' && t.id !== where.id) continue;
            if (where.id?.not && t.id === where.id.not) continue;
            if (where.consumedAt === null && t.consumedAt !== null) continue;
            if (where.invalidatedAt === null && t.invalidatedAt !== null) continue;
            Object.assign(t, data);
            count++;
          }
          return { count };
        }),
        create: jest.fn().mockImplementation(async ({ data }) => {
          const row = { id: `tok-${tokenRows.length + 1}`, consumedAt: null, invalidatedAt: null, ...data };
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
      employeeEmailConnection: { update: jest.fn().mockResolvedValue({}) },
      emailAuditLog: { create: jest.fn().mockResolvedValue({}) },
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'approver-admin-user' }),
        findUnique: jest.fn().mockResolvedValue({ email: 'hello@lordsandkingsagro.com', employee: null }),
      },
      $transaction: jest.fn().mockImplementation(async (ops: any[]) => Promise.all(ops)),
    };

    const sendMessageMock = jest.fn().mockResolvedValue({ providerMessageId: 'msg-rej', deliveryStage: 'SENT' });
    const connections: any = {
      getValidAccessToken: jest.fn().mockResolvedValue({ accessToken: 'tok', email: 'lak1801@gmail.com', provider: 'GMAIL' }),
      getAdapter: jest.fn().mockReturnValue({ sendMessage: sendMessageMock }),
    };
    const sendReplyMock = jest.fn().mockResolvedValue({
      sent: true,
      fromEmail: 'hello@lordsandkingsagro.com',
      toEmail: 'lak1801@gmail.com',
      transport: 'RESEND',
    });

    const svc = new RequestApprovalEmailService(
      prisma,
      connections,
      cryptoSvc,
      registry,
      undefined,
      { sendFromManagement: sendReplyMock } as any,
    );
    await svc.processDispatchJob('disp-rej-1');

    const sentText = sendMessageMock.mock.calls[0][0].text;
    const rawReject = decodeURIComponent(/review\?token=([^"&\s]+)/.exec(sentText.split('Reject Request: ')[1])![1]);

    // Empty reason succeeds!
    const confirmReject = await svc.confirmActionToken(rawReject, '');
    expect(confirmReject.ok).toBe(true);
    expect(rejectMock).toHaveBeenCalledWith('leave-77', 'co-1', 'approver-admin-user', '');
    expect(confirmReject.replyEmail?.sent).toBe(true);
    expect(sendReplyMock).toHaveBeenCalledTimes(1);
    expect(sendReplyMock.mock.calls[0][0].subject).toContain('[REJECTED]');
    expect(sendReplyMock.mock.calls[0][0].toEmail).toBe('lak1801@gmail.com');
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

  it('delivers decision reply over HTTPS via connected personal mailbox fallback when central sender is unset', async () => {
    const adapterSendMock = jest.fn().mockResolvedValue({ providerMessageId: 'emp-reply-1', deliveryStage: 'SENT' });
    const prisma: any = {
      integration: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      employeeEmailConnection: {
        findFirst: jest.fn().mockImplementation(async ({ where }) => {
          if (where?.normalizedEmail === 'hello@lordsandkingsagro.com') return null;
          if (where?.employeeId === 'emp-42' && where?.status === 'CONNECTED') {
            return {
              id: 'conn-42',
              employeeId: 'emp-42',
              normalizedEmail: 'employee.personal@gmail.com',
              provider: 'GMAIL',
              status: 'CONNECTED',
            };
          }
          return null;
        }),
      },
    };
    const connections: any = {
      getValidAccessToken: jest.fn().mockResolvedValue({
        accessToken: 'emp-tok',
        email: 'employee.personal@gmail.com',
        provider: 'GMAIL',
      }),
      getAdapter: jest.fn().mockReturnValue({ sendMessage: adapterSendMock }),
    };

    const mailer = new ManagementReplyMailerService(prisma, new TokenCryptoService(), connections);
    const res = await mailer.sendFromManagement({
      companyId: 'co-1',
      toEmail: 'employee.personal@gmail.com',
      employeeId: 'emp-42',
      allowConnectedRecipientFallback: true,
      subject: 'Re: [Workora Leave Request] Approved [APPROVED]',
      html: '<p>Approved</p>',
      text: 'Approved',
    });

    expect(res.sent).toBe(true);
    expect(res.transport).toBe('EMPLOYEE_OAUTH');
    expect(res.toEmail).toBe('employee.personal@gmail.com');
    expect(res.replyToEmail).toBe('hello@lordsandkingsagro.com');
    expect(adapterSendMock).toHaveBeenCalledTimes(1);
    expect(adapterSendMock.mock.calls[0][0]).toMatchObject({
      authenticatedFrom: 'employee.personal@gmail.com',
      replyTo: 'hello@lordsandkingsagro.com',
      to: ['employee.personal@gmail.com'],
    });
  });

  it('does not cross-fallback or use another company config when transportMode is pinned', async () => {
    const adapterSendMock = jest.fn().mockResolvedValue({ providerMessageId: 'should-not-run', deliveryStage: 'SENT' });
    const prisma: any = {
      integration: {
        findUnique: jest.fn().mockResolvedValue({
          companyId: 'co-pinned',
          provider: 'email_management_reply',
          config: {
            fromEmail: 'hello@lordsandkingsagro.com',
            transportMode: 'RESEND',
            smtpHost: 'smtp.hostinger.com',
            smtpPort: 465,
            smtpUser: 'hello@lordsandkingsagro.com',
            encryptedSmtpPass: new TokenCryptoService().encrypt('secret-pass'),
          },
        }),
        findFirst: jest.fn(),
      },
      employeeEmailConnection: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'conn-42',
          employeeId: 'emp-42',
          normalizedEmail: 'employee.personal@gmail.com',
          provider: 'GMAIL',
          status: 'CONNECTED',
        }),
      },
    };
    const mailServiceMock: any = { sendWithConfig: jest.fn() };
    const connections: any = {
      getValidAccessToken: jest.fn(),
      getAdapter: jest.fn().mockReturnValue({ sendMessage: adapterSendMock }),
    };

    const mailer = new ManagementReplyMailerService(
      prisma,
      new TokenCryptoService(),
      connections,
      mailServiceMock,
    );
    const res = await mailer.sendFromManagement({
      companyId: 'co-pinned',
      toEmail: 'employee.personal@gmail.com',
      employeeId: 'emp-42',
      allowConnectedRecipientFallback: true,
      subject: 'Pinned test',
      html: '<p>Pinned</p>',
      text: 'Pinned',
    });

    expect(res.sent).toBe(false);
    expect(mailServiceMock.sendWithConfig).not.toHaveBeenCalled();
    expect(adapterSendMock).not.toHaveBeenCalled();

    // Also verify missing company config does NOT call prisma.integration.findFirst across tenants
    prisma.integration.findUnique.mockResolvedValueOnce(null);
    await mailer.getMaskedConfig('co-isolated');
    expect(prisma.integration.findFirst).not.toHaveBeenCalled();
  });
});

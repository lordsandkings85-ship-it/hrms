import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { EmployeeMailService } from './employee-mail.service';
import {
  DailyWorkReportMailerService,
  DEFAULT_DAILY_REPORT_CC,
  DEFAULT_DAILY_REPORT_TO,
} from './daily-work-report-mailer.service';

jest.mock('../../../utils/crypto.util', () => ({
  encrypt: jest.fn((v: string) => `enc:${v}`),
  decrypt: jest.fn((v: string) => v.replace(/^enc:/, '')),
}));

jest.mock('../../../utils/group-access.util', () => ({
  isGroupWideUser: jest.fn(async () => false),
  getGroupParentCompanyIds: jest.fn(async () => []),
  holidayCompanyFilter: jest.fn(async (companyId: string) => companyId),
}));

describe('EmployeeMailService', () => {
  function buildService() {
    const prisma: any = {
      user: {
        findUnique: jest.fn(async () => ({
          employeeId: 'e-1',
          companyId: 'c-1',
          employee: {
            id: 'e-1',
            companyId: 'c-1',
            firstName: 'Hari',
            lastName: 'Balaji',
            email: 'hari@work.com',
            contactInfo: { currentPersonalEmail: '' },
          },
        })),
      },
      integration: {
        findUnique: jest.fn(async () => null),
      },
      employeeContactInfo: {
        upsert: jest.fn(async () => ({})),
      },
      employeeMailConfig: {
        findUnique: jest.fn(async () => null),
        upsert: jest.fn(async (args: any) => ({
          isConnected: true,
          ...args.create,
        })),
        update: jest.fn(async () => ({})),
        updateMany: jest.fn(async () => ({ count: 1 })),
        deleteMany: jest.fn(async () => ({ count: 1 })),
      },
    };
    const mail: any = {
      verifyConfig: jest.fn(async () => true),
      sendWithConfig: jest.fn(async () => ({ messageId: 'msg-1' })),
    };
    return { service: new EmployeeMailService(prisma, mail), prisma, mail };
  }

  it('connects personal mail after SMTP verification, stores encrypted password, and returns defaults', async () => {
    const { service, prisma, mail } = buildService();
    const res = await service.connectMyMail('u-1', {
      provider: 'gmail',
      email: 'hari.personal@gmail.com',
      password: 'abcd efgh ijkl mnop',
    });

    expect(mail.verifyConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        user: 'hari.personal@gmail.com',
        pass: 'abcdefghijklmnop',
      }),
    );
    expect(prisma.employeeMailConfig.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          smtpPassEncrypted: 'enc:abcdefghijklmnop',
        }),
      }),
    );
    expect(res.isConnected).toBe(true);
    expect(res.hasPassword).toBe(true);
    expect((res as any).smtpPassEncrypted).toBeUndefined();
    expect(res.defaults).toEqual({
      to: DEFAULT_DAILY_REPORT_TO,
      cc: DEFAULT_DAILY_REPORT_CC,
    });
  });

  it('rejects invalid email addresses', async () => {
    const { service } = buildService();
    await expect(
      service.connectMyMail('u-1', { provider: 'gmail', email: 'not-an-email', password: 'secret' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('sends a test email using connected credentials', async () => {
    const { service, prisma, mail } = buildService();
    prisma.employeeMailConfig.findUnique = jest.fn(async () => ({
      isConnected: true,
      provider: 'gmail',
      email: 'hari.personal@gmail.com',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpSecure: true,
      smtpPassEncrypted: 'enc:apppass',
    }));

    const res = await service.sendTestMail('u-1');
    expect(mail.sendWithConfig).toHaveBeenCalledWith(
      expect.objectContaining({ user: 'hari.personal@gmail.com', pass: 'apppass' }),
      expect.objectContaining({
        to: 'hari.personal@gmail.com',
        from: expect.stringContaining('hari.personal@gmail.com'),
      }),
    );
    expect(res.sent).toBe(true);
  });
});

describe('DailyWorkReportMailerService', () => {
  function buildMailer(overrides: { mailCfg?: any; integration?: any; sendError?: Error } = {}) {
    const reportRow = {
      id: 'rep-1',
      companyId: 'c-1',
      employeeId: 'e-1',
      date: new Date('2026-12-14T00:00:00.000Z'),
      content: 'Built the SMTP report auto-mailer and tested checkout integration.',
      status: 'submitted',
      company: { id: 'c-1', name: 'Lords & Kings Agro', displayName: null, timezone: 'Asia/Kolkata' },
      employee: {
        id: 'e-1',
        firstName: 'Hari',
        lastName: 'Balaji',
        employeeCode: 'LAK1803',
        email: 'hari@work.com',
        department: { name: 'Engineering' },
        designation: { title: 'Developer' },
        contactInfo: { currentPersonalEmail: 'hari.personal@gmail.com' },
        mailConfig: overrides.mailCfg ?? {
          isConnected: true,
          email: 'hari.personal@gmail.com',
          smtpHost: 'smtp.gmail.com',
          smtpPort: 465,
          smtpSecure: true,
          smtpPassEncrypted: 'enc:secretpass',
        },
      },
      attendanceLog: {
        id: 'log-1',
        checkIn: new Date('2026-12-14T04:00:00.000Z'),
        checkOut: new Date('2026-12-14T13:30:00.000Z'),
        workedMinutes: 570,
        extraMinutes: 30,
        checkoutType: 'NORMAL',
        noWorkReason: null,
      },
    };

    const prisma: any = {
      integration: {
        findUnique: jest.fn(async () => overrides.integration ?? null),
      },
      dailyWorkReport: {
        findUnique: jest.fn(async () => reportRow),
        update: jest.fn(async (args: any) => ({ ...reportRow, ...args.data })),
      },
      employeeMailConfig: {
        update: jest.fn(async () => ({})),
      },
      user: {
        findUnique: jest.fn(async () => ({ employeeId: 'e-1', isSuperAdmin: false, role: { permissions: [] } })),
      },
    };

    const mail: any = {
      isConfigured: jest.fn(() => false),
      sendWithConfig: jest.fn(async () => {
        if (overrides.sendError) throw overrides.sendError;
        return { messageId: 'm-1' };
      }),
      send: jest.fn(async () => ({ messageId: 'm-sys' })),
    };

    return { mailer: new DailyWorkReportMailerService(prisma, mail), prisma, mail };
  }

  it('emails daily report from connected personal mail to default To and Cc recipients', async () => {
    const { mailer, mail, prisma } = buildMailer();
    const res = await mailer.sendForReport('rep-1');

    expect(res.status).toBe('SENT');
    expect(mail.sendWithConfig).toHaveBeenCalledWith(
      expect.objectContaining({ user: 'hari.personal@gmail.com', pass: 'secretpass' }),
      expect.objectContaining({
        to: 'hello@lordsandkingsagro.com',
        cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
        from: '"Hari Balaji" <hari.personal@gmail.com>',
      }),
    );
    expect(prisma.dailyWorkReport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          emailStatus: 'SENT',
          emailSentFrom: 'hari.personal@gmail.com',
          emailError: null,
        }),
      }),
    );
  });

  it('records FAILED status without throwing during auto-send when SMTP fails', async () => {
    const { mailer, prisma } = buildMailer({ sendError: new Error('Invalid credentials') });
    const res = await mailer.sendForReport('rep-1');

    expect(res).toEqual({ status: 'FAILED', error: 'Invalid credentials' });
    expect(prisma.dailyWorkReport.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          emailStatus: 'FAILED',
          emailError: 'Invalid credentials',
        }),
      }),
    );
  });

  it('blocks resend from another non-admin employee', async () => {
    const { mailer, prisma } = buildMailer();
    prisma.user.findUnique = jest.fn(async () => ({
      employeeId: 'e-other',
      isSuperAdmin: false,
      role: { permissions: [] },
    }));
    await expect(mailer.resendForUser('c-1', 'rep-1', 'u-other')).rejects.toThrow(ForbiddenException);
  });
});

describe('AttendanceService.checkOut auto-mail trigger', () => {
  it('triggers dailyReportMailer after checkout transaction and ignores mailer errors', async () => {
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
      dailyWorkReport: { upsert: jest.fn((args: any) => ({ id: 'rep-99', ...args.create })) },
      $transaction: jest.fn(async () => [{ id: 'log-1' }, { id: 'rep-99' }]),
    };
    const notifications: any = { create: jest.fn(async () => ({})) };
    const dailyReportMailer: any = {
      sendForReport: jest.fn(async () => {
        throw new Error('SMTP unreachable');
      }),
    };

    const service = new AttendanceService(prisma, notifications, dailyReportMailer);
    const res = await service.checkOut('c-1', 'log-1', 'u-1', {
      reportContent: 'Finished checkout SMTP workflow.',
    });

    expect(res).toEqual([{ id: 'log-1' }, { id: 'rep-99' }]);
    expect(dailyReportMailer.sendForReport).toHaveBeenCalledWith('rep-99', undefined);
  });

  it('passes cc override during checkout when employee edits CC', async () => {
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
      dailyWorkReport: { upsert: jest.fn((args: any) => ({ id: 'rep-100', ...args.create })) },
      $transaction: jest.fn(async () => [{ id: 'log-1' }, { id: 'rep-100' }]),
    };
    const notifications: any = { create: jest.fn(async () => ({})) };
    const dailyReportMailer: any = { sendForReport: jest.fn(async () => ({ status: 'SENT' })) };

    const service = new AttendanceService(prisma, notifications, dailyReportMailer);
    await service.checkOut('c-1', 'log-1', 'u-1', {
      reportContent: 'Submitted with edited CC.',
      cc: 'lead@lordsandkingsagro.com, mickyrocky@gmail.com',
    });

    expect(dailyReportMailer.sendForReport).toHaveBeenCalledWith('rep-100', {
      ccOverride: 'lead@lordsandkingsagro.com, mickyrocky@gmail.com',
    });
  });

  it('rejects invalid CC emails on checkout before saving', async () => {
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
      },
      user: { findUnique: jest.fn(async () => ({ employeeId: 'e-1' })) },
      shiftAssignment: { findFirst: jest.fn(async () => null) },
      attendancePolicy: { findMany: jest.fn(async () => []) },
    };
    const service = new AttendanceService(prisma, { create: jest.fn() } as any);
    await expect(
      service.checkOut('c-1', 'log-1', 'u-1', {
        reportContent: 'Valid report text.',
        cc: 'bad-email',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('Editable CC in EmployeeMailService & DailyWorkReportMailerService', () => {
  it('updates custom CC without requiring password re-entry', async () => {
    const prisma: any = {
      user: {
        findUnique: jest.fn(async () => ({
          employeeId: 'e-1',
          companyId: 'c-1',
          employee: { id: 'e-1', companyId: 'c-1', contactInfo: null },
        })),
      },
      integration: { findUnique: jest.fn(async () => null) },
      employeeMailConfig: {
        findUnique: jest.fn(async () => ({
          id: 'mc-1',
          isConnected: true,
          provider: 'gmail',
          email: 'emp@gmail.com',
          smtpHost: 'smtp.gmail.com',
          smtpPort: 465,
          smtpSecure: true,
          smtpPassEncrypted: 'enc:secret',
          customCc: null,
        })),
        update: jest.fn(async (args: any) => ({
          id: 'mc-1',
          isConnected: true,
          provider: 'gmail',
          email: 'emp@gmail.com',
          smtpHost: 'smtp.gmail.com',
          smtpPort: 465,
          smtpSecure: true,
          smtpPassEncrypted: 'enc:secret',
          customCc: args.data.customCc,
        })),
      },
    };
    const svc = new EmployeeMailService(prisma, {} as any);
    const updated = await svc.updateMyCc('u-1', 'custom1@test.com, custom2@test.com');
    expect(updated.customCc).toBe('custom1@test.com, custom2@test.com');
    expect(updated.effectiveCc).toEqual(['custom1@test.com', 'custom2@test.com']);
  });
});

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DailyWorkReportsService } from './daily-work-reports.service';
import { isGroupWideUser } from '../../../utils/group-access.util';

jest.mock('../../../utils/group-access.util', () => ({
  ...jest.requireActual('../../../utils/group-access.util'),
  isGroupWideUser: jest.fn(async () => false),
}));

describe('DailyWorkReportsService', () => {
  const buildService = () => {
    const prisma: any = {
      employee: { findFirst: jest.fn(async () => ({ id: 'e-1', companyId: 'c-1' })) },
      user: { findUnique: jest.fn(async () => ({ employeeId: 'e-1' })) },
      attendanceLog: {
        findUnique: jest.fn(async () => ({ id: 'log-1', employeeId: 'e-1', date: new Date('2026-12-09T00:00:00Z') })),
        findFirst: jest.fn(async () => ({ id: 'log-1' })),
      },
      dailyWorkReport: {
        upsert: jest.fn(async (args: any) => ({ id: 'rep-1', ...args.create })),
        findMany: jest.fn(async () => []),
      },
    };
    return { service: new DailyWorkReportsService(prisma), prisma };
  };

  beforeEach(() => {
    (isGroupWideUser as jest.Mock).mockResolvedValue(false);
  });

  it('rejects empty work report content', async () => {
    const { service } = buildService();
    await expect(service.upsert('c-1', 'e-1', { content: '  ' }, 'u-1')).rejects.toThrow(BadRequestException);
  });

  it('prevents submitting a work report for another employee', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ employeeId: 'e-other' });
    await expect(
      service.upsert('c-1', 'e-1', { content: 'Completed payroll tasks' }, 'u-1'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('upserts a single report per employee and date linked to attendanceLog', async () => {
    const { service, prisma } = buildService();
    const res = await service.upsert(
      'c-1',
      'e-1',
      { content: 'Reviewed attendance reports', attendanceLogId: 'log-1' },
      'u-1',
    );
    expect(res.employeeId).toBe('e-1');
    expect(prisma.dailyWorkReport.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: 'submitted', attendanceLogId: 'log-1' }),
        update: expect.objectContaining({ status: 'amended', attendanceLogId: 'log-1' }),
      }),
    );
  });

  it('scopes company listing and applies checkoutType filter', async () => {
    const { service, prisma } = buildService();
    await service.listForCompany('c-1', { checkoutType: 'NO_WORK', search: 'Ravi' }, 'u-admin');
    expect(prisma.dailyWorkReport.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: 'c-1',
          attendanceLog: { checkoutType: 'NO_WORK' },
        }),
      }),
    );
  });
});

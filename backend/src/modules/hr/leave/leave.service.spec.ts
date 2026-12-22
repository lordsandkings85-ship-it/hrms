import { BadRequestException, NotFoundException } from '@nestjs/common';
import { LeaveService } from './leave.service';
import { isGroupWideUser } from '../../../utils/group-access.util';

jest.mock('../../../utils/group-access.util', () => ({
  ...jest.requireActual('../../../utils/group-access.util'),
  isGroupWideUser: jest.fn(async () => false),
}));

function buildService() {
  const prisma: any = {
    employee: {
      findFirst: jest.fn(async () => ({ id: 'e-1', companyId: 'c-1' })),
    },
    leaveType: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null) },
  };
  const notifications: any = {
    notifyApprover: jest.fn(async () => {}),
    notifyEmployee: jest.fn(async () => {}),
  };
  return new LeaveService(prisma, notifications);
}

describe('LeaveService.apply — date validation', () => {
  it('rejects a half-day request that spans more than one date', async () => {
    const service = buildService();
    await expect(
      service.apply('c-1', 'e-1', 'lt-1', '2026-09-01', '2026-09-03', true),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an end date before the start date', async () => {
    const service = buildService();
    await expect(
      service.apply('c-1', 'e-1', 'lt-1', '2026-09-05', '2026-09-01', false),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid date string', async () => {
    const service = buildService();
    await expect(
      service.apply('c-1', 'e-1', 'lt-1', 'not-a-date', '2026-09-01', false),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('still rejects an unknown employee', async () => {
    const service = buildService();
    (service as any).prisma.employee.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.apply('c-1', 'missing', 'lt-1', '2026-09-01', '2026-09-01', false),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('LeaveService.approve — existing attendance logs & company scope', () => {
  it('converts auto-marked absent logs to on_leave, preserves existing punch logs, and avoids P2002 duplicates', async () => {
    (isGroupWideUser as jest.Mock).mockResolvedValueOnce(true);
    const updatedLogs: any[] = [];
    const createdBatches: any[] = [];
    const createdTxRecords: any[] = [];

    const day1 = new Date('2026-11-17T00:00:00.000Z');
    const day2 = new Date('2026-11-18T00:00:00.000Z');
    const day3 = new Date('2026-11-19T00:00:00.000Z');

    const tx: any = {
      leaveBalance: { upsert: jest.fn().mockResolvedValue({}) },
      leaveRequest: { update: jest.fn().mockResolvedValue({ id: 'lr-1', status: 'approved' }) },
      leaveTransaction: {
        create: jest.fn().mockImplementation(async ({ data }) => {
          createdTxRecords.push(data);
          return data;
        }),
      },
      attendanceLog: {
        findUnique: jest.fn().mockImplementation(async ({ where }) => {
          const iso = where.employeeId_date.date.toISOString();
          if (iso === day1.toISOString()) {
            return { id: 'log-absent', status: 'absent', checkIn: null };
          }
          if (iso === day2.toISOString()) {
            return { id: 'log-present', status: 'present', checkIn: new Date('2026-11-18T05:00:00.000Z') };
          }
          return null;
        }),
        update: jest.fn().mockImplementation(async (args) => {
          updatedLogs.push(args);
          return {};
        }),
        createMany: jest.fn().mockImplementation(async (args) => {
          createdBatches.push(args);
          return { count: args.data.length };
        }),
      },
    };

    const prisma: any = {
      leaveRequest: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'lr-1',
          employeeId: 'emp-1',
          leaveTypeId: 'lt-1',
          startDate: day1,
          endDate: day3,
          isHalfDay: false,
          status: 'pending',
          employee: { id: 'emp-1', companyId: 'emp-company-1', firstName: 'Sathish', lastName: 'K' },
        }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      holiday: { findMany: jest.fn().mockResolvedValue([]) },
      leaveMonthlyBalance: { count: jest.fn().mockResolvedValue(0) },
      company: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-company-1', name: 'Co' }) },
      $transaction: jest.fn().mockImplementation(async (fn) => fn(tx)),
    };

    const notifications: any = {
      notifyEmployee: jest.fn(async () => {}),
    };

    const service = new LeaveService(prisma, notifications);
    const result = await service.approve('lr-1', 'approver-group-company', 'admin-1');

    expect(result).toEqual({ id: 'lr-1', status: 'approved' });
    expect(updatedLogs).toEqual([
      {
        where: { id: 'log-absent' },
        data: { status: 'on_leave', method: 'leave_approved' },
      },
    ]);
    expect(createdBatches).toEqual([
      {
        data: [
          {
            employeeId: 'emp-1',
            date: day3,
            status: 'on_leave',
            method: 'leave_approved',
          },
        ],
        skipDuplicates: true,
      },
    ]);
    expect(createdTxRecords[0].companyId).toBe('emp-company-1');
  });
});

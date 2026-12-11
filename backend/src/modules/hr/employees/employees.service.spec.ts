import { BadRequestException } from '@nestjs/common';
import { EmployeesService } from './employees.service';

describe('EmployeesService — login statuses and ex-employee deactivation', () => {
  const buildService = () => {
    const prisma: any = {
      employee: {
        findMany: jest.fn(async () => [
          {
            id: 'emp-active',
            employeeCode: 'LAK1801',
            firstName: 'Active',
            lastName: 'User',
            email: 'active@x.co',
            status: 'active',
            company: { name: 'Lords', displayName: 'Lords' },
            user: {
              id: 'u-1',
              email: 'active@x.co',
              passwordHash: '$2b$12$normalhash',
              securityBlocked: false,
              lastLoginAt: null,
              createdAt: new Date(),
              role: { name: 'Employee' },
            },
          },
          {
            id: 'emp-ex',
            employeeCode: 'LAK1815',
            firstName: 'Ex',
            lastName: 'User',
            email: 'ex@x.co',
            status: 'ex-employee',
            company: { name: 'Lords', displayName: 'Lords' },
            user: {
              id: 'u-2',
              email: 'ex@x.co',
              passwordHash: '!DISABLED!$2b$12$hash',
              securityBlocked: false,
              lastLoginAt: null,
              createdAt: new Date(),
              role: { name: 'Employee' },
            },
          },
          {
            id: 'emp-disabled',
            employeeCode: 'LAK1802',
            firstName: 'Disabled',
            lastName: 'User',
            email: 'disabled@x.co',
            status: 'active',
            company: { name: 'Lords', displayName: 'Lords' },
            user: {
              id: 'u-3',
              email: 'disabled@x.co',
              passwordHash: '!DISABLED!$2b$12$hash',
              securityBlocked: false,
              lastLoginAt: null,
              createdAt: new Date(),
              role: { name: 'Employee' },
            },
          },
        ]),
        findFirst: jest.fn(),
      },
      user: {
        findUnique: jest.fn(async () => ({ id: 'u-1', passwordHash: '$2b$12$hash' })),
        update: jest.fn(async () => ({})),
      },
      refreshToken: { updateMany: jest.fn(async () => ({ count: 1 })) },
      userSession: { updateMany: jest.fn(async () => ({ count: 1 })) },
      auditLog: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    const mail: any = { isConfigured: jest.fn(() => false) };
    return { service: new EmployeesService(prisma, mail), prisma };
  };

  it('marks ex-employees and disabled logins as Inactive in getLoginStatuses', async () => {
    const { service } = buildService();
    const statuses = await service.getLoginStatuses('c-1');
    expect(statuses.find((s) => s.employeeCode === 'LAK1801')?.isActive).toBe(true);
    expect(statuses.find((s) => s.employeeCode === 'LAK1815')?.isActive).toBe(false);
    expect(statuses.find((s) => s.employeeCode === 'LAK1802')?.isActive).toBe(false);
  });

  it('blocks activating login for an ex-employee', async () => {
    const { service, prisma } = buildService();
    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-ex',
      companyId: 'c-1',
      employeeCode: 'LAK1815',
      status: 'ex-employee',
      user: { id: 'u-2' },
    });
    await expect(
      service.toggleLoginStatus('c-1', 'admin-1', 'emp-ex', { active: true }),
    ).rejects.toThrow(BadRequestException);
  });

  it('prefixes passwordHash and revokes tokens & sessions on login deactivation', async () => {
    const { service, prisma } = buildService();
    prisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      companyId: 'c-1',
      employeeCode: 'LAK1801',
      status: 'active',
      user: { id: 'u-1' },
    });
    const res = await service.toggleLoginStatus('c-1', 'admin-1', 'emp-1', { active: false });
    expect(res.isActive).toBe(false);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { passwordHash: expect.stringMatching(/^!DISABLED!/) },
      }),
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    expect(prisma.userSession.updateMany).toHaveBeenCalled();
  });
});

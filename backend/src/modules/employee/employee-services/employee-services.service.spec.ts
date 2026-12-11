import { Test } from '@nestjs/testing';
import { EmployeeServicesService } from './employee-services.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { isGroupWideUser } from '../../../utils/group-access.util';

jest.mock('../../../utils/group-access.util', () => ({
  ...jest.requireActual('../../../utils/group-access.util'),
  isGroupWideUser: jest.fn(async () => false),
}));

const mockGroupWide = (value: boolean) => (isGroupWideUser as jest.Mock).mockResolvedValue(value);

describe('EmployeeServicesService (Salary Revisions)', () => {
  let service: EmployeeServicesService;
  let prisma: any;
  let findManyArgs: any;

  beforeEach(async () => {
    findManyArgs = null;
    mockGroupWide(false);
    prisma = {
      employee: {
        findFirst: jest.fn(async () => ({ id: 'emp-2', companyId: 'company-2' })),
      },
      salaryStructure: {
        findFirst: jest.fn(async () => ({
          basic: 10000,
          hra: 5000,
          da: 0,
          conveyance: 0,
          medical: 0,
          specialAllowance: 5000,
        })),
        create: jest.fn((args) => args),
      },
      salaryRevision: {
        create: jest.fn((args) => args),
        findMany: jest.fn(async (args) => {
          findManyArgs = args;
          return [
            {
              id: 'rev-1',
              companyId: 'company-2',
              employeeId: 'emp-2',
              effectiveFrom: new Date('2026-11-01'),
              revisedCtc: '28000',
              previousCtc: '20000',
              reason: 'annual_appraisal',
              employee: { id: 'emp-2', firstName: 'Sathish', lastName: 'Kumar', employeeCode: 'LAK1807' },
            },
          ];
        }),
      },
      $transaction: jest.fn(async (ops) => ops.map((op: any) => op.data)),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        EmployeeServicesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = moduleRef.get(EmployeeServicesService);
  });

  it('scopes salary revisions to companyId and excludes ex-employees when listing all', async () => {
    const res = await service.listSalaryRevisions('company-1', undefined, 'user-1');
    expect(findManyArgs.where).toEqual({
      companyId: 'company-1',
      employee: { status: { not: 'ex-employee' }, isSystem: false },
    });
    expect(res[0]).toMatchObject({
      revisedCtc: 28000,
      previousCtc: 20000,
      revisedCTC: 28000,
      previousCTC: 20000,
      incrementAmount: 8000,
      incrementPercent: 40,
    });
  });

  it('omits companyId filter for group-wide users', async () => {
    mockGroupWide(true);
    await service.listSalaryRevisions('company-1', 'emp-2', 'user-1');
    expect(findManyArgs.where).toEqual({ employeeId: 'emp-2' });
  });

  it('records salary revision against target employee companyId for group-wide users', async () => {
    mockGroupWide(true);
    await service.addSalaryRevision(
      'company-1',
      'emp-2',
      { effectiveFrom: '2026-12-01', revisedCtc: 30000, reason: 'promotion' },
      'user-1',
    );
    expect(prisma.employee.findFirst).toHaveBeenCalledWith({ where: { id: 'emp-2' } });
    expect(prisma.salaryRevision.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyId: 'company-2',
          employeeId: 'emp-2',
          revisedCtc: 30000,
          previousCtc: 20000,
          reason: 'promotion',
        }),
      }),
    );
  });
});

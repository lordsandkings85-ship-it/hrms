import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { isGroupWideUser } from '../../../utils/group-access.util';

/** Local-midnight day used as the unique key together with the employee id. */
function startOfLocalDay(value?: string | Date | null): Date {
  const d = value ? new Date(value) : new Date();
  if (isNaN(d.getTime())) throw new BadRequestException('Invalid report date');
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

@Injectable()
export class DailyWorkReportsService {
  constructor(private prisma: PrismaService) {}

  /** Create or amend the report for one employee + day. One report per day is kept;
   *  re-submitting updates the content instead of creating a duplicate row. */
  async upsert(
    companyId: string,
    employeeId: string,
    data: { content?: string; date?: string; attendanceLogId?: string },
    userId?: string,
  ) {
    const content = (data.content ?? '').trim();
    if (content.length < 3) throw new BadRequestException('Work report content is required');

    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
      select: { id: true, companyId: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (userId) {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { employeeId: true } });
      if (user?.employeeId && user.employeeId !== employeeId) {
        throw new ForbiddenException('Cannot submit a work report for another employee');
      }
    }

    const targetCompanyId = employee.companyId || companyId;
    let date = startOfLocalDay(data.date);
    let attendanceLogId: string | null = data.attendanceLogId ?? null;

    if (attendanceLogId) {
      const log = await this.prisma.attendanceLog.findUnique({
        where: { id: attendanceLogId },
        select: { id: true, employeeId: true, date: true },
      });
      if (!log) throw new NotFoundException('Attendance log not found');
      if (log.employeeId !== employeeId) throw new ForbiddenException('Attendance log belongs to another employee');
      date = log.date;
    } else {
      const dayStart = date;
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const log = await this.prisma.attendanceLog.findFirst({
        where: { employeeId, date: { gte: dayStart, lt: dayEnd } },
        select: { id: true },
      });
      attendanceLogId = log?.id ?? null;
    }

    return this.prisma.dailyWorkReport.upsert({
      where: { employeeId_date: { employeeId, date } },
      create: {
        companyId: targetCompanyId,
        employeeId,
        attendanceLogId,
        date,
        content,
        status: 'submitted',
      },
      update: {
        attendanceLogId,
        content,
        status: 'amended',
      },
    });
  }

  /** The caller's own reports (newest first). */
  listMine(employeeId: string, from?: string, to?: string) {
    return this.prisma.dailyWorkReport.findMany({
      where: {
        employeeId,
        ...(from || to
          ? { date: { ...(from ? { gte: startOfLocalDay(from) } : {}), ...(to ? { lt: new Date(startOfLocalDay(to).getTime() + 24 * 60 * 60 * 1000) } : {}) } }
          : {}),
      },
      include: {
        attendanceLog: {
          select: {
            id: true, date: true, checkIn: true, checkOut: true,
            workedMinutes: true, requiredMinutes: true, extraMinutes: true,
            checkoutType: true, noWorkReason: true,
          },
        },
      },
      orderBy: { date: 'desc' },
      take: 366,
    });
  }

  /** Resolve the signed-in user's employee record, then list their reports. */
  async listMineForUser(userId: string, from?: string, to?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { employeeId: true } });
    if (!user?.employeeId) return [];
    return this.listMine(user.employeeId, from, to);
  }

  /** Admin/HR listing across employees, with optional filters. */
  async listForCompany(
    companyId: string,
    query: { employeeId?: string; departmentId?: string; from?: string; to?: string; search?: string; checkoutType?: string } = {},
    userId?: string,
  ) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const search = query.search?.trim();
    const employeeWhere: any = {
      isSystem: false,
      status: { not: 'ex-employee' },
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    };
    const reports = await this.prisma.dailyWorkReport.findMany({
      where: {
        ...(groupWide ? {} : { companyId }),
        employee: employeeWhere,
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.from || query.to
          ? {
              date: {
                ...(query.from ? { gte: startOfLocalDay(query.from) } : {}),
                ...(query.to ? { lt: new Date(startOfLocalDay(query.to).getTime() + 24 * 60 * 60 * 1000) } : {}),
              },
            }
          : {}),
        ...(query.checkoutType
          ? { attendanceLog: { checkoutType: query.checkoutType } }
          : {}),
        ...(search
          ? {
              OR: [
                { employee: { firstName: { contains: search } } },
                { employee: { lastName: { contains: search } } },
                { employee: { employeeCode: { contains: search } } },
                { content: { contains: search } },
              ],
            }
          : {}),
      },
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
        attendanceLog: {
          select: {
            id: true, date: true, checkIn: true, checkOut: true,
            workedMinutes: true, requiredMinutes: true, extraMinutes: true,
            checkoutType: true, noWorkReason: true,
          },
        },
      },
      orderBy: { date: 'desc' },
      take: 1000,
    });
    return reports;
  }

  async get(companyId: string, id: string, userId?: string) {
    const report = await this.prisma.dailyWorkReport.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, companyId: true, department: { select: { name: true } } } },
        attendanceLog: true,
      },
    });
    if (!report) throw new NotFoundException('Work report not found');
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    if (!groupWide && report.companyId !== companyId) throw new ForbiddenException('Work report does not belong to this company');
    return report;
  }
}

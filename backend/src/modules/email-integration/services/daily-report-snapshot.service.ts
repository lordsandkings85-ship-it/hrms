import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { DailyCheckoutReportSnapshotData } from '../templates/daily-report-email.template';

function fmtMinutes(mins?: number | null): string {
  if (!mins || mins <= 0) return '00:00';
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

function fmtTimeInTz(value?: Date | string | null, timeZone = 'Asia/Kolkata'): string {
  if (!value) return '--';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '--';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

function fmtIsoDate(value: Date, timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function fmtDateLabel(value: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(value);
}

@Injectable()
export class DailyReportSnapshotService {
  constructor(private prisma: PrismaService) {}

  async createOrGetCheckoutSnapshot(params: {
    attendanceLogId: string;
    remarksOverride?: string;
    pendingWorkOverride?: string;
    reportVersion?: number;
  }) {
    const version = params.reportVersion ?? 1;
    const existing = await this.prisma.dailyCheckoutReport.findUnique({
      where: {
        attendanceLogId_reportVersion: {
          attendanceLogId: params.attendanceLogId,
          reportVersion: version,
        },
      },
    });
    if (existing) return existing;

    const log = await this.prisma.attendanceLog.findUnique({
      where: { id: params.attendanceLogId },
      include: {
        employee: {
          include: {
            company: { select: { id: true, name: true, displayName: true, timezone: true } },
            department: { select: { name: true } },
            designation: { select: { title: true } },
          },
        },
        shift: { select: { name: true, startTime: true, endTime: true } },
        dailyWorkReport: { select: { id: true, content: true } },
        regularizations: {
          where: { status: 'approved' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!log) throw new NotFoundException('Attendance log not found');

    const emp = log.employee;
    const companyId = emp.companyId;
    const tz = emp.company?.timezone || 'Asia/Kolkata';

    // Always derive attendance date from the attendance record (`log.date`), never current server clock,
    // so overnight shifts record against the attendance day they belong to.
    const dayStart = new Date(log.date);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

    const [tasks, timesheets, companySettings] = await Promise.all([
      this.prisma.task.findMany({
        where: { assigneeId: emp.id, project: { companyId } },
        include: { project: { select: { name: true } } },
        take: 15,
      }),
      this.prisma.timesheet.findMany({
        where: { employeeId: emp.id, date: { gte: dayStart, lt: dayEnd } },
        include: { project: { select: { name: true } } },
      }),
      this.prisma.companyEmailIntegrationSettings.findUnique({
        where: { companyId },
      }),
    ]);

    const tsHours =
      timesheets.length > 0
        ? Math.round(timesheets.reduce((sum, t) => sum + Number(t.hours || 0), 0) * 10) / 10
        : null;

    const projectTasks: string[] = [];
    for (const ts of timesheets) {
      if (ts.project?.name) {
        projectTasks.push(`${ts.project.name}: ${ts.hours}h (${ts.status})`);
      }
    }
    for (const t of tasks) {
      projectTasks.push(`[${t.status}] ${t.project?.name ? `${t.project.name} — ` : ''}${t.title}`);
    }

    const empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode;
    const shiftStart = log.shiftStart || log.shift?.startTime || null;
    const shiftEnd = log.shiftEnd || log.shift?.endTime || null;
    const shiftLabel = log.shift?.name
      ? `${log.shift.name}${shiftStart && shiftEnd ? ` (${shiftStart}–${shiftEnd})` : ''}`
      : shiftStart && shiftEnd
        ? `${shiftStart}–${shiftEnd}`
        : 'Unassigned';

    const approvedReg = log.regularizations?.[0];
    const snapshot: DailyCheckoutReportSnapshotData = {
      attendanceDateIso: fmtIsoDate(dayStart, tz),
      attendanceDateLabel: fmtDateLabel(dayStart, tz),
      timezone: tz,
      employee: {
        id: emp.id,
        name: empName,
        employeeCode: emp.employeeCode,
        department: emp.department?.name || '—',
        designation: emp.designation?.title || '—',
        companyName: emp.company?.displayName || emp.company?.name || 'Workora',
      },
      attendance: {
        checkInLabel: fmtTimeInTz(log.checkIn, tz),
        checkOutLabel: fmtTimeInTz(log.checkOut, tz),
        shiftLabel,
        workedDuration: fmtMinutes(log.workedMinutes),
        extraDuration: fmtMinutes(log.extraMinutes),
        attendanceStatus: log.attendanceStatus || log.status || 'present',
        lateStatus:
          log.lateMinutes && log.lateMinutes > 0
            ? `Late (${log.lateMinutes}m)`
            : log.lateStatus === 'on_time'
              ? 'On Time'
              : '—',
        checkoutType: log.checkoutType === 'NO_WORK' ? 'No Work' : 'Normal',
        noWorkReason: log.noWorkReason || null,
        regularizationNote: approvedReg?.reason || null,
      },
      workSummary: {
        completedWork: params.remarksOverride?.trim() || log.dailyWorkReport?.content || null,
        pendingWork: params.pendingWorkOverride?.trim() || null,
        employeeRemarks: params.remarksOverride?.trim() || log.dailyWorkReport?.content || null,
        projectTasks,
        timesheetHours: tsHours,
      },
      templateHeader: companySettings?.reportTemplateHeader || null,
      templateFooter: companySettings?.reportTemplateFooter || null,
    };

    try {
      return await this.prisma.dailyCheckoutReport.create({
        data: {
          employeeId: emp.id,
          companyId,
          attendanceLogId: log.id,
          attendanceDate: dayStart,
          reportSnapshot: snapshot as any,
          reportVersion: version,
        },
      });
    } catch {
      // Handle concurrent idempotent snapshot creation cleanly
      return this.prisma.dailyCheckoutReport.findUniqueOrThrow({
        where: {
          attendanceLogId_reportVersion: {
            attendanceLogId: log.id,
            reportVersion: version,
          },
        },
      });
    }
  }

  buildSyntheticTestSnapshot(employee: {
    id: string;
    firstName: string;
    lastName?: string | null;
    employeeCode: string;
    department?: { name: string } | null;
    designation?: { title: string } | null;
    company?: { name: string; displayName?: string | null; timezone?: string | null } | null;
  }): DailyCheckoutReportSnapshotData {
    const tz = employee.company?.timezone || 'Asia/Kolkata';
    const now = new Date();
    return {
      attendanceDateIso: fmtIsoDate(now, tz),
      attendanceDateLabel: fmtDateLabel(now, tz),
      timezone: tz,
      employee: {
        id: employee.id,
        name: `${employee.firstName} ${employee.lastName || ''}`.trim() || employee.employeeCode,
        employeeCode: employee.employeeCode,
        department: employee.department?.name || '—',
        designation: employee.designation?.title || '—',
        companyName: employee.company?.displayName || employee.company?.name || 'Workora',
      },
      attendance: {
        checkInLabel: '09:30 AM (Sample)',
        checkOutLabel: '06:30 PM (Sample)',
        shiftLabel: 'Test Connection Check',
        workedDuration: '09:00',
        extraDuration: '00:00',
        attendanceStatus: 'TEST_ONLY',
        lateStatus: 'On Time',
        checkoutType: 'Test',
      },
      workSummary: {
        completedWork:
          'This is a test email sent from Workora HRMS Settings -> Email Integration to verify your authenticated sender mailbox.',
        projectTasks: [],
        timesheetHours: null,
      },
    };
  }
}

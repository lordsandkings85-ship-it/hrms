import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { isGroupWideUser } from '../../../utils/group-access.util';
import { MAX_PERMISSIONS_FALLBACK } from '../attendance/late-allowance.util';
import {
  computeNonOverlappingPermissionMinutes,
  computeShiftExtraMinutes,
  zonedDateTimeAt,
} from '../attendance/extra-hours.util';
import { ApprovalActionRegistryService } from '../../email-integration/services/approval-action-registry.service';
import { RequestApprovalEmailService } from '../../email-integration/services/request-approval-email.service';

export const PERMISSION_MIN_MINUTES = 30;
export const PERMISSION_MAX_MINUTES = 180;
export const PERMISSION_STEP_MINUTES = 15;
export const PERMISSION_MONTHLY_QUOTA_MINUTES = 180;

function totalMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function hoursMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h}h ${m}m`;
}

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

/** Coerce a stored policy/shift grace value to a non-negative minute count (default 10). */
function normalizeGrace(value: unknown): number {
  const n = Number(value ?? 10);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 10;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

@Injectable()
export class PermissionRequestService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    @Optional() private readonly approvalRegistry?: ApprovalActionRegistryService,
    @Optional() private readonly approvalMail?: RequestApprovalEmailService,
  ) {}

  onModuleInit() {
    this.approvalRegistry?.register('PERMISSION', {
      getSummary: async (requestId) => {
        const req = await this.prisma.permissionRequest.findUnique({
          where: { id: requestId },
          include: {
            employee: {
              select: {
                id: true,
                companyId: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
                department: { select: { name: true } },
                company: { select: { name: true, displayName: true } },
              },
            },
          },
        });
        if (!req || !req.employee) return null;
        const empName = `${req.employee.firstName ?? ''} ${req.employee.lastName ?? ''}`.trim() || 'Employee';
        const dateStr = req.date.toISOString().slice(0, 10);
        return {
          requestType: 'PERMISSION',
          requestId: req.id,
          companyId: req.companyId || req.employee.companyId,
          employeeId: req.employee.id,
          employeeName: empName,
          employeeCode: req.employee.employeeCode,
          department: req.employee.department?.name || null,
          companyName: req.employee.company?.displayName || req.employee.company?.name || null,
          status: req.status,
          title: `Permission Request (${dateStr}, ${req.fromTime}–${req.toTime})`,
          summaryLine: `${dateStr} (${req.fromTime}–${req.toTime}, ${req.minutes} min)`,
          details: [
            { label: 'Date', value: dateStr },
            { label: 'Time Window', value: `${req.fromTime} – ${req.toTime}` },
            { label: 'Duration', value: `${req.minutes} minutes` },
          ],
          reason: req.reason,
        };
      },
      approve: (requestId, companyId, approverId, note) =>
        this.approve(requestId, companyId, approverId, note),
      reject: (requestId, companyId, approverId, reason) =>
        this.reject(requestId, companyId, approverId, (reason || '').trim() || 'Rejected via email'),
    });
  }

  private async employerOf(userId: string): Promise<{ employeeId: string | null }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { employeeId: true } });
    return { employeeId: user?.employeeId ?? null };
  }

  private async resolveShift(employeeId: string, date: Date) {
    const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const assignment = await this.prisma.shiftAssignment.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: startOfDay },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: startOfDay } }],
      },
      include: { shift: { include: { shiftType: { select: { graceMinutes: true } } } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!assignment) return null;
    return {
      startTime: assignment.shift.startTime,
      endTime: assignment.shift.endTime,
      graceMinutes: assignment.shift.shiftType?.graceMinutes ?? null,
    };
  }

  /**
   * Grace minutes used to extend the shift end for permission windows.
   * Mirrors attendance: shift-type graceMinutes → company policy custom.gracePeriodMins → 10.
   */
  private async policyGraceMinutes(targetCompanyId: string): Promise<number> {
    const local = await this.prisma.attendancePolicy.findMany({
      where: { companyId: targetCompanyId, key: 'custom.gracePeriodMins' },
      select: { value: true },
    });
    if (local.length > 0) return normalizeGrace(local[0].value);
    const global = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.gracePeriodMins' },
      select: { value: true },
    });
    return normalizeGrace(global?.value);
  }

  private async resolveApproverNames(reqs: { approvedBy?: string | null }[]) {
    const ids = [...new Set(reqs.map((r) => r.approvedBy).filter(Boolean))] as string[];
    if (ids.length === 0) return new Map<string, string>();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, email: true, employee: { select: { firstName: true, lastName: true } } },
    });
    return new Map(
      users.map((u) => [
        u.id,
        u.employee ? `${u.employee.firstName} ${u.employee.lastName || ''}`.trim() : u.email,
      ]),
    );
  }

  private async usedQuota(employeeId: string, date: Date): Promise<number> {
    const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
    const aggr = await this.prisma.permissionRequest.aggregate({
      where: {
        employeeId,
        date: { gte: monthStart, lt: monthEnd },
        status: { in: ['pending', 'approved'] },
      },
      _sum: { minutes: true },
    });
    return aggr._sum.minutes ?? 0;
  }

  /** Number of permission requests already pending/approved in the same UTC month. */
  private async usedCount(employeeId: string, date: Date): Promise<number> {
    const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
    return this.prisma.permissionRequest.count({
      where: {
        employeeId,
        date: { gte: monthStart, lt: monthEnd },
        status: { in: ['pending', 'approved'] },
      },
    });
  }

  /** Monthly permission request cap (default 6), company policy then global fallback. */
  private async maxPermissionsPerMonth(targetCompanyId: string): Promise<number> {
    const local = await this.prisma.attendancePolicy.findMany({
      where: { companyId: targetCompanyId, key: 'custom.maxPermissionsPerMonth' },
      select: { value: true },
    });
    if (local.length > 0) return Number(local[0].value ?? MAX_PERMISSIONS_FALLBACK);
    const global = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.maxPermissionsPerMonth' },
      select: { value: true },
    });
    return Number(global?.value ?? MAX_PERMISSIONS_FALLBACK);
  }

  private validateWindow(companyId: string, date: Date, fromTime: string, toTime: string) {
    if (!TIME_RE.test(fromTime) || !TIME_RE.test(toTime)) {
      throw new BadRequestException('Invalid time format (expected HH:mm)');
    }
    const fromMin = totalMinutes(fromTime);
    const toMin = totalMinutes(toTime);
    if (toMin <= fromMin) throw new BadRequestException('"To" time must be after "From" time');
    const duration = toMin - fromMin;
    if (duration < PERMISSION_MIN_MINUTES || duration > PERMISSION_MAX_MINUTES) {
      throw new BadRequestException(`Permission must be between ${PERMISSION_MIN_MINUTES} minutes and 3 hours`);
    }
    if (duration % PERMISSION_STEP_MINUTES !== 0) {
      throw new BadRequestException(`Permission duration must be in ${PERMISSION_STEP_MINUTES}-minute steps`);
    }
    return duration;
  }

  async create(input: {
    userId: string;
    companyId: string;
    employeeId: string;
    date: string;
    fromTime: string;
    toTime: string;
    reason: string;
  }) {
    const groupWide = await isGroupWideUser(this.prisma, input.userId);
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: input.employeeId } : { id: input.employeeId, companyId: input.companyId },
      include: { company: { select: { timezone: true } } },
    });
    if (!employee) throw new ForbiddenException('Employee does not belong to this company');

    const targetCompanyId = employee.companyId;
    const date = startOfUtcDay(new Date(input.date));
    if (isNaN(date.getTime())) throw new BadRequestException('Invalid date');

    const reason = (input.reason || '').trim();
    if (!reason) throw new BadRequestException('Reason is required');
    if (reason.length < 10) throw new BadRequestException('Reason must be at least 10 characters');

    const duration = this.validateWindow(targetCompanyId, date, input.fromTime, input.toTime);

    const shift = await this.resolveShift(employee.id, date);
    if (shift && TIME_RE.test(shift.startTime) && TIME_RE.test(shift.endTime)) {
      const shiftStart = totalMinutes(shift.startTime);
      const shiftEnd = totalMinutes(shift.endTime);
      const graceMinutes = shift.graceMinutes ?? (await this.policyGraceMinutes(targetCompanyId));
      const fromMin = totalMinutes(input.fromTime);
      const toMin = totalMinutes(input.toTime);
      if (fromMin < shiftStart || toMin > shiftEnd + graceMinutes) {
        const window = graceMinutes > 0
          ? `${shift.startTime}–${shift.endTime} plus ${graceMinutes} min grace`
          : `${shift.startTime}–${shift.endTime}`;
        throw new BadRequestException(`Permission must be within your shift (${window})`);
      }
    }

    const overlap = await this.prisma.permissionRequest.findFirst({
      where: { employeeId: employee.id, date, status: { in: ['pending', 'approved'] } },
      select: { id: true },
    });
    if (overlap) throw new BadRequestException('You already have a permission request for this day');

    const used = await this.usedQuota(employee.id, date);
    if (used + duration > PERMISSION_MONTHLY_QUOTA_MINUTES) {
      throw new BadRequestException(
        `Monthly permission limit (${hoursMinutes(PERMISSION_MONTHLY_QUOTA_MINUTES)}) reached — you have ${hoursMinutes(PERMISSION_MONTHLY_QUOTA_MINUTES - used)} left`,
      );
    }

    const maxPermissions = await this.maxPermissionsPerMonth(targetCompanyId);
    const usedCount = await this.usedCount(employee.id, date);
    if (usedCount >= maxPermissions) {
      throw new BadRequestException(
        `You can submit at most ${maxPermissions} permission requests per month — you have used all ${usedCount}`,
      );
    }

    const req = await this.prisma.permissionRequest.create({
      data: {
        companyId: targetCompanyId,
        employeeId: employee.id,
        date,
        fromTime: input.fromTime,
        toTime: input.toTime,
        minutes: duration,
        reason,
        status: 'pending',
      },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: targetCompanyId,
        userId: input.userId,
        action: 'PERMISSION_CREATED',
        entity: 'PERMISSION_REQUEST',
        entityId: req.id,
        metadata: {
          employeeId: employee.id,
          date: date.toISOString(),
          fromTime: input.fromTime,
          toTime: input.toTime,
          minutes: duration,
          reason,
        },
      },
    }).catch(() => undefined);

    try {
      const name = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() || 'An employee';
      await this.notifications.notifyApprover({
        companyId: targetCompanyId,
        type: 'PERMISSION_REQUEST',
        title: `${name} requested ${duration} min permission`,
        message: `${date.toISOString().slice(0, 10)} • ${input.fromTime}–${input.toTime}`,
        referenceType: 'PERMISSION_REQUEST',
        referenceId: req.id,
        requesterEmployeeId: employee.id,
      });
    } catch {
      // Best-effort
    }

    if (this.approvalMail) {
      const dateStr = date.toISOString().slice(0, 10);
      void this.approvalMail.enqueueApprovalRequest({
        companyId: targetCompanyId,
        employeeId: employee.id,
        requestType: 'PERMISSION',
        requestId: req.id,
        title: `Permission Request (${dateStr}, ${input.fromTime}–${input.toTime})`,
        summaryLine: `${dateStr} (${input.fromTime}–${input.toTime}, ${duration} min)`,
        details: [
          { label: 'Date', value: dateStr },
          { label: 'Time Window', value: `${input.fromTime} – ${input.toTime}` },
          { label: 'Duration', value: `${duration} minutes` },
        ],
        reason,
      });
    }

    return req;
  }

  async listMine(userId: string) {
    const { employeeId } = await this.employerOf(userId);
    if (!employeeId) return [];
    const reqs = await this.prisma.permissionRequest.findMany({
      where: { employeeId },
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true,
            department: { select: { name: true } },
            company: { select: { name: true, displayName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const approverMap = await this.resolveApproverNames(reqs);
    return reqs.map((r) => ({ ...r, approverName: r.approvedBy ? (approverMap.get(r.approvedBy) ?? null) : null }));
  }

  async list(filters: {
    companyId: string;
    userId: string;
    status?: string;
    employeeId?: string;
    from?: string;
    to?: string;
    company?: string;
  }) {
    const groupWide = await isGroupWideUser(this.prisma, filters.userId);
    const where: any = {
      ...(groupWide ? {} : { companyId: filters.companyId }),
      ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      employee: { status: { not: 'ex-employee' } },
    };
    if (filters.status && filters.status !== 'all' && ['pending', 'approved', 'rejected', 'cancelled'].includes(filters.status)) {
      where.status = filters.status;
    }
    if (filters.from) {
      const f = startOfUtcDay(new Date(filters.from));
      if (!isNaN(f.getTime())) where.date = { ...(where.date ?? {}), gte: f };
    }
    if (filters.to) {
      const t = startOfUtcDay(new Date(filters.to));
      t.setUTCDate(t.getUTCDate() + 1);
      if (!isNaN(t.getTime())) where.date = { ...(where.date ?? {}), lt: t };
    }
    if (groupWide && filters.company) {
      where.company = { id: filters.company };
    }

    const reqs = await this.prisma.permissionRequest.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true,
            department: { select: { name: true } },
            company: { select: { name: true, displayName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const approverMap = await this.resolveApproverNames(reqs);
    return reqs.map((r) => ({ ...r, approverName: r.approvedBy ? (approverMap.get(r.approvedBy) ?? null) : null }));
  }

  private async assertManageable(requestId: string, companyId: string, userId: string) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    const req = await this.prisma.permissionRequest.findUnique({
      where: { id: requestId },
      include: { employee: true },
    });
    if (!req) throw new NotFoundException('Permission request not found');
    if (!groupWide && req.employee.companyId !== companyId) {
      throw new ForbiddenException('Request does not belong to this company');
    }
    return { req, groupWide };
  }

  private async notifyEmployeeOfDecision(req: { companyId: string; employeeId: string; id: string }, title: string, message: string) {
    try {
      await this.notifications.notifyEmployee({
        companyId: req.companyId,
        type: 'PERMISSION_REQUEST',
        title,
        message,
        referenceType: 'PERMISSION_REQUEST',
        referenceId: req.id,
        employeeId: req.employeeId,
      });
    } catch {
      // Best-effort
    }
  }

  /**
   * An approved permission marks the WHOLE calendar day as present (paid): the
   * employee is never late, never half-day, never LOP on that day. All attendance
   * logs for the day are flipped to present; if the employee has no log that day
   * (approved in advance), one is created so the day is paid and never auto-marked
   * absent.
   */
  private async applyExcuse(req: any, approverId: string) {
    const targetCompanyId = req.employee?.companyId ?? req.companyId;
    const utcY = req.date.getUTCFullYear();
    const utcM = req.date.getUTCMonth();
    const utcD = req.date.getUTCDate();
    const localDay = new Date(req.date.getFullYear(), req.date.getMonth(), req.date.getDate());
    const company = (this.prisma as any).company?.findUnique
      ? await this.prisma.company.findUnique({ where: { id: targetCompanyId }, select: { timezone: true } })
      : null;
    const tz = company?.timezone || 'Asia/Kolkata';
    const zonedStart = zonedDateTimeAt(tz, utcY, utcM, utcD, 0, 0);
    const utcStart = new Date(Date.UTC(utcY, utcM, utcD, 0, 0, 0, 0));
    const queryStart = new Date(Math.min(localDay.getTime(), zonedStart.getTime(), utcStart.getTime()));
    const dayEnd = new Date(Math.max(localDay.getTime(), utcStart.getTime()) + 24 * 60 * 60 * 1000);
    const logs = await this.prisma.attendanceLog.findMany({
      where: { employeeId: req.employeeId, date: { gte: queryStart, lt: dayEnd } },
    });

    if (logs.length === 0) {
      await this.prisma.attendanceLog.create({
        data: {
          employeeId: req.employeeId,
          date: localDay,
          status: 'present',
          lateMinutes: 0,
          lateStatus: 'on_time',
          attendanceStatus: 'FULL_DAY_PRESENT',
          method: 'permission',
          correctionOf: req.id,
        },
      });
      return;
    }

    const hasCompletedPunch = logs.some((l: any) => l.checkIn && l.checkOut && l.checkoutType !== 'NO_WORK');
    const dayPerms = [{ id: req.id, date: req.date, fromTime: req.fromTime, toTime: req.toTime, minutes: req.minutes }];
    if (hasCompletedPunch && (this.prisma as any).permissionRequest?.findMany) {
      const existingApproved = await this.prisma.permissionRequest.findMany({
        where: {
          employeeId: req.employeeId,
          status: 'approved',
          date: { gte: utcStart, lt: new Date(utcStart.getTime() + 24 * 60 * 60 * 1000) },
        },
        select: { id: true, date: true, fromTime: true, toTime: true, minutes: true },
      });
      if (Array.isArray(existingApproved)) {
        const seen = new Set(dayPerms.map((p) => p.id));
        for (const p of existingApproved) {
          if (!seen.has(p.id)) dayPerms.push(p);
        }
      }
    }

    for (const log of logs) {
      const updates: Record<string, any> = {
        lateMinutes: 0,
        lateStatus: 'on_time',
        status: 'present',
        correctionOf: req.id,
      };
      if (log.attendanceStatus === null || log.attendanceStatus === 'OFF_DAY_OR_INCOMPLETE') {
        updates.attendanceStatus = 'FULL_DAY_PRESENT';
      }
      if (log.checkIn && log.checkOut && log.checkoutType !== 'NO_WORK') {
        const checkInDate = new Date(log.checkIn);
        const checkOutDate = new Date(log.checkOut);
        const worked = log.workedMinutes && log.workedMinutes > 0
          ? log.workedMinutes
          : Math.max(0, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60000));
        if (!log.workedMinutes || log.workedMinutes <= 0) {
          updates.workedMinutes = worked;
        }
        const creditedPermMinutes = computeNonOverlappingPermissionMinutes({
          permissions: dayPerms,
          checkIn: checkInDate,
          checkOut: checkOutDate,
          timeZone: tz,
        });
        const required = log.requiredMinutes ?? null;
        if (required && required > 0) {
          const extraMinutes = computeShiftExtraMinutes(worked, required, creditedPermMinutes);
          updates.extraMinutes = extraMinutes;
          updates.overtimeMinutes = extraMinutes;
        }
      }
      await this.prisma.attendanceLog.update({
        where: { id: log.id },
        data: updates,
      });
      await this.prisma.attendanceAudit.create({
        data: {
          companyId: targetCompanyId,
          employeeId: req.employeeId,
          attendanceLogId: log.id,
          action: 'PERMISSION_EXCUSED',
          fromValue: log.lateStatus ?? null,
          toValue: 'present',
          actorId: approverId,
          actorRole: 'hr',
          notes: `Approved permission (${req.fromTime}–${req.toTime}) marks ${localDay.toISOString().slice(0, 10)} as present.`,
        },
      }).catch(() => undefined);
    }
  }

  async approve(requestId: string, companyId: string, userId: string, note?: string) {
    const { req, groupWide } = await this.assertManageable(requestId, companyId, userId);
    if (req.status !== 'pending') throw new BadRequestException('Only pending requests can be approved');
    const requester = await this.employerOf(userId);
    if (!groupWide && requester.employeeId && requester.employeeId === req.employeeId) {
      throw new ForbiddenException('Employees cannot approve their own permission request');
    }

    await this.applyExcuse(req, userId);

    const updated = await this.prisma.permissionRequest.update({
      where: { id: requestId },
      data: { status: 'approved', approvedBy: userId, approvedAt: new Date() },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: req.employee.companyId || companyId,
        userId,
        action: 'PERMISSION_APPROVED',
        entity: 'PERMISSION_REQUEST',
        entityId: updated.id,
        metadata: { minutes: req.minutes, fromTime: req.fromTime, toTime: req.toTime, note: note ?? null },
      },
    }).catch(() => undefined);

    await this.notifyEmployeeOfDecision(
      req,
      'Permission approved',
      `Your permission request for ${req.date.toISOString().slice(0, 10)} (${req.fromTime}–${req.toTime}) was approved.`,
    );
    void this.approvalMail?.invalidateTokensForRequest('PERMISSION', updated.id, {
      action: 'APPROVE',
      actorId: userId,
      reason: note ?? null,
    });

    return updated;
  }

  async reject(requestId: string, companyId: string, userId: string, reason: string) {
    const { req, groupWide } = await this.assertManageable(requestId, companyId, userId);
    if (req.status !== 'pending') throw new BadRequestException('Only pending requests can be rejected');
    const requester = await this.employerOf(userId);
    if (!groupWide && requester.employeeId && requester.employeeId === req.employeeId) {
      throw new ForbiddenException('Employees cannot reject their own permission request');
    }
    const rejectReason = (reason || '').trim();
    if (!rejectReason) throw new BadRequestException('Reject reason is required');

    const updated = await this.prisma.permissionRequest.update({
      where: { id: requestId },
      data: { status: 'rejected', approvedBy: userId, rejectReason },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: req.employee.companyId || companyId,
        userId,
        action: 'PERMISSION_REJECTED',
        entity: 'PERMISSION_REQUEST',
        entityId: updated.id,
        metadata: { minutes: req.minutes, fromTime: req.fromTime, toTime: req.toTime, rejectReason },
      },
    }).catch(() => undefined);

    await this.notifyEmployeeOfDecision(
      req,
      'Permission rejected',
      `Your permission request for ${req.date.toISOString().slice(0, 10)} (${req.fromTime}–${req.toTime}) was rejected.${rejectReason ? ` Reason: ${rejectReason}` : ''}`,
    );
    void this.approvalMail?.invalidateTokensForRequest('PERMISSION', updated.id, {
      action: 'REJECT',
      actorId: userId,
      reason: rejectReason,
    });

    return updated;
  }

  async cancel(requestId: string, companyId: string, userId: string) {
    const { req, groupWide } = await this.assertManageable(requestId, companyId, userId);
    const requester = await this.employerOf(userId);
    if (!groupWide && requester.employeeId && requester.employeeId !== req.employeeId) {
      throw new ForbiddenException('Cannot cancel another employee\u2019s permission request');
    }
    if (req.status !== 'pending') throw new BadRequestException('Only pending requests can be cancelled');

    const updated = await this.prisma.permissionRequest.update({
      where: { id: requestId },
      data: { status: 'cancelled', approvedBy: userId },
    });

    await this.prisma.auditLog.create({
      data: {
        companyId: req.employee.companyId || companyId,
        userId,
        action: 'PERMISSION_CANCELLED',
        entity: 'PERMISSION_REQUEST',
        entityId: updated.id,
        metadata: { minutes: req.minutes, fromTime: req.fromTime, toTime: req.toTime },
      },
    }).catch(() => undefined);

    return updated;
  }

  /** Report of per-company monthly licence usage for the super-admin command center. */
  async usageReport(userId: string, month?: string) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    if (!groupWide) throw new ForbiddenException('Only super admins can access the global permission report');
    const now = new Date();
    const y = month ? Number(month.slice(0, 4)) : now.getUTCFullYear();
    const m = month ? Number(month.slice(5, 7)) : now.getUTCMonth() + 1;
    const monthStart = new Date(Date.UTC(y, m - 1, 1));
    const monthEnd = new Date(Date.UTC(y, m, 1));

    const requests = await this.prisma.permissionRequest.findMany({
      where: { date: { gte: monthStart, lt: monthEnd } },
      include: { employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true, companyId: true, company: { select: { name: true } } } } },
      orderBy: { createdAt: 'desc' },
    });

    const byCompany = new Map<string, { companyId: string; companyName: string; used: number; pending: number; approved: number; requestCount: number; employees: Set<string> }>();
    for (const r of requests) {
      const e = r.employee;
      const cid = e.companyId;
      let bucket = byCompany.get(cid);
      if (!bucket) {
        bucket = { companyId: cid, companyName: e.company?.name ?? cid, used: 0, pending: 0, approved: 0, requestCount: 0, employees: new Set() };
        byCompany.set(cid, bucket);
      }
      if (r.status === 'pending' || r.status === 'approved') bucket.used += r.minutes;
      if (r.status === 'pending') bucket.pending++;
      if (r.status === 'approved') bucket.approved++;
      bucket.requestCount++;
      bucket.employees.add(e.employeeCode || e.id);
    }

    return {
      month: `${y}-${String(m).padStart(2, '0')}`,
      quotaPerEmployee: PERMISSION_MONTHLY_QUOTA_MINUTES,
      maxPermissionsPerMonth: MAX_PERMISSIONS_FALLBACK,
      companies: [...byCompany.values()].map((b) => ({
        companyId: b.companyId,
        companyName: b.companyName,
        usedMinutes: b.used,
        quotaMinutes: PERMISSION_MONTHLY_QUOTA_MINUTES,
        requestCount: b.requestCount,
        pending: b.pending,
        approved: b.approved,
        employees: b.employees.size,
      })),
      requests: requests.map((r) => ({
        id: r.id,
        companyId: r.employee.companyId,
        companyName: r.employee.company?.name,
        employeeId: r.employeeId,
        employeeCode: r.employee.employeeCode,
        employeeName: `${r.employee.firstName} ${r.employee.lastName || ''}`.trim(),
        date: r.date,
        fromTime: r.fromTime,
        toTime: r.toTime,
        minutes: r.minutes,
        reason: r.reason,
        status: r.status,
        rejectReason: r.rejectReason,
        createdAt: r.createdAt,
      })),
    };
  }
}
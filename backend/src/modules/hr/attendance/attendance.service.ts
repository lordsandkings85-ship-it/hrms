import { Injectable, NotFoundException, BadRequestException, ConflictException, ForbiddenException, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { getGroupParentCompanyIds, holidayCompanyFilter, isGroupWideUser } from '../../../utils/group-access.util';
import { computeLatePenalty, MAX_LATES_FALLBACK } from './late-allowance.util';
import {
  isEmployeeWeeklyOff,
  parseSaturdayOffRule,
  resolveSaturdayWeeklyOff,
  saturdayOffLabel,
} from './weekly-off.util';
import { computeShiftExtraMinutes, getApprovedPermissionMinutesForLog } from './extra-hours.util';
import { DailyWorkReportMailerService, parseEmailList, validateEmailList } from './daily-work-report-mailer.service';
import { EmailDeliveryQueueService } from '../../email-integration/services/email-delivery-queue.service';
import { ApprovalActionRegistryService } from '../../email-integration/services/approval-action-registry.service';
import { RequestApprovalEmailService } from '../../email-integration/services/request-approval-email.service';

/** Haversine formula — returns distance in metres between two GPS points */
function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function tzOffsetMs(timeZone: string, date: Date): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(date);
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value ?? 0);
  const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUTC - date.getTime();
}

function zonedDateTime(timeZone: string, y: number, m: number, d: number, h: number, min: number, s = 0): Date {
  const guess = new Date(Date.UTC(y, m, d, h, min, s));
  return new Date(guess.getTime() - tzOffsetMs(timeZone, guess));
}

function toZonedDate(timeZone: string, input?: string | Date | null): Date | undefined {
  if (!input) return undefined;
  if (input instanceof Date) return input;
  // Naive ISO string like "2026-09-01T10:25:00" (or with seconds) — interpret as company wall-clock time.
  // Fully-qualified timestamps (with Z or ±HH:MM offset) parse verbatim so their offset is preserved.
  if (typeof input === 'string' && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.test(input)) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(input);
    return m ? zonedDateTime(timeZone, +m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0)) : undefined;
  }
  const dt = new Date(input);
  return isNaN(dt.getTime()) ? undefined : dt;
}

/** Filters accepted by the regularization report/summary endpoints. */
export interface RegularizationReportFilters {
  from?: string;
  to?: string;
  employeeId?: string;
  departmentId?: string;
  designationId?: string;
  branchId?: string;
  companyId?: string;
  status?: string; // pending | approved | rejected | all
  type?: string; // regularization | full_day
}

/**
 * `attendanceStatus` values that mean "worked, but only part of the shift" once the
 * employee has checked out. A half day is derived from these because nothing ever
 * persists `AttendanceLog.status = 'half_day'`.
 */
const HALF_DAY_ATTENDANCE_STATUSES = new Set([
  'HALF_DAY',
  'INCOMPLETE',
  'INCOMPLETE_SHIFT',
  'OFF_DAY_OR_INCOMPLETE',
  'OFF_DAY',
]);

/** Parse a naive YYYY-MM-DD string; returns null when not a valid date. */
function parseYMD(value?: string): { y: number; m: number; d: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  return y && m && d ? { y, m, d } : null;
}

/** Parse a stored audit timestamp; returns null for anything unparseable. */
function parseISODate(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

const NO_WORK_CUTOFF_MINUTES = 18 * 60 + 30;
const MAX_CHECKIN_PHOTO_LENGTH = 2_500_000;

/** Validate check-in photo URL/data-URL to prevent oversized or unsafe payloads. */
function validateCheckInPhoto(photoUrl?: string | null): string | undefined {
  const trimmed = photoUrl?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_CHECKIN_PHOTO_LENGTH) {
    throw new BadRequestException('Check-in photo is too large (max ~1.8 MB)');
  }
  const isSafeDataImage = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
  const isSafeUrl = /^https?:\/\/.+/i.test(trimmed) || trimmed.startsWith('/uploads/');
  if (!isSafeDataImage && !isSafeUrl) {
    throw new BadRequestException('Invalid check-in photo format (PNG, JPEG, or WebP required)');
  }
  return trimmed;
}

function zonedWallClock(timeZone: string, date: Date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(date);
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value ?? 0);
  return { y: get('year'), m: get('month') - 1, d: get('day'), hh: get('hour'), mm: get('minute'), ss: get('second') };
}

@Injectable()
export class AttendanceService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    @Optional() private readonly dailyReportMailer?: DailyWorkReportMailerService,
    @Optional() private readonly emailDeliveryQueue?: EmailDeliveryQueueService,
    @Optional() private readonly approvalRegistry?: ApprovalActionRegistryService,
    @Optional() private readonly approvalMail?: RequestApprovalEmailService,
  ) {}

  onModuleInit() {
    this.approvalRegistry?.register('REGULARIZATION', {
      getSummary: async (requestId) => {
        const req = await this.prisma.regularizationRequest.findUnique({
          where: { id: requestId },
          include: {
            attendanceLog: { select: { date: true, checkIn: true, checkOut: true } },
            employee: {
              select: {
                id: true,
                companyId: true,
                firstName: true,
                lastName: true,
                employeeCode: true,
                department: { select: { name: true } },
                company: { select: { name: true, displayName: true, timezone: true } },
              },
            },
          },
        });
        if (!req || !req.employee) return null;
        const empName = `${req.employee.firstName ?? ''} ${req.employee.lastName ?? ''}`.trim() || 'Employee';
        const tz = req.employee.company?.timezone || 'UTC';
        const fmt = (d?: Date | null) =>
          d
            ? d.toLocaleTimeString('en-US', {
                timeZone: tz,
                hour: '2-digit',
                minute: '2-digit',
              })
            : '--';
        const dateStr = req.attendanceLog?.date ? req.attendanceLog.date.toISOString().slice(0, 10) : '--';
        return {
          requestType: 'REGULARIZATION',
          requestId: req.id,
          companyId: req.employee.companyId,
          employeeId: req.employee.id,
          employeeName: empName,
          employeeCode: req.employee.employeeCode,
          department: req.employee.department?.name || null,
          companyName: req.employee.company?.displayName || req.employee.company?.name || null,
          status: req.status,
          title: `Attendance Regularization (${dateStr})`,
          summaryLine: `${dateStr} (${req.type === 'full_day' ? 'Full-Day' : 'Punch Correction'})`,
          details: [
            { label: 'Attendance Date', value: dateStr },
            { label: 'Request Kind', value: req.type === 'full_day' ? 'Full-Day Correction' : 'Time Correction' },
            { label: 'Requested In', value: fmt(req.requestedCheckIn) },
            { label: 'Requested Out', value: fmt(req.requestedCheckOut) },
          ],
          reason: req.reason,
        };
      },
      approve: (requestId, companyId, approverId, note) =>
        this.approveRegularization(requestId, companyId, approverId, note),
      reject: (requestId, companyId, approverId, reason) =>
        this.rejectRegularization(requestId, companyId, approverId, reason),
    });
  }

  /** Resolve the current shift assignment (respecting effectiveFrom/effectiveTo) for an employee on a given date */
  private async resolveShiftContext(companyId: string, employeeId: string, date: Date) {
    const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const assignment = await this.prisma.shiftAssignment.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: startOfDay },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: startOfDay } }],
      },
      include: { shift: { include: { shiftType: true } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!assignment) return null;

    const shift = assignment.shift;
    const shiftType = shift.shiftType ?? null;
    const [company, policies] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: companyId }, select: { timezone: true } }),
      this.prisma.attendancePolicy.findMany({ where: { companyId } }),
    ]);
    const tz = company?.timezone || 'UTC';
    const policyMap = new Map(policies.map(p => [p.key, p.value]));
    const wall = zonedWallClock(tz, date);
    // Parse "HH:mm" without `||` fallbacks: 00:00 is a valid start/end time and
    // must not be coerced to the 09:00/18:00 defaults.
    const parseTime = (value: string | null | undefined, fallback: [number, number]): [number, number] => {
      const match = /^(\d{1,2}):(\d{2})/.exec(value || '');
      return match ? [Number(match[1]), Number(match[2])] : fallback;
    };
    const [sh, sm] = parseTime(shift.startTime, [9, 0]);
    const [eh, em] = parseTime(shift.endTime, [18, 0]);
    const shiftStart = zonedDateTime(tz, wall.y, wall.m, wall.d, sh, sm);
    let shiftEnd = zonedDateTime(tz, wall.y, wall.m, wall.d, eh, em);
    // Overnight shift (e.g. 22:00–06:00): the end wall-clock time is on the
    // following day. Without rollover `requiredMinutes` is negative and every
    // late/overtime/early-exit calculation is wrong.
    if (shiftEnd.getTime() <= shiftStart.getTime()) {
      shiftEnd = zonedDateTime(tz, wall.y, wall.m, wall.d + 1, eh, em);
    }
    const graceMins = shiftType?.graceMinutes ?? Number(policyMap.get('custom.gracePeriodMins') ?? 10);
    const requiredMinutes = Math.round((shiftEnd.getTime() - shiftStart.getTime()) / 60000);

    const isFlexible = shiftType?.isFlexible ?? policyMap.get('custom.flexiTime') === 'true';
    const coreStartStr = shiftType?.coreHoursStart ?? policyMap.get('custom.coreHoursStart') ?? null;
    const coreEndStr = shiftType?.coreHoursEnd ?? policyMap.get('custom.coreHoursEnd') ?? null;
    let coreStart: Date | null = null;
    let coreEnd: Date | null = null;
    if (isFlexible && coreStartStr && coreEndStr) {
      const [csH, csM] = coreStartStr.split(':').map(Number);
      const [ceH, ceM] = coreEndStr.split(':').map(Number);
      coreStart = zonedDateTime(tz, wall.y, wall.m, wall.d, csH || 0, csM || 0);
      coreEnd = zonedDateTime(tz, wall.y, wall.m, wall.d, ceH || 0, ceM || 0);
    }

    return {
      assignment,
      shift,
      shiftType,
      policyMap,
      timezone: tz,
      shiftStart,
      shiftEnd,
      coreStart,
      coreEnd,
      graceMins,
      requiredMinutes,
    };
  }

  /** Company override / global fallback for `custom.secondSaturdayOff`. */
  private async secondSaturdayOffResolver() {
    const [policies, globalPolicy] = await Promise.all([
      this.prisma.attendancePolicy.findMany({
        where: { key: 'custom.secondSaturdayOff' },
        select: { companyId: true, value: true },
      }),
      this.prisma.attendancePolicy.findFirst({
        where: { key: 'custom.secondSaturdayOff' },
        select: { value: true },
      }),
    ]);
    const byCompany = new Map(policies.map((p) => [p.companyId, p.value === 'true']));
    return (companyId?: string | null) =>
      byCompany.has(companyId ?? '') ? byCompany.get(companyId ?? '')! : globalPolicy?.value === 'true';
  }

  /**
   * Derived display flags for a weekly-off punch. Stored punches are never rewritten;
   * the raw `status`/`lateMinutes` stay in the DB for audit, but the UI must not show
   * an off-day punch as a late or half-LOP.
   */
  private annotateOffDayLog(log: any, employee: any, secondSatOffFor: (companyId?: string | null) => boolean) {
    const off = isEmployeeWeeklyOff({
      date: log.date,
      workingDaysPerWeek: employee?.workingDaysPerWeek ?? 5,
      employeeRule: employee?.saturdayOffRule,
      effectiveFrom: employee?.saturdayOffEffectiveFrom,
      companySecondSatOff: secondSatOffFor(employee?.companyId),
    });
    if (!off) return log;

    return {
      ...log,
      isWeeklyOff: true,
      offDayWorked: Boolean(log.checkIn),
      lateLop: false,
      lateStatus: log.checkIn ? null : log.lateStatus,
      lateMinutes: log.checkIn ? 0 : log.lateMinutes,
    };
  }

  async checkIn(
    companyId: string,
    employeeId: string,
    method: string,
    lat?: number,
    lng?: number,
    userId?: string,
    macAddress?: string,
    photoUrl?: string,
    locationAccuracy?: number,
  ) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: { company: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (!groupWide && employee.companyId !== companyId) throw new ForbiddenException('Employee does not belong to this company');

    const targetCompanyId = employee.companyId || companyId;
    const today = new Date();
    const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const safePhotoUrl = validateCheckInPhoto(photoUrl);

    const hasLat = lat != null;
    const hasLng = lng != null;
    if (hasLat !== hasLng || (hasLat && (!Number.isFinite(lat) || lat < -90 || lat > 90)) || (hasLng && (!Number.isFinite(lng) || lng < -180 || lng > 180))) {
      throw new BadRequestException('Invalid GPS coordinates');
    }

    // Geofence compliance uses the employee override when configured, otherwise the
    // company-wide office location. `useCompanyGeofence` lets an employee inherit the
    // office centre but still carry their own (typically larger/smaller) radius.
    const company = employee.company;
    const useCompany = employee.useCompanyGeofence !== false;
    const effLat = !useCompany && employee.geofenceLat != null ? employee.geofenceLat : company.geofenceLat;
    const effLng = !useCompany && employee.geofenceLng != null ? employee.geofenceLng : company.geofenceLng;
    const effRadius = employee.geofenceRadius ?? company.geofenceRadius ?? 500;

    let isWithinGeofence: boolean | null = null;
    let distanceMeters: number | null = null;
    if (lat != null && lng != null && effLat != null && effLng != null) {
      distanceMeters = Math.round(haversineDistance(lat, lng, effLat, effLng) * 100) / 100;
      isWithinGeofence = distanceMeters <= effRadius;
    }

    // Determine if late — compare to assigned shift start time + grace
    const ctx = await this.resolveShiftContext(targetCompanyId, employeeId, today);
    const policyMap = ctx?.policyMap ?? await this.getPolicyMap(targetCompanyId);
    const geoRequired =
      ['yes', 'true'].includes((policyMap.get('geo') ?? '').trim().toLowerCase()) ||
      policyMap.get('custom.requireGpsOnCheckIn') === 'true';
    const blockOutside = policyMap.get('custom.blockOutsideGeofence') === 'true';
    if (method !== 'manual') {
      if (policyMap.get('custom.requireCheckInPhoto') !== 'false' && !safePhotoUrl) {
        throw new BadRequestException('Check-in photo is required');
      }
      if ((geoRequired || (blockOutside && effLat != null && effLng != null)) && (lat == null || lng == null)) {
        throw new BadRequestException('GPS location is required for check-in');
      }
      if (blockOutside && effLat != null && effLng != null && isWithinGeofence === false) {
        throw new ForbiddenException(
          `Check-in blocked: you are ${Math.round(distanceMeters ?? 0)}m from the allowed location (limit: ${effRadius}m)`,
        );
      }
    }

    let status = 'present';
    let lateMinutes = 0;
    let lateStatus: string | null = null;
    if (ctx) {
      const punchTime = today.getTime();
      const lateAfter = (ctx.coreStart ?? ctx.shiftStart).getTime() + ctx.graceMins * 60000;

      if (punchTime > lateAfter) {
        status = 'late';
        lateStatus = 'late';
        lateMinutes = Math.max(0, Math.round((punchTime - lateAfter) / 60000));
      } else {
        lateStatus = 'on_time';
        lateMinutes = 0;
      }
    }

    // Rule 3 — recurring weekly-off marking. Sunday is off for every sub-7-day
    // workweek; Saturday follows the employee's effective 2nd/4th-Saturday rule
    // (or the company fallback). A punch on an off day is attendance evidence,
    // never a "late" — monthly and payroll calendars already exclude these days.
    const weeklyOff = isEmployeeWeeklyOff({
      date: today,
      workingDaysPerWeek: employee.workingDaysPerWeek,
      employeeRule: (employee as any).saturdayOffRule,
      effectiveFrom: (employee as any).saturdayOffEffectiveFrom,
      companySecondSatOff: policyMap.get('custom.secondSaturdayOff') === 'true',
    });
    if (weeklyOff) {
      status = 'present';
      lateStatus = null;
      lateMinutes = 0;
    }

    // Prevent duplicate check-in: if a check-in already exists for today, return it.
    // An auto-marked absent row (status 'absent', no check-in) is upgraded to a real
    // check-in so a late punch is never swallowed by the nightly absent marking.
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    const existingLog = await this.prisma.attendanceLog.findFirst({
      where: { employeeId, date: { gte: startOfDay, lt: endOfDay } },
    });
    let savedLog: any;
    if (existingLog) {
      if (existingLog.checkIn) {
        return existingLog;
      }
      savedLog = await this.prisma.attendanceLog.update({
        where: { id: existingLog.id },
        data: {
          checkIn: new Date(),
          method,
          ...(macAddress ? { macAddress } : {}),
          latitude: lat,
          longitude: lng,
          ...(locationAccuracy != null ? { locationAccuracy } : {}),
          ...(distanceMeters != null ? { distanceMeters } : {}),
          ...(safePhotoUrl ? { checkInPhotoUrl: safePhotoUrl, checkInPhotoCapturedAt: new Date() } : {}),
          isWithinGeofence,
          status,
          lateMinutes,
          lateStatus,
          attendanceStatus: weeklyOff ? 'WEEKLY_OFF' : null,
          isWeeklyOff: weeklyOff,
          // A previously auto-marked absent row must also get its shift snapshot
          // when it is upgraded to a real check-in.
          shiftId: existingLog.shiftId ?? ctx?.shift?.id ?? null,
          shiftStart: existingLog.shiftStart ?? ctx?.shift?.startTime ?? null,
          shiftEnd: existingLog.shiftEnd ?? ctx?.shift?.endTime ?? null,
          requiredMinutes: existingLog.requiredMinutes ?? ctx?.requiredMinutes ?? null,
        },
      });
    } else {
      try {
        savedLog = await this.prisma.attendanceLog.create({
          data: {
            employeeId,
            date: startOfDay,
            checkIn: new Date(),
            method,
            ...(macAddress ? { macAddress } : {}),
            latitude: lat,
            longitude: lng,
            ...(locationAccuracy != null ? { locationAccuracy } : {}),
            ...(distanceMeters != null ? { distanceMeters } : {}),
            ...(safePhotoUrl ? { checkInPhotoUrl: safePhotoUrl, checkInPhotoCapturedAt: new Date() } : {}),
            status,
            isWithinGeofence,
            shiftId: ctx?.shift?.id ?? null,
            shiftStart: ctx?.shift?.startTime ?? null,
            shiftEnd: ctx?.shift?.endTime ?? null,
            requiredMinutes: ctx?.requiredMinutes ?? null,
            checkoutType: 'NORMAL',
            lateMinutes,
            lateStatus,
            attendanceStatus: weeklyOff ? 'WEEKLY_OFF' : null,
            isWeeklyOff: weeklyOff,
          },
        });
      } catch (err: any) {
        if (err.code === 'P2002' || err.message?.includes('Unique') || err.message?.includes('Duplicate')) {
          const raceLog = await this.prisma.attendanceLog.findFirst({
            where: { employeeId, date: { gte: startOfDay, lt: endOfDay } },
          });
          if (raceLog) return raceLog;
        }
        throw err;
      }
    }

    if ((safePhotoUrl || lat != null || isWithinGeofence === false) && this.prisma.attendanceAudit?.create) {
      await this.prisma.attendanceAudit.create({
        data: {
          companyId: targetCompanyId,
          employeeId,
          attendanceLogId: savedLog.id,
          action: isWithinGeofence === false ? 'GEOFENCE_OUT_OF_RANGE' : 'CHECK_IN_EVIDENCE',
          actorId: userId ?? null,
          actorRole: 'employee',
          notes: `Check-in (${method}): gps=${lat != null && lng != null ? `${lat},${lng}` : 'none'}, accuracy=${locationAccuracy ?? '-'}m, distance=${distanceMeters ?? '-'}m (limit ${effRadius}m), photo=${safePhotoUrl ? 'yes' : 'no'}`,
        },
      }).catch(() => undefined);
    }

    return savedLog;
  }

  async checkOut(
    companyId: string,
    logId: string,
    userId: string,
    opts?: { reportContent?: string; pendingWork?: string; cc?: string | string[]; lat?: number; lng?: number },
  ) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    const log = await this.prisma.attendanceLog.findUnique({
      where: { id: logId },
      include: { employee: true, dailyWorkReport: { select: { id: true } } },
    });
    if (!log) throw new NotFoundException('Attendance log not found');
    if (!groupWide && log.employee.companyId !== companyId) throw new ForbiddenException('Attendance log does not belong to this company');
    if (log.checkOut) throw new ConflictException('Already checked out for this date');

    const targetCompanyId = log.employee.companyId || companyId;
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.employeeId && user.employeeId !== log.employeeId) {
      throw new ForbiddenException('Cannot check out for another employee');
    }

    // Read policy map. Extra hours are calculated strictly against the snapshotted shift
    // duration (`requiredMinutes`); employees with no shift assigned earn 0.
    const ctx = await this.resolveShiftContext(targetCompanyId, log.employeeId, new Date());
    const policyMap = ctx ? ctx.policyMap : await this.getPolicyMap(targetCompanyId);
    const required = log.requiredMinutes ?? ctx?.requiredMinutes ?? null;

    const reportContent = opts?.reportContent?.trim();
    if (opts?.cc !== undefined) {
      validateEmailList(parseEmailList(opts.cc));
    }
    if (policyMap.get('custom.requireDailyWorkReport') === 'true' && !reportContent && !log.dailyWorkReport) {
      throw new BadRequestException('Please submit your daily work report before checking out');
    }

    const checkIn = log.checkIn ? log.checkIn.getTime() : Date.now();
    const checkOutAt = new Date();
    const workedMinutes = Math.max(0, Math.round((checkOutAt.getTime() - checkIn) / 60000));
    const creditedPermMinutes = await getApprovedPermissionMinutesForLog(this.prisma, {
      employeeId: log.employeeId,
      date: log.date,
      checkIn: log.checkIn ?? new Date(checkIn),
      checkOut: checkOutAt,
      timeZone: ctx?.timezone || 'UTC',
    });
    const extraMinutes = computeShiftExtraMinutes(workedMinutes, required, creditedPermMinutes);

    // Rule 2 — compare worked duration (plus non-overlapping approved permission) with shift duration
    let attendanceStatus: string | null = log.attendanceStatus ?? null;
    const incompleteEnabled = policyMap.get('custom.incompleteShiftEnabled') !== 'false';
    if (required && required > 0) {
      const thresholdPct = Number(policyMap.get('custom.incompleteShiftThresholdPct') ?? 100);
      const effectiveMinutes = workedMinutes + creditedPermMinutes;
      const complete = effectiveMinutes * 100 >= required * thresholdPct;
      if (complete) {
        attendanceStatus = 'FULL_DAY_PRESENT';
      } else if (incompleteEnabled) {
        attendanceStatus = policyMap.get('custom.incompleteShiftStatus') ?? 'OFF_DAY_OR_INCOMPLETE';
      }
    }

    const tx: any[] = [
      this.prisma.attendanceLog.update({
        where: { id: logId },
        data: {
          checkOut: checkOutAt,
          overtimeMinutes: extraMinutes,
          extraMinutes,
          workedMinutes,
          attendanceStatus,
          checkoutType: 'NORMAL',
        },
      }),
    ];

    // Daily work report submitted together with the checkout. Stored in its own table
    // (unique per employee + day) so editing attendance can never destroy the report.
    if (reportContent) {
      tx.push(
        this.prisma.dailyWorkReport.upsert({
          where: { employeeId_date: { employeeId: log.employeeId, date: log.date } },
          create: {
            companyId: targetCompanyId,
            employeeId: log.employeeId,
            attendanceLogId: logId,
            date: log.date,
            content: reportContent,
            status: 'submitted',
          },
          update: {
            attendanceLogId: logId,
            content: reportContent,
            status: 'amended',
          },
        }),
      );
    }

    // Rule 3 — valid (completed) weekly-off Saturday work earns a Comp Off credit
    // (`log.isWeeklyOff` is set for whichever Saturday the employee's rule marks off)
    const creditAmount = Number(policyMap.get('custom.secondSaturdayCompOffCredit') ?? 1);
    if (log.isWeeklyOff && attendanceStatus === 'FULL_DAY_PRESENT' && !log.compOffCredited && creditAmount > 0) {
      tx.push(
        this.prisma.compOffBalance.create({
          data: {
            companyId: targetCompanyId,
            employeeId: log.employeeId,
            attendanceLogId: logId,
            sourceType: 'SECOND_SATURDAY',
            creditAmount,
            consumedAmount: 0,
            status: 'AVAILABLE',
          },
        }),
        this.prisma.attendanceAudit.create({
          data: {
            companyId: targetCompanyId,
            employeeId: log.employeeId,
            attendanceLogId: logId,
            action: 'COMP_OFF_CREDIT',
            toValue: `${creditAmount}`,
            notes: `Weekly-off work — ${creditAmount} Comp Off day(s) credited`,
          },
        }),
      );
      tx.push(
        this.prisma.attendanceLog.update({
          where: { id: logId },
          data: { compOffCredited: true },
        }),
      );
    }

    const txResults = await this.prisma.$transaction(tx);

    // Post-commit immutable report snapshot + idempotent email queue enqueue.
    // Checkout NEVER blocks on or fails because of external email provider delivery.
    if (this.emailDeliveryQueue) {
      void this.emailDeliveryQueue
        .enqueueCheckoutReport({
          attendanceLogId: logId,
          remarksOverride: reportContent,
          pendingWorkOverride: opts?.pendingWork,
        })
        .catch(() => undefined);
    } else if (this.dailyReportMailer) {
      let reportId: string | undefined = reportContent
        ? (txResults[1]?.id as string | undefined)
        : log.dailyWorkReport?.id;
      if (!reportId) {
        const existingReport = await this.prisma.dailyWorkReport.findUnique({
          where: { employeeId_date: { employeeId: log.employeeId, date: log.date } },
          select: { id: true },
        });
        reportId = existingReport?.id;
      }
      if (reportId) {
        void this.dailyReportMailer
          .sendForReport(reportId, opts?.cc !== undefined ? { ccOverride: opts.cc } : undefined)
          .catch(() => undefined);
      }
    }

    return txResults;
  }

  /**
   * "No Work" checkout. The employee leaves without having work assigned for the
   * remainder of the day. Server-side enforcement: this action is only available at
   * or after 18:30 in the company's timezone, for everyone (independent of shift).
   * Admin + HR are notified and an audit row is written; attendance data is kept.
   */
  async checkOutNoWork(companyId: string, logId: string, userId: string, reason: string) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    const log = await this.prisma.attendanceLog.findUnique({ where: { id: logId }, include: { employee: true } });
    if (!log) throw new NotFoundException('Attendance log not found');
    if (!groupWide && log.employee.companyId !== companyId) throw new ForbiddenException('Attendance log does not belong to this company');
    if (log.checkOut) throw new ConflictException('Already checked out for this date');
    if (!reason?.trim() || reason.trim().length < 3) {
      throw new BadRequestException('A short reason is required for a No Work checkout');
    }

    const targetCompanyId = log.employee.companyId || companyId;
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.employeeId && user.employeeId !== log.employeeId) {
      throw new ForbiddenException('Cannot check out for another employee');
    }

    const company = await this.prisma.company.findUnique({
      where: { id: targetCompanyId },
      select: { timezone: true, name: true, displayName: true },
    });
    const tz = company?.timezone || 'Asia/Kolkata';
    const now = new Date();
    const wall = zonedWallClock(tz, now);
    const cutoffMinutes = NO_WORK_CUTOFF_MINUTES; // 18:30 — mandatory for every employee
    if (wall.hh * 60 + wall.mm < cutoffMinutes) {
      throw new BadRequestException(
        `No Work checkout is only allowed after 6:30 PM (${String(wall.hh).padStart(2, '0')}:${String(wall.mm).padStart(2, '0')} now).`,
      );
    }

    const ctx = await this.resolveShiftContext(targetCompanyId, log.employeeId, now);
    const required = log.requiredMinutes ?? ctx?.requiredMinutes ?? null;
    const checkIn = log.checkIn ? log.checkIn.getTime() : now.getTime();
    const workedMinutes = Math.max(0, Math.round((now.getTime() - checkIn) / 60000));

    // A No Work checkout means the employee had no further work assigned, NOT that the
    // day was a holiday. Presence/incomplete status is still derived from the shift
    // snapshot so the day keeps counting correctly; only the extra hours are zeroed.
    let attendanceStatus: string | null = log.attendanceStatus ?? null;
    if (required && required > 0) {
      const policyMap = ctx ? ctx.policyMap : new Map<string, string>();
      const thresholdPct = Number(policyMap.get('custom.incompleteShiftThresholdPct') ?? 100);
      const complete = workedMinutes * 100 >= required * thresholdPct;
      const incompleteEnabled = policyMap.get('custom.incompleteShiftEnabled') !== 'false';
      if (complete) {
        attendanceStatus = 'FULL_DAY_PRESENT';
      } else if (incompleteEnabled) {
        attendanceStatus = policyMap.get('custom.incompleteShiftStatus') ?? 'OFF_DAY_OR_INCOMPLETE';
      }
    }

    const updated = await this.prisma.$transaction([
      this.prisma.attendanceLog.update({
        where: { id: logId },
        data: {
          checkOut: now,
          workedMinutes,
          attendanceStatus,
          // A No Work checkout never earns extra hours.
          extraMinutes: 0,
          overtimeMinutes: 0,
          checkoutType: 'NO_WORK',
          noWorkReason: reason.trim(),
        },
      }),
      this.prisma.attendanceAudit.create({
        data: {
          companyId: targetCompanyId,
          employeeId: log.employeeId,
          attendanceLogId: logId,
          action: 'NO_WORK_CHECKOUT',
          fromValue: log.checkIn ? log.checkIn.toISOString() : null,
          toValue: now.toISOString(),
          actorId: userId,
          actorRole: 'employee',
          notes: `No Work checkout at ${String(wall.hh).padStart(2, '0')}:${String(wall.mm).padStart(2, '0')}. Reason: ${reason.trim()}`,
        },
      }),
    ]);

    // Best-effort notifications — never fail the checkout because of a notification.
    const empName = `${log.employee.firstName} ${log.employee.lastName ?? ''}`.trim();
    const message = `${empName} (${log.employee.employeeCode}) used No Work checkout at ${String(wall.hh).padStart(2, '0')}:${String(wall.mm).padStart(2, '0')}. Reason: ${reason.trim()}`;
    try {
      await this.notifications.create({
        companyId: targetCompanyId,
        type: 'ATTENDANCE_NO_WORK_CHECKOUT',
        title: 'No Work Checkout',
        message,
        priority: 'high',
        referenceType: 'ATTENDANCE_LOG',
        referenceId: logId,
        audience: 'ADMIN',
      });
      await this.notifications.create({
        companyId: targetCompanyId,
        type: 'ATTENDANCE_NO_WORK_CHECKOUT',
        title: 'No Work Checkout',
        message,
        priority: 'high',
        referenceType: 'ATTENDANCE_LOG',
        referenceId: logId,
        audience: 'HR',
      });
    } catch {
      // Ignore notification failures.
    }

    if (this.emailDeliveryQueue) {
      void this.emailDeliveryQueue
        .enqueueCheckoutReport({
          attendanceLogId: logId,
        })
        .catch(() => undefined);
    } else if (this.dailyReportMailer) {
      const existingReport = await this.prisma.dailyWorkReport.findUnique({
        where: { employeeId_date: { employeeId: log.employeeId, date: log.date } },
        select: { id: true },
      });
      if (existingReport?.id) {
        void this.dailyReportMailer.sendForReport(existingReport.id).catch(() => undefined);
      }
    }

    return updated[0];
  }

  /** Rule 1 — live shift status + remaining hours computed from authoritative server time */
  async getTodayStatus(companyId: string, employeeId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
      select: { id: true, workingDaysPerWeek: true, companyId: true, saturdayOffRule: true, saturdayOffEffectiveFrom: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const now = new Date();
    const targetCompanyId = employee.companyId || companyId;
    const [ctx, companyInfo] = await Promise.all([
      this.resolveShiftContext(targetCompanyId, employeeId, now),
      this.prisma.company.findUnique({ where: { id: targetCompanyId }, select: { timezone: true } }),
    ]);
    const policyMap = ctx?.policyMap ?? await this.getPolicyMap(targetCompanyId);
    const tz = ctx?.timezone || companyInfo?.timezone || 'Asia/Kolkata';
    const wallNow = zonedWallClock(tz, now);
    const noWorkAllowed = wallNow.hh * 60 + wallNow.mm >= NO_WORK_CUTOFF_MINUTES;
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    const log = await this.prisma.attendanceLog.findFirst({
      where: { employeeId, date: { gte: startOfDay, lt: endOfDay } },
      include: { dailyWorkReport: { select: { id: true, content: true, status: true, submittedAt: true, updatedAt: true } } },
    });

    const shiftStart = ctx?.shiftStart ?? null;
    const shiftEnd = ctx?.shiftEnd ?? null;
    const required = ctx?.requiredMinutes ?? null;
    let remainingMinutes: number | null = null;
    if (ctx && shiftStart && shiftEnd) {
      // Remaining is time until shift end, never exceeding the shift duration —
      // before the shift begins it reads the full required time (not hours until 19:00).
      const untilEnd = Math.max(0, Math.round((shiftEnd.getTime() - now.getTime()) / 60000));
      const capped = required != null ? Math.min(untilEnd, required) : untilEnd;
      if (!log?.checkIn) {
        remainingMinutes = capped;
      } else if (!log.checkOut && now.getTime() < shiftEnd.getTime()) {
        remainingMinutes = capped;
      } else {
        remainingMinutes = 0;
      }
    }

    const workedMinutes = log?.checkIn
      ? Math.max(0, Math.round(((log.checkOut?.getTime() ?? now.getTime()) - log.checkIn.getTime()) / 60000))
      : null;

    const checkOutMissing = Boolean(log?.checkIn && !log?.checkOut);

    // All recurring weekly offs drive the badge: Sunday (sub-7-day workweeks) and
    // Saturdays per the employee's effective 2nd/4th-Saturday rule or company fallback.
    const weeklyOffParams = {
      date: now,
      workingDaysPerWeek: employee.workingDaysPerWeek,
      employeeRule: employee.saturdayOffRule,
      effectiveFrom: employee.saturdayOffEffectiveFrom,
      companySecondSatOff: policyMap.get('custom.secondSaturdayOff') === 'true',
    };
    const todaySaturdayOff = ctx ? resolveSaturdayWeeklyOff(weeklyOffParams) : { isOff: false, rule: null };
    const todayIsWeeklyOff = isEmployeeWeeklyOff(weeklyOffParams);
    const todayWeeklyOffLabel = todayIsWeeklyOff
      ? todaySaturdayOff.isOff
        ? saturdayOffLabel(todaySaturdayOff.rule)
        : now.getDay() === 0
          ? 'Sunday'
          : 'Weekly Off'
      : null;

    return {
      date: startOfDay,
      serverNow: now,
      log,
      shiftId: ctx?.shift?.id ?? null,
      shiftName: ctx?.shift?.name ?? null,
      shiftStartTime: ctx?.shift?.startTime ?? null,
      shiftEndTime: ctx?.shift?.endTime ?? null,
      shiftStart: shiftStart ?? null,
      shiftEnd: shiftEnd ?? null,
      requiredMinutes: ctx?.requiredMinutes ?? null,
      graceMinutes: ctx?.graceMins ?? null,
      isFlexible: ctx ? (ctx.shiftType?.isFlexible ?? ctx.policyMap.get('custom.flexiTime') === 'true') : false,
      isWeeklyOff: Boolean(log?.isWeeklyOff) || todayIsWeeklyOff,
      todayIsSecondSaturday: todayWeeklyOffLabel === '2nd Saturday',
      todayWeeklyOffLabel,
      // The employee's Saturday-off setup, for the dashboard's "Week Off" line. `effectiveToday`
      // is the rule actually in force (it still follows the company policy before a future
      // `effectiveFrom`), while `configuredRule` / `effectiveFrom` describe the pending switch.
      saturdayOff: {
        configuredRule: parseSaturdayOffRule(employee.saturdayOffRule),
        effectiveToday: todaySaturdayOff.rule,
        effectiveFrom: employee.saturdayOffEffectiveFrom ?? null,
      },
      workedMinutes,
      remainingMinutes,
      lateStatus: todayIsWeeklyOff ? null : log?.lateStatus ?? null,
      lateMinutes: todayIsWeeklyOff ? 0 : log?.lateMinutes ?? null,
      attendanceStatus: log?.attendanceStatus ?? null,
      checkIn: log?.checkIn ?? null,
      checkOut: log?.checkOut ?? null,
      checkOutMissing,
      status: log?.status ?? null,
      overtimeMinutes: log?.overtimeMinutes ?? 0,
      extraMinutes: log?.extraMinutes ?? 0,
      checkoutType: log?.checkoutType ?? 'NORMAL',
      noWorkReason: log?.noWorkReason ?? null,
      noWorkCutoff: '18:30',
      noWorkAllowed,
      companyTimezone: tz,
      todayReport: (log as any)?.dailyWorkReport ?? null,
      requireDailyWorkReport: policyMap.get('custom.requireDailyWorkReport') === 'true',
      requireCheckInPhoto: policyMap.get('custom.requireCheckInPhoto') !== 'false',
      requireGps:
        ['yes', 'true'].includes((policyMap.get('geo') ?? '').trim().toLowerCase()) ||
        policyMap.get('custom.requireGpsOnCheckIn') === 'true' ||
        policyMap.get('custom.blockOutsideGeofence') === 'true',
      blockOutsideGeofence: policyMap.get('custom.blockOutsideGeofence') === 'true',
      extraThresholdMinutes: ctx?.requiredMinutes ?? log?.requiredMinutes ?? null,
      regularizationStatus: log?.regularizationStatus ?? null,
      compOffCredited: Boolean(log?.compOffCredited),
    };
  }

  /** Manual punch (HR or self-service) — creates/updates a log for a specific date */
  async manualPunch(companyId: string, employeeId: string, date: string, time: string, type: 'IN' | 'OUT', reason?: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
    });
    if (!employee) throw new NotFoundException('Employee not found');

    const targetCompanyId = employee.companyId || companyId;
    const company = await this.prisma.company.findUnique({ where: { id: targetCompanyId }, select: { timezone: true } });
    const tz = company?.timezone || 'UTC';

    const day = new Date(`${date}T00:00:00Z`);
    if (isNaN(day.getTime())) throw new BadRequestException('Invalid date');
    const [h, m] = time.split(':').map(Number);
    if (isNaN(h) || isNaN(m)) throw new BadRequestException('Invalid time');
    const y = day.getUTCFullYear();
    const mo = day.getUTCMonth();
    const d = day.getUTCDate();
    const ts = zonedDateTime(tz, y, mo, d, h, m);

    const wall = zonedWallClock(tz, new Date());
    const diffMin = Math.abs(h * 60 + m - (wall.hh * 60 + wall.mm));
    if (diffMin > 5) {
      throw new BadRequestException('Submitted time deviates from server time by more than 5 minutes');
    }
    // Defensive guard — a future wall-clock date/time (e.g. a month offset bug in a
    // client) would make worked-hours negative and corrupt reports. Reject it.
    if (ts.getTime() > Date.now() + 6 * 60 * 1000) {
      throw new BadRequestException('Punch time cannot be in the future');
    }
    const dayStart = zonedDateTime(tz, y, mo, d, 0, 0);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

    const existing = await this.prisma.attendanceLog.findFirst({
      where: { employeeId, date: { gte: dayStart, lt: dayEnd } },
    });

    if (type === 'IN') {
      if (existing?.checkIn) throw new ConflictException('Check-in already exists for this date');
      if (existing) {
        return this.prisma.attendanceLog.update({
          where: { id: existing.id },
          data: { checkIn: ts, method: 'manual', regularizationNote: reason || null, regularizationStatus: 'pending' },
        });
      }
      try {
        return await this.prisma.attendanceLog.create({
          data: {
            employeeId,
            date: dayStart,
            checkIn: ts,
            method: 'manual',
            status: 'present',
            regularizationNote: reason || null,
            regularizationStatus: 'pending',
          },
        });
      } catch (err: any) {
        if (err.code === 'P2002' || err.message?.includes('Unique') || err.message?.includes('Duplicate')) {
          const raceLog = await this.prisma.attendanceLog.findFirst({
            where: { employeeId, date: { gte: dayStart, lt: dayEnd } },
          });
          if (raceLog) return raceLog;
        }
        throw err;
      }
    }

    if (!existing?.checkIn) throw new BadRequestException('No check-in exists for this date');
    const durationMins = Math.max(0, Math.round((ts.getTime() - existing.checkIn.getTime()) / 60000));
    const ctx = await this.resolveShiftContext(targetCompanyId, employeeId, existing.date);
    const required = existing.requiredMinutes ?? ctx?.requiredMinutes ?? null;
    const creditedPermMinutes = await getApprovedPermissionMinutesForLog(this.prisma, {
      employeeId,
      date: existing.date,
      checkIn: existing.checkIn,
      checkOut: ts,
      timeZone: tz,
    });
    const extraMinutes = computeShiftExtraMinutes(durationMins, required, creditedPermMinutes);
    return this.prisma.attendanceLog.update({
      where: { id: existing.id },
      data: {
        checkOut: ts,
        workedMinutes: durationMins,
        extraMinutes,
        overtimeMinutes: extraMinutes,
        regularizationNote: reason || null,
        regularizationStatus: 'pending',
      },
    });
  }

  async listForEmployee(companyId: string, employeeId: string, from?: string, to?: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({ where: groupWide ? { id: employeeId } : { id: employeeId, companyId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const logs = await this.prisma.attendanceLog.findMany({
      where: {
        employeeId,
        ...(from || to ? { date: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      },
      include: {
        dailyWorkReport: {
          select: { id: true, content: true, status: true, submittedAt: true, updatedAt: true },
        },
      },
      orderBy: { date: 'desc' },
    });
    if (logs.length === 0) return logs;

    const secondSatOffFor = await this.secondSaturdayOffResolver();
    return logs.map((log) => this.annotateOffDayLog(log, employee, secondSatOffFor));
  }

  async listForCompany(companyId: string, date?: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const day = date ? new Date(date) : new Date();
    const startOfDay = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);

    const employeeScope = groupWide
      ? { isSystem: false, status: { not: 'ex-employee' } }
      : { companyId, isSystem: false, status: { not: 'ex-employee' } };

    const [logs, halfDayLeaves] = await Promise.all([
      this.prisma.attendanceLog.findMany({
        where: {
          employee: employeeScope,
          date: { gte: startOfDay, lt: endOfDay },
        },
        include: {
          employee: {
            select: {
              firstName: true, lastName: true, employeeCode: true,
              department: { select: { name: true } },
              company: { select: { name: true, displayName: true } },
            },
          },
          dailyWorkReport: {
            select: { id: true, content: true, status: true, submittedAt: true, updatedAt: true },
          },
        },
        orderBy: { checkIn: 'asc' },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          status: 'approved',
          isHalfDay: true,
          employee: employeeScope,
          startDate: { lte: endOfDay },
          endDate: { gte: startOfDay },
        },
        include: {
          employee: {
            select: {
              firstName: true, lastName: true, employeeCode: true,
              department: { select: { name: true } },
              company: { select: { name: true, displayName: true } },
            },
          },
        },
      }),
    ]);

    const loggedEmployeeIds = new Set(logs.map((l) => l.employeeId));
    const halfDayEmployeeIds = new Set(halfDayLeaves.map((l) => l.employeeId));

    const OVERRIDE_INCOMPLETE = HALF_DAY_ATTENDANCE_STATUSES;

    const enrichedLogs = logs.map((l) => {
      if (halfDayEmployeeIds.has(l.employeeId)) {
        return { ...l, status: 'half_day_leave' };
      }
      if (l.checkOut && OVERRIDE_INCOMPLETE.has(String(l.attendanceStatus ?? '').trim().toUpperCase())) {
        return { ...l, status: 'half_day_leave' };
      }
      return l;
    });

    const halfDayEntries = halfDayLeaves
      .filter((l) => !loggedEmployeeIds.has(l.employeeId))
      .map((l) => ({
        id: `halfday-${l.id}`,
        employeeId: l.employeeId,
        date: startOfDay,
        checkIn: null,
        checkOut: null,
        status: 'half_day_leave' as const,
        method: null,
        employee: l.employee,
      }));

    return [...enrichedLogs, ...halfDayEntries].sort((a: any, b: any) => {
      if (a.checkIn && b.checkIn) return new Date(a.checkIn).getTime() - new Date(b.checkIn).getTime();
      if (a.checkIn) return -1;
      if (b.checkIn) return 1;
      return 0;
    });
  }

  /** Shared core for listAbsent + markAbsentForDate. Resolves the active employees who
   *  should count as absent for a date: no check-in log that day, not on an approved
   *  full/half-day leave, a working day (per workingDaysPerWeek), and not a company
   *  holiday or weekly-off/second-Saturday. Employees already carrying an auto-marked
   *  absent row still qualify (they have no check-in) so they remain visible. */
  private async computeAbsentForDate(companyId: string, day: Date, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const holidayFilter = groupWide ? undefined : await holidayCompanyFilter(this.prisma, companyId);
    const startOfDay = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    const dow = day.getDay();

    const [checkedLogs, employees, approvedLeaves, holidaysList, policies, assignments] = await Promise.all([
      this.prisma.attendanceLog.findMany({
        where: {
          ...(groupWide ? { employee: { isSystem: false } } : { employee: { companyId, isSystem: false } }),
          date: { gte: startOfDay, lt: endOfDay },
        },
        select: { employeeId: true, checkIn: true },
      }),
      this.prisma.employee.findMany({
        where: {
          ...(groupWide ? {} : { companyId }),
          status: 'active',
          isSystem: false,
        },
        select: {
          id: true, firstName: true, lastName: true, employeeCode: true, workingDaysPerWeek: true,
          saturdayOffRule: true, saturdayOffEffectiveFrom: true,
          company: { select: { name: true, displayName: true } },
          department: { select: { name: true } },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          status: 'approved',
          ...(groupWide ? { employee: { isSystem: false } } : { employee: { companyId, isSystem: false } }),
          startDate: { lte: endOfDay },
          endDate: { gte: startOfDay },
        },
        select: { employeeId: true, isHalfDay: true },
      }),
      this.prisma.holiday.findMany({
        where: groupWide ? {} : { companyId: holidayFilter },
        select: { id: true, date: true },
      }),
      this.prisma.attendancePolicy.findMany({
        where: groupWide ? {} : { companyId },
        select: { key: true, value: true },
      }),
      this.prisma.shiftAssignment.findMany({
        where: {
          ...(groupWide ? { employee: { isSystem: false } } : { employee: { companyId, isSystem: false } }),
          effectiveFrom: { lte: startOfDay },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: startOfDay } }],
        },
        include: { shift: { select: { id: true, startTime: true, endTime: true } } },
      }),
    ]);

    const effectiveHolidays = holidaysList;

    const checkedIn = new Set(checkedLogs.filter((l) => l.checkIn != null).map((l) => l.employeeId));
    const fullDayLeaveIds = new Set(approvedLeaves.filter((l) => !l.isHalfDay).map((l) => l.employeeId));
    const halfDayLeaveIds = new Set(approvedLeaves.filter((l) => l.isHalfDay).map((l) => l.employeeId));
    const isHoliday = effectiveHolidays.some((h) => {
      if (!h.date) return true;
      const hd = new Date(h.date);
      if (isNaN(hd.getTime())) return true;
      return (
        (hd.getUTCFullYear() === day.getUTCFullYear() &&
          hd.getUTCMonth() === day.getUTCMonth() &&
          hd.getUTCDate() === day.getUTCDate()) ||
        (hd.getFullYear() === day.getFullYear() &&
          hd.getMonth() === day.getMonth() &&
          hd.getDate() === day.getDate())
      );
    });
    const companySecondSatOff = new Map(policies.map((p) => [p.key, p.value])).get('custom.secondSaturdayOff') === 'true';

    const shiftByEmployee = new Map<string, { id: string; startTime: string; endTime: string }>();
    for (const a of assignments) {
      if (!shiftByEmployee.has(a.employeeId)) {
        shiftByEmployee.set(a.employeeId, { id: a.shift.id, startTime: a.shift.startTime, endTime: a.shift.endTime });
      }
    }

    const absentEmployees = employees
      .filter((e) => {
        if (checkedIn.has(e.id)) return false;
        if (fullDayLeaveIds.has(e.id)) return false;
        if (halfDayLeaveIds.has(e.id)) return false;
        const workDays = e.workingDaysPerWeek ?? 5;
        const isWorkingDay =
          workDays === 7 ? true : workDays === 6 ? dow >= 1 && dow <= 6 : dow >= 1 && dow <= 5;
        if (!isWorkingDay) return false;
        if (isHoliday) return false;
        const saturdayOff = resolveSaturdayWeeklyOff({
          date: startOfDay,
          workingDaysPerWeek: workDays,
          employeeRule: e.saturdayOffRule,
          effectiveFrom: e.saturdayOffEffectiveFrom,
          companySecondSatOff,
        });
        if (saturdayOff.isOff) return false;
        return true;
      })
      .map((e) => ({
        id: e.id,
        firstName: e.firstName,
        lastName: e.lastName,
        employeeCode: e.employeeCode,
        companyName: e.company?.displayName || e.company?.name || null,
        department: e.department?.name ?? null,
        workingDaysPerWeek: e.workingDaysPerWeek ?? 5,
        shiftId: shiftByEmployee.get(e.id)?.id ?? null,
        shiftStart: shiftByEmployee.get(e.id)?.startTime ?? null,
        shiftEnd: shiftByEmployee.get(e.id)?.endTime ?? null,
      }));

    return { startOfDay, endOfDay, absentEmployees, fullDayLeaveIds, halfDayLeaveIds, isHoliday };
  }

  /** Persist an absent AttendanceLog row (check-in/check-out null) for every active
   *  employee who has NO log at all for the date but should have been working.
   *  Idempotent: employees with any existing log that day are skipped. Each new row
   *  also writes an AttendanceAudit entry (action AUTO_ABSENT) for traceability. */
  async markAbsentForDate(
    companyId: string,
    date: Date,
    options?: { notes?: string | null; actorRole?: string | null },
  ) {
    const { startOfDay, endOfDay, absentEmployees, isHoliday } = await this.computeAbsentForDate(companyId, date);
    if (isHoliday) {
      // Clean up any stray auto-marked absent logs on holidays (where employee did not check in)
      if (typeof this.prisma.attendanceLog?.deleteMany === 'function') {
        await this.prisma.attendanceLog.deleteMany({
          where: {
            employee: { companyId },
            date: { gte: startOfDay, lt: endOfDay },
            status: 'absent',
            checkIn: null,
          },
        });
      }
      return { date: startOfDay, marked: 0, skipped: 0 };
    }
    if (absentEmployees.length === 0) {
      return { date: startOfDay, marked: 0, skipped: 0 };
    }

    const existingLogs = await this.prisma.attendanceLog.findMany({
      where: {
        employee: { companyId },
        employeeId: { in: absentEmployees.map((e) => e.id) },
        date: { gte: startOfDay, lt: endOfDay },
      },
      select: { employeeId: true },
    });
    const alreadyLogged = new Set(existingLogs.map((l) => l.employeeId));

    const notes = options?.notes ?? 'Auto-marked absent — no check-in';
    const actorRole = options?.actorRole ?? 'SYSTEM';

    const toMark = absentEmployees.filter((e) => !alreadyLogged.has(e.id));
    const skipped = absentEmployees.length - toMark.length;
    let marked = 0;
    if (toMark.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const e of toMark) {
          const log = await tx.attendanceLog.create({
            data: {
              employeeId: e.id,
              date: startOfDay,
              status: 'absent',
              checkIn: null,
              checkOut: null,
              method: null,
              shiftId: e.shiftId,
              shiftStart: e.shiftStart,
              shiftEnd: e.shiftEnd,
              workedMinutes: 0,
              lateMinutes: 0,
              lateStatus: null,
            },
          });
          await tx.attendanceAudit.create({
            data: {
              companyId,
              employeeId: e.id,
              attendanceLogId: log.id,
              action: 'AUTO_ABSENT',
              actorId: null,
              actorRole,
              notes,
            },
          });
          marked++;
        }
      }, { maxWait: 10000, timeout: 30000 });
    }

    return { date: startOfDay, marked, skipped };
  }

  /** Flag open sessions from a past date: logs that have a check-in but no check-out
   *  are marked attendanceStatus = INCOMPLETE so they're not silently treated as full
   *  presence nor left as ambiguous "0 hr" rows. Idempotent and additive (never touches
   *  logs that were already completed or marked OFF_DAY). */
  async markMissingCheckouts(companyId: string, day: Date) {
    const startOfDay = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    const open = await this.prisma.attendanceLog.findMany({
      where: {
        employee: { companyId },
        date: { gte: startOfDay, lt: endOfDay },
        checkIn: { not: null },
        checkOut: null,
      },
      select: { id: true },
    });

    let marked = 0;
    if (open.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const l of open) {
          await tx.attendanceLog.update({
            where: { id: l.id },
            data: { attendanceStatus: 'INCOMPLETE' },
          });
          marked++;
        }
      }, { maxWait: 10000, timeout: 30000 });
    }
    return { date: startOfDay, marked };
  }

  async listAbsent(companyId: string, date?: string, userId?: string) {
    const day = date ? new Date(date) : new Date();
    const { startOfDay, absentEmployees, fullDayLeaveIds, halfDayLeaveIds } =
      await this.computeAbsentForDate(companyId, day, userId);

    return {
      date: startOfDay.toISOString(),
      count: absentEmployees.length,
      onLeaveToday: fullDayLeaveIds.size,
      halfDayToday: halfDayLeaveIds.size,
      employees: absentEmployees.map((e) => ({
        id: e.id,
        name: `${e.firstName} ${e.lastName || ''}`.trim(),
        employeeCode: e.employeeCode,
        companyName: e.companyName ?? null,
        department: e.department ?? null,
        shiftStart: e.shiftStart ?? null,
        shiftEnd: e.shiftEnd ?? null,
      })),
    };
  }

  async listForCompanyMonth(companyId: string, year?: number, month?: number, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const now = new Date();
    const y = year ?? now.getFullYear();
    const m = month ?? now.getMonth() + 1;
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 1);

    const logs = await this.prisma.attendanceLog.findMany({
      where: {
        employee: groupWide
          ? { isSystem: false, status: { not: 'ex-employee' } }
          : { companyId, isSystem: false, status: { not: 'ex-employee' } },
        date: { gte: start, lt: end },
      },
      include: {
        employee: {
          select: {
            firstName: true, lastName: true, employeeCode: true, companyId: true,
            workingDaysPerWeek: true, saturdayOffRule: true, saturdayOffEffectiveFrom: true,
            department: { select: { name: true } },
            company: { select: { name: true, displayName: true } },
          },
        },
        dailyWorkReport: {
          select: { id: true, content: true, status: true, submittedAt: true, updatedAt: true },
        },
      },
      orderBy: [{ date: 'desc' }, { checkIn: 'asc' }],
    });

    if (logs.length === 0) return logs;

    // Monthly late allowance per company (+ global fallback) for lateLop flags.
    const maxLatesPolicies = await this.prisma.attendancePolicy.findMany({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { companyId: true, value: true },
    });
    const maxLatesByCompany = new Map(
      maxLatesPolicies.map((p) => [p.companyId, Number(p.value ?? MAX_LATES_FALLBACK)]),
    );
    const globalMaxLates = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { value: true },
    });
    const allowFor = (empCompanyId?: string | null) =>
      maxLatesByCompany.get(empCompanyId ?? '') ?? Number(globalMaxLates?.value ?? MAX_LATES_FALLBACK);

    const dk = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    // Company/global Saturday-off policy for the employee's own override fallback.
    const [satPolicies, satGlobal] = await Promise.all([
      this.prisma.attendancePolicy.findMany({
        where: { key: 'custom.secondSaturdayOff' },
        select: { companyId: true, value: true },
      }),
      this.prisma.attendancePolicy.findFirst({
        where: { key: 'custom.secondSaturdayOff' },
        select: { value: true },
      }),
    ]);
    const satByCompany = new Map(satPolicies.map((p) => [p.companyId, p.value === 'true']));
    const secondSatOffFor = (companyId?: string | null) =>
      satByCompany.has(companyId ?? '') ? satByCompany.get(companyId ?? '')! : satGlobal?.value === 'true';

    const isOffDayLog = (log: any) =>
      isEmployeeWeeklyOff({
        date: log.date,
        workingDaysPerWeek: log.employee?.workingDaysPerWeek ?? 5,
        employeeRule: log.employee?.saturdayOffRule,
        effectiveFrom: log.employee?.saturdayOffEffectiveFrom,
        companySecondSatOff: secondSatOffFor(log.employee?.companyId),
      });

    // Approved permissions for the month, keyed per employee by local day.
    const approvedPerms = await this.prisma.permissionRequest.findMany({
      where: { date: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) }, status: 'approved' },
      select: { employeeId: true, date: true, fromTime: true, toTime: true, minutes: true },
    });
    const permByEmployee = new Map<string, Map<string, { fromTime: string | null; toTime: string | null; date: string; minutes: number }>>();
    for (const p of approvedPerms) {
      const k = dk(new Date(p.date));
      let byDay = permByEmployee.get(p.employeeId);
      if (!byDay) {
        byDay = new Map();
        permByEmployee.set(p.employeeId, byDay);
      }
      if (!byDay.has(k)) byDay.set(k, { fromTime: p.fromTime, toTime: p.toTime, date: k, minutes: p.minutes });
    }

    // Penalize, per employee, the lates beyond the allowance in chronological order.
    const penalizedByEmployee = new Map<string, Set<string>>();
    const byEmployeeIds = new Map<string, { companyId: string | null; keys: string[] }>();
    for (const log of logs) {
      // Weekly offs (Sunday, configured Saturday) are not working days and must
      // never consume the monthly late allowance or produce a half-LOP flag.
      if (log.status !== 'late' || isOffDayLog(log)) continue;
      const eid = log.employeeId;
      const k = dk(log.date);
      let entry = byEmployeeIds.get(eid);
      if (!entry) {
        entry = { companyId: log.employee?.companyId ?? null, keys: [] };
        byEmployeeIds.set(eid, entry);
      }
      if (!entry.keys.includes(k)) entry.keys.push(k);
    }
    for (const [eid, entry] of byEmployeeIds) {
      const penalty = computeLatePenalty(entry.keys, allowFor(entry.companyId));
      if (penalty.penalizedKeys.size > 0) penalizedByEmployee.set(eid, penalty.penalizedKeys);
    }

    return logs.map((log) => {
      const k = dk(log.date);
      const out: any = { ...log };
      if (isOffDayLog(log)) {
        // Historical rows keep their stored punches; only the derived display
        // flags are corrected so an off-day punch is not shown as "Late / Half LOP".
        out.isWeeklyOff = true;
        out.offDayWorked = Boolean(log.checkIn);
        out.lateLop = false;
        if (log.checkIn) {
          out.lateStatus = null;
          out.lateMinutes = 0;
        }
      } else if (log.status === 'late' && penalizedByEmployee.get(log.employeeId)?.has(k)) {
        out.lateLop = true;
      }
      const perm = permByEmployee.get(log.employeeId)?.get(k);
      if (perm) out.permission = perm;
      return out;
    });
  }

  /**
   * Per-employee end-of-month attendance summary for the admin report/export.
   * For each active employee in scope it computes the month's calendar working days
   * (weekly offs per `workingDaysPerWeek`, minus holidays, and second-Saturday off when
   * the company policy `custom.secondSaturdayOff` is set) plus the logged
   * present/late/on_leave counts.
   *
   * Half days are DERIVED, never read from `AttendanceLog.status` (nothing writes
   * `'half_day'`): they come from approved half-day leave requests (0.5) and from punches
   * whose `attendanceStatus` marks an incomplete shift once checked out (0.5).
   * Classification only counts working days, so the `on_leave` rows that `leave.service`
   * writes for Saturdays it should not have written no longer inflate leave.
   *
   * `absent` is derived by subtraction; `reconciles` is false when the logged data
   * exceeded the working-day total and the subtraction had to be clamped.
   */
  async monthlyWorkdaySummaries(companyId: string, year?: number, month?: number, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const now = new Date();
    const y = year ?? now.getFullYear();
    const m = month ?? now.getMonth() + 1;
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 1);

    const dateKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const employees = await this.prisma.employee.findMany({
      where: {
        ...(groupWide ? { isSystem: false } : { companyId, isSystem: false }),
        status: 'active',
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        workingDaysPerWeek: true,
        saturdayOffRule: true,
        saturdayOffEffectiveFrom: true,
        companyId: true,
        department: { select: { name: true } },
      },
    });
    if (employees.length === 0) return [];

    const companyIds = [...new Set(employees.map((e) => e.companyId))];
    const policies = await this.prisma.attendancePolicy.findMany({
      where: { companyId: { in: companyIds }, key: { in: ['custom.secondSaturdayOff', 'custom.maxLatesPerMonth'] } },
      select: { companyId: true, key: true, value: true },
    });
    const secondSatOff = new Set(
      policies.filter((p) => p.key === 'custom.secondSaturdayOff' && p.value === 'true').map((p) => p.companyId),
    );
    const maxLatesByCompany = new Map(
      policies
        .filter((p) => p.key === 'custom.maxLatesPerMonth')
        .map((p) => [p.companyId, Number(p.value ?? MAX_LATES_FALLBACK)]),
    );
    const globalMaxLates = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { value: true },
    });

    const groupParentIds = await getGroupParentCompanyIds(this.prisma);
    const holidayCache = new Map<string, Set<string>>();
    const holidaySetFor = async (empCompanyId: string) => {
      if (holidayCache.has(empCompanyId)) return holidayCache.get(empCompanyId)!;
      const whereCompanyId = await holidayCompanyFilter(this.prisma, empCompanyId, groupParentIds);
      const holidays = await this.prisma.holiday.findMany({ where: { companyId: whereCompanyId }, select: { date: true } });
      const set = new Set(holidays.map((h) => dateKey(h.date)));
      holidayCache.set(empCompanyId, set);
      return set;
    };

    const logs = await this.prisma.attendanceLog.findMany({
      where: {
        employee: groupWide
          ? { isSystem: false, status: { not: 'ex-employee' } }
          : { companyId, isSystem: false, status: { not: 'ex-employee' } },
        date: { gte: start, lt: end },
      },
      select: { employeeId: true, date: true, status: true, checkIn: true, checkOut: true, attendanceStatus: true, extraMinutes: true, overtimeMinutes: true },
    });
    const logsByEmployee = new Map<string, { date: Date; status: string; checkIn: Date | null; checkOut: Date | null; attendanceStatus: string | null; extraMinutes: number; overtimeMinutes: number }[]>();
    for (const log of logs) {
      const arr = logsByEmployee.get(log.employeeId);
      if (arr) arr.push(log);
      else logsByEmployee.set(log.employeeId, [log]);
    }

    // Nothing ever persists `status = 'half_day'`, so half days are derived the same way
    // `listForCompany` does it: from approved half-day leave requests, batched per month.
    const halfDayLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        status: 'approved',
        isHalfDay: true,
        employee: groupWide
          ? { isSystem: false, status: { not: 'ex-employee' } }
          : { companyId, isSystem: false, status: { not: 'ex-employee' } },
        startDate: { lt: end },
        endDate: { gte: start },
      },
      select: { employeeId: true, startDate: true, endDate: true },
    });
    const halfDayLeaveDays = new Map<string, Set<string>>();
    for (const req of halfDayLeaves) {
      let set = halfDayLeaveDays.get(req.employeeId);
      if (!set) {
        set = new Set<string>();
        halfDayLeaveDays.set(req.employeeId, set);
      }
      const d = new Date(req.startDate);
      d.setHours(0, 0, 0, 0);
      const last = new Date(req.endDate);
      last.setHours(0, 0, 0, 0);
      while (d <= last) {
        set.add(dateKey(d));
        d.setDate(d.getDate() + 1);
      }
    }

    const daysInMonth = new Date(y, m, 0).getDate();
    const results: any[] = [];
    for (const emp of employees) {
      const workingDaysPerWeek = emp.workingDaysPerWeek ?? 5;
      const holidaySet = await holidaySetFor(emp.companyId);

      // Sunday is the weekly off for 5- and 6-day weeks; Saturday is off for a 5-day week.
      // A 7-day week has no weekly off at all (it used to lose every Sunday here).
      const weeklyOff = new Set<number>();
      if (workingDaysPerWeek < 7) weeklyOff.add(0);
      if (workingDaysPerWeek === 5) weeklyOff.add(6);

      const workingDaySet = new Set<string>();
      for (let i = 1; i <= daysInMonth; i++) {
        const d = new Date(y, m - 1, i);
        const dow = d.getDay();
        if (weeklyOff.has(dow)) continue;
        // Saturday off for 6-day employees: the employee's own rule (2nd / 4th / none)
        // wins over the company 2nd-Saturday policy once its effective date is reached.
        if (dow === 6) {
          const saturdayOff = resolveSaturdayWeeklyOff({
            date: d,
            workingDaysPerWeek,
            employeeRule: emp.saturdayOffRule,
            effectiveFrom: emp.saturdayOffEffectiveFrom,
            companySecondSatOff: secondSatOff.has(emp.companyId),
          });
          if (saturdayOff.isOff) continue;
        }
        const k = dateKey(d);
        workingDaySet.add(k);
      }
      // Paid holidays are working days for the monthly calendar but carry no
      // attendance requirement. Holidays that fall on a weekly off are not working
      // days at all (never added above), so they are excluded from the paid count.
      const holidayWorkingDays = new Set<string>();
      for (const k of holidaySet) {
        if (workingDaySet.has(k)) holidayWorkingDays.add(k);
      }
      const totalWorkingDays = workingDaySet.size;
      const paidHolidays = holidayWorkingDays.size;

      const empHalfDayLeaves = halfDayLeaveDays.get(emp.id) ?? new Set<string>();

      // Group logs by calendar day (late/half_day take priority over present, matching
      // the summary UI). Only working days count: `on_leave` logs are written for every
      // non-Sunday day of a leave regardless of the employee's week length, so counting
      // them blind inflates leave and silently deflates absent.
      const uniqueDays = new Map<string, { status: string; isHalfDayAttendance: boolean }>();
      for (const log of logsByEmployee.get(emp.id) ?? []) {
        const k = dateKey(log.date);
        const isHalfDayAttendance =
          !!log.checkOut &&
          HALF_DAY_ATTENDANCE_STATUSES.has(String(log.attendanceStatus ?? '').trim().toUpperCase());
        const effectiveStatus =
          isHalfDayAttendance ? 'half_day' : log.status === 'half_day' ? 'half_day' : log.status;
        const existing = uniqueDays.get(k);
        if (!existing) {
          uniqueDays.set(k, { status: effectiveStatus, isHalfDayAttendance });
        } else {
          const rank = (s: string) => (s === 'half_day' ? 2 : s === 'late' ? 1 : s === 'present' ? 0 : -1);
          if (rank(effectiveStatus) > rank(existing.status)) {
            uniqueDays.set(k, { status: effectiveStatus, isHalfDayAttendance });
          } else if (effectiveStatus === existing.status) {
            existing.isHalfDayAttendance = existing.isHalfDayAttendance || isHalfDayAttendance;
          }
        }
      }

      let present = 0;
      let late = 0;
      let halfDay = 0;
      let onLeave = 0;
      const lateDayKeys: string[] = [];
      const coveredHolidayDays = new Set<string>();
      for (const [k, day] of uniqueDays) {
        if (!workingDaySet.has(k)) continue;
        // A holiday is a paid working day: an actual punch still counts as worked
        // (present/late), but half-day / leave rows on it must not be double-counted —
        // the paid holiday already covers the day.
        if (holidayWorkingDays.has(k)) {
          if (day.status === 'present') present += 1;
          else if (day.status === 'late') {
            late += 1;
            lateDayKeys.push(k);
          }
          if (day.status === 'present' || day.status === 'late') coveredHolidayDays.add(k);
          continue;
        }
        // A half-day leave is counted as a half day (0.5), never as a whole leave day.
        // `leave.service` writes a full-day `on_leave` log for it, so ignore that row here.
        if (day.status === 'on_leave') {
          if (empHalfDayLeaves.has(k)) halfDay += 0.5;
          else onLeave += 1;
        } else if (day.status === 'present') {
          present += 1;
        } else if (day.status === 'late') {
          late += 1;
          lateDayKeys.push(k);
        } else if (day.status === 'half_day') {
          halfDay += 0.5;
        }
      }
      // A half-day leave on a day with no attendance log at all still counts —
      // except on a holiday, where the paid holiday covers the day instead.
      for (const k of empHalfDayLeaves) {
        if (!workingDaySet.has(k)) continue;
        if (holidayWorkingDays.has(k)) continue;
        if (uniqueDays.has(k)) continue;
        halfDay += 0.5;
      }

      const classified = present + late + halfDay + onLeave;
      // Paid holidays the employee did not punch on are covered (paid) without a log,
      // so they reduce absent exactly like the other classified categories.
      const uncoveredPaidHolidays = Math.max(0, paidHolidays - coveredHolidayDays.size);
      const absent = Math.max(0, totalWorkingDays - classified - uncoveredPaidHolidays);
      const maxLateAllowance = maxLatesByCompany.get(emp.companyId) ?? Number(globalMaxLates?.value ?? MAX_LATES_FALLBACK);
      const latePenalty = computeLatePenalty(lateDayKeys, maxLateAllowance);
      // Shift-based extra hours: only the new `extraMinutes` column is authoritative.
      // `overtimeMinutes` is not used here because historical rows contain full worked
      // minutes (a legacy bug) and would massively inflate the report.
      const totalExtraMins = (logsByEmployee.get(emp.id) ?? []).reduce(
        (sum, l) => sum + Math.max(0, Number(l.extraMinutes ?? 0)),
        0,
      );
      results.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        firstName: emp.firstName,
        lastName: emp.lastName,
        department: emp.department?.name ?? '--',
        workingDaysPerWeek,
        totalWorkingDays,
        paidHolidays,
        // Local "YYYY-MM-DD" keys of every paid holiday so UIs/exports can render the
        // individual days (holiday name resolution stays on the frontend holiday list).
        paidHolidayDates: Array.from(holidayWorkingDays),
        present,
        late,
        lateLop: latePenalty.penalizedCount,
        maxLateAllowance,
        halfDay,
        onLeave,
        absent,
        totalExtraMins,
        // false means the log data exceeded the working-day total (e.g. punches on
        // holidays with no matching paid holiday); absent was clamped, so the row
        // does not reconcile.
        reconciles: classified + uncoveredPaidHolidays + absent === totalWorkingDays,
      });
    }
    return results;
  }

  async getMonthlySummary(companyId: string, employeeId: string, year: number, month: number, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
      select: { workingDaysPerWeek: true, companyId: true, saturdayOffRule: true, saturdayOffEffectiveFrom: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month, 1);
    const logs = await this.prisma.attendanceLog.findMany({
      where: { employeeId, date: { gte: start, lt: end } },
      include: {
        dailyWorkReport: {
          select: { id: true, content: true, status: true, submittedAt: true, updatedAt: true },
        },
      },
    });

    const workingDaysPerWeek = employee.workingDaysPerWeek ?? 5;
    const targetCompanyId = employee.companyId || companyId;

    // Second-Saturday-off policy (mirrors monthlyWorkdaySummaries): when a 6-day company
    // has the policy enabled, the 2nd Saturday of the month is not a working day.
    // Resolved before counting so an off-day punch can never become a monthly "late".
    const secondSatPolicies = await this.prisma.attendancePolicy.findMany({
      where: {
        companyId: targetCompanyId,
        key: 'custom.secondSaturdayOff',
      },
      select: { value: true },
    });
    const secondSatOff =
      secondSatPolicies.length > 0
        ? secondSatPolicies[0].value === 'true'
        : (await this.prisma.attendancePolicy.findFirst({
            where: { key: 'custom.secondSaturdayOff' },
            select: { value: true },
          }))?.value === 'true';

    const isOffDay = (date: Date) =>
      isEmployeeWeeklyOff({
        date,
        workingDaysPerWeek,
        employeeRule: employee.saturdayOffRule,
        effectiveFrom: employee.saturdayOffEffectiveFrom,
        companySecondSatOff: secondSatOff,
      });
    const workingLogs = logs.filter((log) => !isOffDay(log.date));

    // Group logs by date to avoid double counting multiple check-ins per day.
    // Non-working-day punches stay in the returned `logs` for the day view, but
    // they are excluded from present/late/late-LOP counts.
    const uniqueDays = new Map<number, any>();
    for (const log of workingLogs) {
      const time = log.date.getTime();
      if (!uniqueDays.has(time)) {
        uniqueDays.set(time, log);
      } else if (log.status === 'late' || log.status === 'half_day') {
        // Prioritize late or half_day over present if there's a conflict
        uniqueDays.set(time, log);
      }
    }
    const uniqueLogs = Array.from(uniqueDays.values());

    const present = uniqueLogs.filter(l => l.status === 'present').length;
    const late = uniqueLogs.filter(l => l.status === 'late').length;
    const halfDay = uniqueLogs.filter(l => l.status === 'half_day').length;
    const onLeave = uniqueLogs.filter(l => l.status === 'on_leave').length;
    // Shift-based extra hours (authoritative). The legacy overtimeMinutes column is
    // intentionally ignored: historical rows stored full worked minutes there.
    const totalExtraMins = logs.reduce((s, l) => s + Math.max(0, Number((l as any).extraMinutes ?? 0)), 0);
    const totalOvertimeMins = totalExtraMins;

    // Fetch the employee's company holidays plus shared group_parent holidays for the
    // month and exclude those on working days. Sibling tenant calendars are never borrowed.
    const whereCompanyId = await holidayCompanyFilter(this.prisma, targetCompanyId);
    const holidays = await this.prisma.holiday.findMany({
      where: { companyId: whereCompanyId },
      select: { id: true, date: true, name: true },
    });

    const monthHolidays = holidays.filter((h) => {
      const hd = new Date(h.date);
      return (
        (hd.getUTCFullYear() === year && hd.getUTCMonth() === month - 1) ||
        (hd.getFullYear() === year && hd.getMonth() === month - 1)
      );
    });

    const daysInMonth = new Date(year, month, 0).getDate();

    // Monthly late allowance (default 6): extra lates become half-day LOP days.
    const maxLatesPolicies = await this.prisma.attendancePolicy.findMany({
      where: { companyId: targetCompanyId, key: 'custom.maxLatesPerMonth' },
      select: { value: true },
    });
    const globalMaxLates = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { value: true },
    });
    const maxLateAllowance =
      maxLatesPolicies.length > 0
        ? Number(maxLatesPolicies[0].value ?? MAX_LATES_FALLBACK)
        : Number(globalMaxLates?.value ?? MAX_LATES_FALLBACK);

    // Paid holidays = configured holidays that fall on an otherwise-working day. The
    // date must pass the same boundary the working-day loop uses below (Sunday off,
    // Saturday only for 6-day weeks, 2nd Saturday exempted under the policy). Holiday
    // names are kept so day-detail UIs/exports can label each paid holiday.
    const dk = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const holidaysByDate = new Map<string, any>();
    for (const h of monthHolidays) {
      const d = new Date(h.date);
      if (!holidaysByDate.has(dk(d))) holidaysByDate.set(dk(d), h);
    }

    const workingDayKeys: string[] = [];
    const holidayWorkingDayKeys: string[] = [];
    for (let i = 1; i <= daysInMonth; i++) {
      const d = new Date(year, month - 1, i);
      const dow = d.getDay();
      // Mirror monthlyWorkdaySummaries exactly: Sunday is always off, and Saturday
      // counts only for 6-day companies (with the 2nd-Saturday-off policy exempted).
      if (dow === 0) continue;
      if (dow === 6) {
        if (workingDaysPerWeek !== 6) continue;
        // Employee override (2nd / 4th / none) first, company 2nd-Saturday policy otherwise.
        const saturdayOff = resolveSaturdayWeeklyOff({
          date: d,
          workingDaysPerWeek,
          employeeRule: employee.saturdayOffRule,
          effectiveFrom: employee.saturdayOffEffectiveFrom,
          companySecondSatOff: secondSatOff,
        });
        if (saturdayOff.isOff) continue;
      }
      const k = dk(d);
      workingDayKeys.push(k);
      if (holidaysByDate.has(k)) holidayWorkingDayKeys.push(k);
    }

    const totalWorkingDays = workingDayKeys.length;
    const paidHolidays = holidayWorkingDayKeys.length;

    // Worked holidays still count as worked (present/late) and, having been counted,
    // are not paid a second time. Holidays the employee did not punch on are covered
    // by the paid holiday itself, so they reduce absent like the classified categories.
    const coveredHolidayDays = new Set<string>();
    for (const log of uniqueLogs) {
      if (log.status === 'present' || log.status === 'late') {
        const k = dk(log.date);
        if (holidaysByDate.has(k)) coveredHolidayDays.add(k);
      }
    }
    const uncoveredPaidHolidays = Math.max(0, paidHolidays - coveredHolidayDays.size);
    const absent = Math.max(0, totalWorkingDays - present - late - halfDay - onLeave - uncoveredPaidHolidays);

    // Monthly late allowance: lates beyond the allowance (chronological) are half-LOP.
    const lateDayKeys = uniqueLogs.filter((l) => l.status === 'late').map((l) => dk(l.date));
    const latePenalty = computeLatePenalty(lateDayKeys, maxLateAllowance);
    const lateLop = latePenalty.penalizedCount;

    // Emit an explicit "Paid Holiday" row for each working-day holiday the employee did
    // not punch on, so day-detail UIs and the report export show it with its name.
    const loggedKeys = new Set(logs.map((l) => dk(l.date)));
    for (const k of holidayWorkingDayKeys) {
      if (loggedKeys.has(k)) continue;
      const h = holidaysByDate.get(k);
      const [yy, mm, dd] = k.split('-').map(Number);
      logs.push({
        id: undefined,
        employeeId,
        date: new Date(yy, mm - 1, dd),
        checkIn: null,
        checkOut: null,
        method: 'holiday',
        status: 'paid_holiday',
        attendanceStatus: null,
        totalMinutes: null,
        overtimeMinutes: 0,
        extraMinutes: 0,
        isWithinGeofence: null,
        shiftId: null,
        holiday: h?.name ?? 'Holiday',
      } as any);
    }

    // Approved 3-Hour Permission requests for the month, surfaced so UIs can show
    // a "Permission" indicator on the relevant dates (display-only; does not change
    // the attendance status counts above).
    const permissionMonthStart = new Date(Date.UTC(year, month - 1, 1));
    const permissionMonthEnd = new Date(Date.UTC(year, month, 1));
    const approvedPerms = await this.prisma.permissionRequest.findMany({
      where: {
        employeeId,
        date: { gte: permissionMonthStart, lt: permissionMonthEnd },
        status: 'approved',
      },
      select: { id: true, date: true, fromTime: true, toTime: true, minutes: true },
    });
    const permissions = approvedPerms.map((p) => ({
      id: p.id,
      date: p.date.toISOString().slice(0, 10),
      fromTime: p.fromTime,
      toTime: p.toTime,
      minutes: p.minutes,
    }));

    // Flag penalized late days and permission days on the log rows so day-detail
    // UIs/exports can label them ("Late / Half LOP", "Present / Permission").
    const permByDay = new Map<string, { fromTime: string | null; toTime: string | null; date: string; minutes: number }>();
    for (const p of approvedPerms) {
      const k = dk(new Date(p.date));
      if (!permByDay.has(k)) permByDay.set(k, { fromTime: p.fromTime, toTime: p.toTime, date: k, minutes: p.minutes });
    }
    for (const log of logs) {
      const k = dk(log.date);
      if (isOffDay(log.date)) {
        // Weekly-off punches remain in the day view as evidence. They are never a
        // penalised late, even for historical rows written before this fix.
        (log as any).isWeeklyOff = true;
        (log as any).offDayWorked = Boolean(log.checkIn);
        (log as any).lateLop = false;
        if (log.checkIn) {
          (log as any).lateStatus = null;
          (log as any).lateMinutes = 0;
        }
      } else if (log.status === 'late' && latePenalty.penalizedKeys.has(k)) {
        (log as any).lateLop = true;
      }
      const perm = permByDay.get(k);
      if (perm) (log as any).permission = perm;
    }

    return {
      present,
      late,
      lateLop,
      maxLateAllowance,
      halfDay,
      onLeave,
      absent,
      holidays: paidHolidays,
      paidHolidays,
      totalOvertimeMins,
      totalExtraMins,
      totalDays: totalWorkingDays,
      logs,
      permissions,
    };
  }

  async listPendingRegularizations(companyId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    return this.prisma.regularizationRequest.findMany({
      where: {
        status: 'pending',
        employee: groupWide
          ? { isSystem: false, status: { not: 'ex-employee' } }
          : { companyId, status: { not: 'ex-employee' } },
      },
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true,
            department: { select: { name: true } },
            company: { select: { name: true, displayName: true } },
          },
        },
        attendanceLog: {
          select: { id: true, date: true, checkIn: true, checkOut: true, status: true, attendanceStatus: true, isWithinGeofence: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * List regularization requests for HR/approvers, optionally filtered by status
   * (pending | approved | rejected | all). Includes approver display names resolved
   * from the approver's linked employee profile.
   */
  async listRegularizations(companyId: string, status?: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const where: any = {
      employee: groupWide
        ? { isSystem: false, status: { not: 'ex-employee' } }
        : { companyId, status: { not: 'ex-employee' } },
    };
    if (status && status !== 'all' && ['pending', 'approved', 'rejected'].includes(status)) {
      where.status = status;
    }
    const requests = await this.prisma.regularizationRequest.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true, firstName: true, lastName: true, employeeCode: true,
            department: { select: { name: true } },
            company: { select: { name: true, displayName: true } },
          },
        },
        attendanceLog: {
          select: { id: true, date: true, checkIn: true, checkOut: true, status: true, attendanceStatus: true, isWithinGeofence: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    // Resolve approver display names (approverId = userId) from linked employees.
    const approverIds = [...new Set(requests.map(r => r.approverId).filter(Boolean))] as string[];
    let approverMap: Record<string, string> = {};
    if (approverIds.length > 0) {
      const approvers = await this.prisma.user.findMany({
        where: { id: { in: approverIds } },
        select: {
          id: true,
          email: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      });
      approverMap = Object.fromEntries(
        approvers.map(a => [a.id, a.employee
          ? `${a.employee.firstName} ${a.employee.lastName || ''}`.trim()
          : a.email]),
      );
    }

    return requests.map(r => ({
      ...r,
      approverName: r.approverId ? (approverMap[r.approverId] ?? null) : null,
    }));
  }

  /**
   * Build the shared company-scoped + filtered where clause for the
   * regularization report/summary endpoints. Group-wide users may optionally
   * restrict to a specific company; everyone else is locked to their own.
   */
  private async buildRegularizationWhere(
    companyId: string,
    userId: string,
    filters: RegularizationReportFilters,
  ) {
    const groupWide = await isGroupWideUser(this.prisma, userId);

    const where: any = {};
    if (filters.employeeId) where.employeeId = filters.employeeId;

    const employeeFilter: any = groupWide
      ? filters.companyId
        ? { companyId: filters.companyId, isSystem: false, status: { not: 'ex-employee' } }
        : { isSystem: false, status: { not: 'ex-employee' } }
      : { companyId, status: { not: 'ex-employee' } };
    if (filters.departmentId) employeeFilter.departmentId = filters.departmentId;
    if (filters.designationId) employeeFilter.designationId = filters.designationId;
    if (filters.branchId) employeeFilter.branchId = filters.branchId;
    where.employee = employeeFilter;

    if (filters.status && ['pending', 'approved', 'rejected', 'cancelled'].includes(filters.status)) {
      where.status = filters.status;
    }
    if (filters.type && ['regularization', 'full_day'].includes(filters.type)) {
      where.type = filters.type;
    }

    const from = parseYMD(filters.from);
    const to = parseYMD(filters.to);
    if (from || to) {
      const tzCompanyId = groupWide && filters.companyId ? filters.companyId : companyId;
      const company = await this.prisma.company.findUnique({
        where: { id: tzCompanyId },
        select: { timezone: true },
      });
      const tz = company?.timezone || 'UTC';
      const logDate: any = {};
      // parseYMD yields a 1-based month while zonedDateTime/Date.UTC expect 0-based —
      // without the -1 every range would shift forward by one month and match nothing.
      if (from) logDate.gte = zonedDateTime(tz, from.y, from.m - 1, from.d, 0, 0);
      if (to) logDate.lt = zonedDateTime(tz, to.y, to.m - 1, to.d + 1, 0, 0);
      where.attendanceLog = { date: logDate };
    }

    return { where, groupWide };
  }

  /**
   * Detailed regularization report for HR export — every request row enriched
   * with employee/company/department/designation/branch, the stored attendance
   * actuals, the regularized punch, and approval info resolved from the audit
   * trail (batched, no N+1).
   */
  async getRegularizationReport(
    companyId: string,
    userId: string,
    filters: RegularizationReportFilters,
  ) {
    const { where } = await this.buildRegularizationWhere(companyId, userId, filters);

    const requests = await this.prisma.regularizationRequest.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
            branch: { select: { name: true } },
            company: { select: { id: true, name: true, displayName: true } },
          },
        },
        attendanceLog: {
          select: {
            id: true,
            date: true,
            checkIn: true,
            checkOut: true,
            status: true,
            attendanceStatus: true,
            workedMinutes: true,
            requiredMinutes: true,
            lateMinutes: true,
            lateStatus: true,
            correctionOf: true,
            regularizationStatus: true,
            regularizationNote: true,
            overtimeMinutes: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });

    // Resolve approval timestamps from the audit trail: latest matching
    // REGULARIZATION_APPROVED/REJECTED event per log, batched to avoid N+1.
    const logIds = [...new Set(requests.map(r => r.attendanceLogId))];
    const audits = logIds.length
      ? await this.prisma.attendanceAudit.findMany({
          where: {
            attendanceLogId: { in: logIds },
            action: { in: ['REGULARIZATION_APPROVED', 'REGULARIZATION_REJECTED'] },
          },
          select: { attendanceLogId: true, action: true, createdAt: true, fromValue: true, toValue: true },
          orderBy: { createdAt: 'desc' },
        })
      : [];
    const resolvedByLog = new Map<string, Map<string, { createdAt: Date; fromValue: string | null; toValue: string | null }>>();
    for (const audit of audits) {
      if (!audit.attendanceLogId) continue;
      const byAction = resolvedByLog.get(audit.attendanceLogId) ?? new Map();
      if (!byAction.has(audit.action)) {
        byAction.set(audit.action, { createdAt: audit.createdAt, fromValue: audit.fromValue, toValue: audit.toValue });
      }
      resolvedByLog.set(audit.attendanceLogId, byAction);
    }

    // Resolve approver display names (approverId = userId) from linked employees.
    const approverIds = [...new Set(requests.map(r => r.approverId).filter(Boolean))] as string[];
    let approverMap: Record<string, string> = {};
    if (approverIds.length > 0) {
      const approvers = await this.prisma.user.findMany({
        where: { id: { in: approverIds } },
        select: {
          id: true,
          email: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      });
      approverMap = Object.fromEntries(
        approvers.map(a => [a.id, a.employee
          ? `${a.employee.firstName} ${a.employee.lastName || ''}`.trim()
          : a.email]),
      );
    }

    return requests.map(r => {
      const expectedAction = r.status === 'approved'
        ? 'REGULARIZATION_APPROVED'
        : r.status === 'rejected'
          ? 'REGULARIZATION_REJECTED'
          : null;
      const resolution = expectedAction
        ? resolvedByLog.get(r.attendanceLogId)?.get(expectedAction) ?? null
        : null;
      const resolvedAt = resolution?.createdAt ?? null;

      // The punch an employee actually recorded. Approving a time correction
      // overwrites the stored check-in/out, so for those rows the original is
      // only knowable from the pre-correction value captured in the audit trail.
      const approvedEvent = resolvedByLog.get(r.attendanceLogId)?.get('REGULARIZATION_APPROVED');
      const auditPunchIn = parseISODate(approvedEvent?.fromValue);
      const auditPunchOut = parseISODate(approvedEvent?.toValue);
      let originalPunch: { checkIn: Date | null; checkOut: Date | null; source: string };
      if (r.status === 'approved' && r.type !== 'full_day') {
        originalPunch = auditPunchIn || auditPunchOut
          ? { checkIn: auditPunchIn, checkOut: auditPunchOut, source: 'pre_correction' }
          : { checkIn: null, checkOut: null, source: 'not_retained' };
      } else {
        originalPunch = {
          checkIn: r.attendanceLog?.checkIn ?? null,
          checkOut: r.attendanceLog?.checkOut ?? null,
          source: r.status === 'approved' ? 'preserved_full_day' : 'current_punch',
        };
      }

      return {
        id: r.id,
        employee: r.employee,
        attendanceLog: r.attendanceLog,
        requestedCheckIn: r.requestedCheckIn,
        requestedCheckOut: r.requestedCheckOut,
        reason: r.reason,
        type: r.type,
        status: r.status,
        resolutionNote: r.resolutionNote,
        requestedAt: r.createdAt,
        originalPunch,
        approval: {
          approverId: r.approverId,
          approverName: r.approverId ? (approverMap[r.approverId] ?? null) : null,
          resolvedAt,
        },
      };
    });
  }

  /**
   * Aggregated regularization summary for HR export — global totals by status
   * plus per-employee counts, aggregated in the database via groupBy.
   */
  async getRegularizationSummary(
    companyId: string,
    userId: string,
    filters: RegularizationReportFilters,
  ) {
    const { where } = await this.buildRegularizationWhere(companyId, userId, filters);

    const [byStatus, byEmployee] = await Promise.all([
      this.prisma.regularizationRequest.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.regularizationRequest.groupBy({ by: ['employeeId', 'status'], where, _count: { _all: true } }),
    ]);

    const totals = { total: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 };
    for (const row of byStatus) {
      const count = row._count._all;
      totals.total += count;
      if (row.status === 'pending') totals.pending = count;
      else if (row.status === 'approved') totals.approved = count;
      else if (row.status === 'rejected') totals.rejected = count;
    }

    const countsByEmployee = new Map<string, { pending: number; approved: number; rejected: number }>();
    for (const row of byEmployee) {
      const counts = countsByEmployee.get(row.employeeId) ?? { pending: 0, approved: 0, rejected: 0 };
      if (row.status === 'pending') counts.pending += row._count._all;
      else if (row.status === 'approved') counts.approved += row._count._all;
      else if (row.status === 'rejected') counts.rejected += row._count._all;
      countsByEmployee.set(row.employeeId, counts);
    }

    const employeeIds = [...countsByEmployee.keys()];
    const employees = employeeIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: employeeIds } },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { name: true } },
            company: { select: { id: true, name: true, displayName: true } },
          },
        })
      : [];

    return {
      totals,
      employees: employees
        .map(emp => {
          const counts = countsByEmployee.get(emp.id)!;
          return {
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            name: `${emp.firstName} ${emp.lastName || ''}`.trim(),
            companyName: emp.company?.displayName || emp.company?.name || '',
            department: emp.department?.name ?? null,
            total: counts.pending + counts.approved + counts.rejected,
            approved: counts.approved,
            pending: counts.pending,
            rejected: counts.rejected,
            cancelled: 0,
          };
        })
        .sort((a, b) => b.total - a.total),
    };
  }

  async requestRegularization(companyId: string, logId: string, employeeId: string, requestedCheckIn?: string | Date | null, requestedCheckOut?: string | Date | null, reason: string = '', type: string = 'regularization', userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const log = await this.prisma.attendanceLog.findUnique({ where: { id: logId } });
    if (!log) throw new NotFoundException('Attendance log not found');
    if (log.employeeId !== employeeId) throw new ForbiddenException('Attendance log does not belong to this employee');
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
    });
    if (!employee) throw new ForbiddenException('Employee does not belong to this company');
    const targetCompanyId = employee.companyId || companyId;
    const company = await this.prisma.company.findUnique({ where: { id: targetCompanyId }, select: { timezone: true } });
    const tz = company?.timezone || 'UTC';

    // Rule 2 — full-day corrections are only allowed when the day was marked incomplete
    if (type === 'full_day' && log.attendanceStatus === 'FULL_DAY_PRESENT') {
      throw new BadRequestException('This day is already a full-day presence — no correction needed');
    }

    // Note-only corrections (no explicit times) keep the log's original times.
    // Submitted wall-clock times are interpreted in the company timezone so they
    // store the correct UTC instant (avoids the previous 5h30m IST→UTC shift).
    // A blank/omitted out-time means "not checked out" (null), never the stale punch.
    const requestedIn = toZonedDate(tz, requestedCheckIn);
    const requestedOut = toZonedDate(tz, requestedCheckOut);
    const inTime = requestedIn || log.checkIn;
    const outTime = requestedOut ?? null;

    // 1. Create a request in the new RegularizationRequest table
    const req = await this.prisma.regularizationRequest.create({
      data: {
        attendanceLogId: logId,
        employeeId,
        requestedCheckIn: inTime,
        requestedCheckOut: outTime,
        reason,
        status: 'pending',
        type,
      },
    });

    // 2. Mark the log as pending regularization for quick dashboard queries
    await this.prisma.attendanceLog.update({
      where: { id: logId },
      data: { regularizationStatus: 'pending', regularizationNote: reason },
    });

    try {
      const name = `${employee.firstName ?? ''} ${employee.lastName ?? ''}`.trim() || 'An employee';
      await this.notifications.notifyApprover({
        companyId,
        type: 'REGULARIZATION',
        title: `${name} submitted an attendance regularization request`,
        referenceType: 'REGULARIZATION_REQUEST',
        referenceId: req.id,
        requesterEmployeeId: employee.id,
      });
    } catch {
      // Best-effort
    }

    if (this.approvalMail) {
      const fmt = (d?: Date | null) =>
        d
          ? d.toLocaleTimeString('en-US', {
              timeZone: tz,
              hour: '2-digit',
              minute: '2-digit',
            })
          : '--';
      const dateStr = log.date ? log.date.toISOString().slice(0, 10) : '--';
      void this.approvalMail.enqueueApprovalRequest({
        companyId: targetCompanyId,
        employeeId: employee.id,
        requestType: 'REGULARIZATION',
        requestId: req.id,
        title: `Attendance Regularization (${dateStr})`,
        summaryLine: `${dateStr} (${type === 'full_day' ? 'Full-Day' : 'Punch Correction'})`,
        details: [
          { label: 'Attendance Date', value: dateStr },
          { label: 'Request Kind', value: type === 'full_day' ? 'Full-Day Correction' : 'Time Correction' },
          { label: 'Requested In', value: fmt(inTime) },
          { label: 'Requested Out', value: fmt(outTime) },
        ],
        reason: reason || null,
      });
    }

    return req;
  }

  async approveRegularization(requestId: string, companyId: string, approverId: string, resolutionNote?: string) {
    const groupWide = await isGroupWideUser(this.prisma, approverId);
    const req = await this.prisma.regularizationRequest.findUnique({
      where: { id: requestId },
      include: { employee: true, attendanceLog: true },
    });
    if (!req) throw new NotFoundException('Regularization request not found');
    if (!groupWide && req.employee.companyId !== companyId) throw new ForbiddenException('Request does not belong to this company');
    if (req.status && req.status !== 'pending') {
      throw new BadRequestException('Regularization request is already processed');
    }

    const targetCompanyId = req.employee.companyId || companyId;

    if (req.type === 'full_day') {
      // Rule 2 — preserve original punches, record correction in audit trail, set final status
      const fromStatus = req.attendanceLog?.attendanceStatus ?? req.attendanceLog?.status ?? null;
      const log = req.attendanceLog;
      const logUpdateData: any = {
        attendanceStatus: 'FULL_DAY_PRESENT',
        regularizationStatus: 'approved',
        regularizationNote: req.reason,
        correctionOf: requestId,
      };
      const tx: any[] = [
        this.prisma.regularizationRequest.update({
          where: { id: requestId, status: 'pending' },
          data: { status: 'approved', approverId, resolutionNote: resolutionNote ?? null },
        }),
        this.prisma.attendanceLog.update({
          where: { id: req.attendanceLogId },
          data: logUpdateData,
        }),
        this.prisma.attendanceAudit.create({
          data: {
            companyId: targetCompanyId,
            employeeId: req.employeeId,
            attendanceLogId: req.attendanceLogId,
            action: 'REGULARIZATION_APPROVED',
            fromValue: fromStatus ?? null,
            toValue: 'FULL_DAY_PRESENT',
            actorId: approverId,
            actorRole: 'hr',
            notes: `Full-day correction approved. Original punches preserved (in ${log?.checkIn?.toISOString() ?? '—'}, out ${log?.checkOut?.toISOString() ?? '—'}).`,
          },
        }),
      ];

      // Rule 3 — a corrected weekly-off Saturday log (worked, punches incomplete) also earns the Comp Off credit
      const creditAmount = Number((await this.getPolicyMap(targetCompanyId)).get('custom.secondSaturdayCompOffCredit') ?? 1);
      if (log?.isWeeklyOff && !log.compOffCredited && creditAmount > 0) {
        logUpdateData.compOffCredited = true;
        tx.push(
          this.prisma.compOffBalance.create({
            data: {
              companyId: targetCompanyId,
              employeeId: req.employeeId,
              attendanceLogId: req.attendanceLogId,
              sourceType: 'SECOND_SATURDAY',
              creditAmount,
              consumedAmount: 0,
              status: 'AVAILABLE',
            },
          }),
          this.prisma.attendanceAudit.create({
            data: {
              companyId: targetCompanyId,
              employeeId: req.employeeId,
              attendanceLogId: req.attendanceLogId,
              action: 'COMP_OFF_CREDIT',
              toValue: `${creditAmount}`,
              actorId: approverId,
              actorRole: 'hr',
              notes: `Weekly-off Saturday full-day correction approved — ${creditAmount} Comp Off day(s) credited`,
            },
          }),
        );
      }

      const txResult = await this.prisma.$transaction(tx);
      void this.approvalMail?.invalidateTokensForRequest('REGULARIZATION', requestId, {
        action: 'APPROVE',
        actorId: approverId,
        reason: resolutionNote ?? null,
      });
      return txResult;
    }

    // Apply the resolved in/out, then recompute all derived fields so an approved
    // correction renders correctly (worked/OT, late, incomplete vs FULL_DAY_PRESENT).
    const newCheckIn = req.requestedCheckIn ?? req.attendanceLog?.checkIn ?? null;
    const newCheckOut = req.requestedCheckOut ?? null; // null clears a mistaken punch
    // Captured before the overwrite below — the stored punch is the only record of
    // what the employee actually did, so it has to survive the correction.
    const prevCheckIn = req.attendanceLog?.checkIn ?? null;
    const prevCheckOut = req.attendanceLog?.checkOut ?? null;
    const ctx = await this.resolveShiftContext(targetCompanyId, req.employeeId, newCheckIn ?? new Date());
    const policyMap = ctx ? ctx.policyMap : new Map<string, string>();

    const data: any = {
      checkIn: newCheckIn ?? undefined,
      checkOut: newCheckOut,
      regularizationStatus: 'approved',
      status: 'present',
    };

    if (newCheckIn) {
      data.requiredMinutes = ctx?.requiredMinutes ?? req.attendanceLog?.requiredMinutes ?? undefined;
      if (ctx) {
        const punch = newCheckIn.getTime();
        const lateAfter = (ctx.coreStart ?? ctx.shiftStart).getTime() + ctx.graceMins * 60000;
        data.lateMinutes = punch > lateAfter ? Math.max(0, Math.round((punch - lateAfter) / 60000)) : 0;
        data.lateStatus = punch > lateAfter ? 'late' : 'on_time';
        if (data.lateStatus === 'late') data.status = 'late';
      }

      if (newCheckOut) {
        const worked = Math.max(0, Math.round((newCheckOut.getTime() - newCheckIn.getTime()) / 60000));
        data.workedMinutes = worked;
        // Extra hours are measured strictly against the assigned shift duration (snapshot),
        // crediting non-overlapping approved permissions on that day.
        const requiredForExtra = data.requiredMinutes ?? req.attendanceLog?.requiredMinutes ?? null;
        const creditedPermMinutes = await getApprovedPermissionMinutesForLog(this.prisma, {
          employeeId: req.employeeId,
          date: req.attendanceLog?.date ?? newCheckIn,
          checkIn: newCheckIn,
          checkOut: newCheckOut,
          timeZone: ctx?.timezone || 'UTC',
        });
        const extraMinutes = computeShiftExtraMinutes(worked, requiredForExtra, creditedPermMinutes);
        data.extraMinutes = extraMinutes;
        data.overtimeMinutes = extraMinutes;
        let attendanceStatus: string | null = req.attendanceLog?.attendanceStatus ?? null;
        const required = data.requiredMinutes ?? req.attendanceLog?.requiredMinutes;
        const incompleteEnabled = policyMap.get('custom.incompleteShiftEnabled') !== 'false';
        if (required && required > 0) {
          const thresholdPct = Number(policyMap.get('custom.incompleteShiftThresholdPct') ?? 100);
          const complete = (worked + creditedPermMinutes) * 100 >= required * thresholdPct;
          if (complete) {
            attendanceStatus = 'FULL_DAY_PRESENT';
          } else if (incompleteEnabled) {
            attendanceStatus = policyMap.get('custom.incompleteShiftStatus') ?? 'OFF_DAY_OR_INCOMPLETE';
          }
        }
        data.attendanceStatus = attendanceStatus;
      } else {
        // Out-time blank → still checked in; keep the day open, never flag incomplete.
        data.workedMinutes = null;
        data.overtimeMinutes = 0;
        data.extraMinutes = 0;
        data.attendanceStatus = null;
      }
    }

    const txResult = await this.prisma.$transaction([
      this.prisma.regularizationRequest.update({
        where: { id: requestId, status: 'pending' },
        data: { status: 'approved', approverId, resolutionNote: resolutionNote ?? null },
      }),
      this.prisma.attendanceLog.update({
        where: { id: req.attendanceLogId },
        data,
      }),
      this.prisma.attendanceAudit.create({
        data: {
          companyId: targetCompanyId,
          employeeId: req.employeeId,
          attendanceLogId: req.attendanceLogId,
          action: 'REGULARIZATION_APPROVED',
          // Pre-correction punch is kept here (the log itself gets overwritten below)
          // so reports can show the original vs the regularized time.
          fromValue: prevCheckIn ? prevCheckIn.toISOString() : null,
          toValue: prevCheckOut ? prevCheckOut.toISOString() : null,
          actorId: approverId,
          actorRole: 'hr',
          notes: `Time regularization approved (in ${newCheckIn?.toISOString() ?? '—'}, out ${newCheckOut?.toISOString() ?? '—'}). Original punch before correction: in ${prevCheckIn?.toISOString() ?? '—'}, out ${prevCheckOut?.toISOString() ?? '—'}.`,
        },
      }),
    ]);
    void this.approvalMail?.invalidateTokensForRequest('REGULARIZATION', requestId, {
      action: 'APPROVE',
      actorId: approverId,
      reason: resolutionNote ?? null,
    });
    return txResult;
  }

  async rejectRegularization(requestId: string, companyId: string, approverId: string, resolutionNote?: string) {
    const groupWide = await isGroupWideUser(this.prisma, approverId);
    const req = await this.prisma.regularizationRequest.findUnique({
      where: { id: requestId },
      include: { employee: true },
    });
    if (!req) throw new NotFoundException('Regularization request not found');
    if (!groupWide && req.employee.companyId !== companyId) throw new ForbiddenException('Request does not belong to this company');
    if (req.status && req.status !== 'pending') {
      throw new BadRequestException('Regularization request is already processed');
    }

    const targetCompanyId = req.employee.companyId || companyId;

    const txResult = await this.prisma.$transaction([
      this.prisma.regularizationRequest.update({
        where: { id: requestId, status: 'pending' },
        data: { status: 'rejected', approverId, resolutionNote: resolutionNote ?? null },
      }),
      this.prisma.attendanceLog.update({
        where: { id: req.attendanceLogId },
        data: { regularizationStatus: 'rejected' },
      }),
      this.prisma.attendanceAudit.create({
        data: {
          companyId: targetCompanyId,
          employeeId: req.employeeId,
          attendanceLogId: req.attendanceLogId,
          action: 'REGULARIZATION_REJECTED',
          actorId: approverId,
          actorRole: 'hr',
          notes: `Correction request rejected (${req.type}).${resolutionNote ? ` Reason: ${resolutionNote}` : ''}`,
        },
      }),
    ]);
    void this.approvalMail?.invalidateTokensForRequest('REGULARIZATION', requestId, {
      action: 'REJECT',
      actorId: approverId,
      reason: resolutionNote ?? null,
    });
    return txResult;
  }

  /** Save geofence config for a company */
  async setGeofence(companyId: string, lat: number, lng: number, radius: number) {
    return this.prisma.company.update({
      where: { id: companyId },
      data: { geofenceLat: lat, geofenceLng: lng, geofenceRadius: radius },
    });
  }

  /** Company geofence plus (optionally) the effective values for one employee. */
  async getGeofence(companyId: string, employeeId?: string) {
    const c = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { geofenceLat: true, geofenceLng: true, geofenceRadius: true },
    });
    if (!c) return c;
    if (!employeeId) return c;

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { geofenceLat: true, geofenceLng: true, geofenceRadius: true, useCompanyGeofence: true },
    });
    if (!employee) return c;

    const useCompany = employee.useCompanyGeofence !== false;
    return {
      ...c,
      employeeId,
      useCompanyGeofence: useCompany,
      employeeGeofenceLat: employee.geofenceLat,
      employeeGeofenceLng: employee.geofenceLng,
      employeeGeofenceRadius: employee.geofenceRadius,
      geofenceLat: !useCompany && employee.geofenceLat != null ? employee.geofenceLat : c.geofenceLat,
      geofenceLng: !useCompany && employee.geofenceLng != null ? employee.geofenceLng : c.geofenceLng,
      geofenceRadius: employee.geofenceRadius ?? c.geofenceRadius ?? 500,
    };
  }

  /** Per-employee geofence override. `useCompanyGeofence` toggles inheritance of the
   *  office centre; the radius override always applies when set. */
  async getEmployeeGeofence(companyId: string, employeeId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
      select: {
        id: true, firstName: true, lastName: true, employeeCode: true,
        geofenceLat: true, geofenceLng: true, geofenceRadius: true, useCompanyGeofence: true,
        companyId: true,
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    const targetCompanyId = employee.companyId || companyId;
    const company = await this.prisma.company.findUnique({
      where: { id: targetCompanyId },
      select: { geofenceLat: true, geofenceLng: true, geofenceRadius: true },
    });
    const useCompany = employee.useCompanyGeofence !== false;
    return {
      employeeId: employee.id,
      employeeName: `${employee.firstName} ${employee.lastName ?? ''}`.trim(),
      employeeCode: employee.employeeCode,
      companyId: targetCompanyId,
      useCompanyGeofence: useCompany,
      geofenceLat: employee.geofenceLat,
      geofenceLng: employee.geofenceLng,
      geofenceRadius: employee.geofenceRadius,
      companyGeofenceLat: company?.geofenceLat ?? null,
      companyGeofenceLng: company?.geofenceLng ?? null,
      companyGeofenceRadius: company?.geofenceRadius ?? null,
      effectiveLat: !useCompany && employee.geofenceLat != null ? employee.geofenceLat : company?.geofenceLat ?? null,
      effectiveLng: !useCompany && employee.geofenceLng != null ? employee.geofenceLng : company?.geofenceLng ?? null,
      effectiveRadius: employee.geofenceRadius ?? company?.geofenceRadius ?? 500,
    };
  }

  async setEmployeeGeofence(
    companyId: string,
    employeeId: string,
    data: { lat?: number | null; lng?: number | null; radius?: number | null; useCompanyGeofence?: boolean },
    userId?: string,
  ) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
      select: { id: true, companyId: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (data.radius != null && (Number.isNaN(Number(data.radius)) || Number(data.radius) < 0 || Number(data.radius) > 100000)) {
      throw new BadRequestException('Radius must be between 0 and 100000 metres');
    }
    const updated = await this.prisma.employee.update({
      where: { id: employeeId },
      data: {
        ...(data.lat !== undefined ? { geofenceLat: data.lat == null ? null : Number(data.lat) } : {}),
        ...(data.lng !== undefined ? { geofenceLng: data.lng == null ? null : Number(data.lng) } : {}),
        ...(data.radius !== undefined ? { geofenceRadius: data.radius == null ? null : Number(data.radius) } : {}),
        ...(data.useCompanyGeofence !== undefined ? { useCompanyGeofence: data.useCompanyGeofence } : {}),
      },
      select: { id: true, geofenceLat: true, geofenceLng: true, geofenceRadius: true, useCompanyGeofence: true, companyId: true },
    });
    await this.prisma.attendanceAudit.create({
      data: {
        companyId: updated.companyId || companyId,
        employeeId,
        action: 'GEOFENCE_OVERRIDE_UPDATED',
        actorId: userId ?? null,
        actorRole: 'hr',
        notes: `Per-employee geofence updated: lat=${updated.geofenceLat ?? '-'}, lng=${updated.geofenceLng ?? '-'}, radius=${updated.geofenceRadius ?? '-'}, useCompany=${updated.useCompanyGeofence}`,
      },
    });
    return updated;
  }

  /** Bulk-update geofence overrides for multiple selected employees. */
  async setBulkEmployeeGeofence(
    companyId: string,
    employeeIds: string[],
    data: { lat?: number | null; lng?: number | null; radius?: number | null; useCompanyGeofence?: boolean },
    userId?: string,
  ) {
    const uniqueIds = Array.from(new Set(employeeIds.filter(Boolean)));
    if (uniqueIds.length === 0) throw new BadRequestException('Select at least one employee');
    const results: Awaited<ReturnType<AttendanceService['setEmployeeGeofence']>>[] = [];
    for (const id of uniqueIds) {
      results.push(await this.setEmployeeGeofence(companyId, id, data, userId));
    }
    return { updated: results.length, employees: results };
  }

  /** Authorized retrieval of a check-in photo (own employee or HR/Admin in company scope). */
  async getCheckInPhoto(companyId: string, logId: string, userId: string) {
    const groupWide = await isGroupWideUser(this.prisma, userId);
    const log = await this.prisma.attendanceLog.findUnique({
      where: { id: logId },
      select: {
        id: true,
        employeeId: true,
        checkInPhotoUrl: true,
        checkInPhotoCapturedAt: true,
        latitude: true,
        longitude: true,
        locationAccuracy: true,
        distanceMeters: true,
        isWithinGeofence: true,
        employee: { select: { companyId: true } },
      },
    });
    if (!log) throw new NotFoundException('Attendance log not found');
    if (!groupWide && log.employee.companyId !== companyId) {
      throw new ForbiddenException('Attendance log does not belong to this company');
    }
    return {
      logId: log.id,
      employeeId: log.employeeId,
      photoUrl: log.checkInPhotoUrl,
      capturedAt: log.checkInPhotoCapturedAt,
      latitude: log.latitude,
      longitude: log.longitude,
      locationAccuracy: log.locationAccuracy,
      distanceMeters: log.distanceMeters,
      isWithinGeofence: log.isWithinGeofence,
    };
  }

  /** Company-level attendance policy map (literal keys) — single source of truth for rule flags. */
  private async getPolicyMap(companyId: string) {
    const policies = await this.prisma.attendancePolicy.findMany({ where: { companyId } });
    return new Map(policies.map(p => [p.key, p.value]));
  }
}


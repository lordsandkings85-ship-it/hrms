export interface ApprovedPermissionWindow {
  date: Date;
  fromTime: string;
  toTime: string;
  minutes: number;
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
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUTC - date.getTime();
}

export function zonedWallClockParts(timeZone: string, date: Date) {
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
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get('year'), m: get('month') - 1, d: get('day'), hh: get('hour'), mm: get('minute'), ss: get('second') };
}

export function zonedDateTimeAt(timeZone: string, y: number, m: number, d: number, h: number, min: number, s = 0): Date {
  const guess = new Date(Date.UTC(y, m, d, h, min, s));
  return new Date(guess.getTime() - tzOffsetMs(timeZone, guess));
}

function parseHHMM(value?: string | null): [number, number] | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value || '').trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return [h, m];
}

/**
 * Computes shift-based extra working minutes from worked duration + non-overlapping
 * approved permission minutes against the snapshotted shift requirement.
 * Employees without an assigned shift (`requiredMinutes` unset) earn 0.
 */
export function computeShiftExtraMinutes(
  workedMinutes: number,
  requiredMinutes: number | null | undefined,
  approvedPermissionMinutes = 0,
): number {
  if (requiredMinutes == null || requiredMinutes <= 0) return 0;
  const effectiveWorked = Math.max(0, workedMinutes) + Math.max(0, approvedPermissionMinutes);
  return Math.max(0, effectiveWorked - requiredMinutes);
}

/**
 * Calculates approved permission minutes that fall outside `[checkIn, checkOut]`
 * so time spent clocked in during an approved permission window is never double-counted.
 */
export function computeNonOverlappingPermissionMinutes(opts: {
  permissions: ApprovedPermissionWindow[];
  checkIn?: Date | null;
  checkOut?: Date | null;
  timeZone: string;
}): number {
  if (!opts.checkIn || !opts.checkOut || !opts.permissions.length) return 0;
  const punchStart = opts.checkIn.getTime();
  const punchEnd = opts.checkOut.getTime();
  if (punchEnd <= punchStart) return 0;

  let total = 0;
  for (const perm of opts.permissions) {
    const startParts = parseHHMM(perm.fromTime);
    const endParts = parseHHMM(perm.toTime);
    if (!startParts || !endParts) continue;

    const pDate = new Date(perm.date);
    const y = pDate.getUTCFullYear();
    const m = pDate.getUTCMonth();
    const d = pDate.getUTCDate();

    const pStart = zonedDateTimeAt(opts.timeZone, y, m, d, startParts[0], startParts[1]).getTime();
    const pEnd = zonedDateTimeAt(opts.timeZone, y, m, d, endParts[0], endParts[1]).getTime();
    if (pEnd <= pStart) continue;

    const overlapMs = Math.max(0, Math.min(punchEnd, pEnd) - Math.max(punchStart, pStart));
    const nonOverlapMins = Math.max(0, Math.round((pEnd - pStart - overlapMs) / 60000));
    const capped = Number.isFinite(perm.minutes) && perm.minutes > 0
      ? Math.min(perm.minutes, nonOverlapMins)
      : nonOverlapMins;
    total += capped;
  }
  return total;
}

/**
 * Fetches approved permissions for the attendance log's calendar date (in `timeZone`)
 * and returns only non-overlapping minutes usable for extra-hours calculation.
 */
export async function getApprovedPermissionMinutesForLog(
  prisma: any,
  opts: {
    employeeId: string;
    date: Date;
    checkIn?: Date | null;
    checkOut?: Date | null;
    timeZone: string;
  },
): Promise<number> {
  if (!opts.checkIn || !opts.checkOut) return 0;
  if (!prisma?.permissionRequest?.findMany) return 0;

  const wall = zonedWallClockParts(opts.timeZone, opts.checkIn ?? opts.date);
  const dayStart = new Date(Date.UTC(wall.y, wall.m, wall.d, 0, 0, 0, 0));
  const dayEnd = new Date(Date.UTC(wall.y, wall.m, wall.d + 1, 0, 0, 0, 0));

  const perms = await prisma.permissionRequest.findMany({
    where: {
      employeeId: opts.employeeId,
      status: 'approved',
      date: { gte: dayStart, lt: dayEnd },
    },
    select: { date: true, fromTime: true, toTime: true, minutes: true },
  });
  if (!Array.isArray(perms) || perms.length === 0) return 0;

  return computeNonOverlappingPermissionMinutes({
    permissions: perms,
    checkIn: opts.checkIn,
    checkOut: opts.checkOut,
    timeZone: opts.timeZone,
  });
}

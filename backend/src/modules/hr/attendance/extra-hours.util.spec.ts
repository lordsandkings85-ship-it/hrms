import {
  computeNonOverlappingPermissionMinutes,
  computeShiftExtraMinutes,
} from './extra-hours.util';

describe('extra-hours.util', () => {
  it('credits non-overlapping morning permission toward shift extra hours (LAK1801 scenario)', () => {
    // Shift 1: 09:30 - 18:30 IST (540 min)
    // Approved permission: 10:16 - 11:46 IST (90 min)
    // Punched in: 11:46:18 IST -> out: 20:13:46 IST (507 min)
    const checkIn = new Date('2026-12-10T06:16:18.285Z');
    const checkOut = new Date('2026-12-10T14:43:46.633Z');
    const workedMinutes = Math.round((checkOut.getTime() - checkIn.getTime()) / 60000);
    expect(workedMinutes).toBe(507);

    const permMinutes = computeNonOverlappingPermissionMinutes({
      permissions: [
        {
          date: new Date('2026-12-10T00:00:00.000Z'),
          fromTime: '10:16',
          toTime: '11:46',
          minutes: 90,
        },
      ],
      checkIn,
      checkOut,
      timeZone: 'Asia/Kolkata',
    });

    expect(permMinutes).toBe(90);
    expect(computeShiftExtraMinutes(workedMinutes, 540, permMinutes)).toBe(57);
  });

  it('does not double-count permission minutes that overlap punched work hours', () => {
    // Employee punched 09:30 - 19:00 IST (570 min) while also having an approved 17:00 - 18:30 permission
    const checkIn = new Date('2026-12-10T04:00:00.000Z');
    const checkOut = new Date('2026-12-10T13:30:00.000Z');
    const permMinutes = computeNonOverlappingPermissionMinutes({
      permissions: [
        {
          date: new Date('2026-12-10T00:00:00.000Z'),
          fromTime: '17:00',
          toTime: '18:30',
          minutes: 90,
        },
      ],
      checkIn,
      checkOut,
      timeZone: 'Asia/Kolkata',
    });

    expect(permMinutes).toBe(0);
    expect(computeShiftExtraMinutes(570, 540, permMinutes)).toBe(30);
  });

  it('clips partial overlap accurately', () => {
    // Permission 10:00 - 11:30 IST (90 min); employee checks in at 11:00 IST and out at 19:00 IST (480 min)
    const checkIn = new Date('2026-12-10T05:30:00.000Z');
    const checkOut = new Date('2026-12-10T13:30:00.000Z');
    const permMinutes = computeNonOverlappingPermissionMinutes({
      permissions: [
        {
          date: new Date('2026-12-10T00:00:00.000Z'),
          fromTime: '10:00',
          toTime: '11:30',
          minutes: 90,
        },
      ],
      checkIn,
      checkOut,
      timeZone: 'Asia/Kolkata',
    });

    expect(permMinutes).toBe(60);
    expect(computeShiftExtraMinutes(480, 540, permMinutes)).toBe(0);
  });

  it('returns 0 permission credit when check-out is missing', () => {
    const permMinutes = computeNonOverlappingPermissionMinutes({
      permissions: [
        {
          date: new Date('2026-12-10T00:00:00.000Z'),
          fromTime: '10:16',
          toTime: '11:46',
          minutes: 90,
        },
      ],
      checkIn: new Date('2026-12-10T06:16:18.285Z'),
      checkOut: null,
      timeZone: 'Asia/Kolkata',
    });

    expect(permMinutes).toBe(0);
    expect(computeShiftExtraMinutes(507, null, 90)).toBe(0);
  });
});

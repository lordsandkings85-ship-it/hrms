require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

(async () => {
  const cols = async (table) => {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${table}'`
    );
    return rows.map((r) => r.COLUMN_NAME);
  };

  const attendanceCols = await cols('AttendanceLog');
  const expectedAttendance = ['locationAccuracy','distanceMeters','checkInPhotoUrl','checkInPhotoCapturedAt','extraMinutes','checkoutType','noWorkReason'];
  console.log('AttendanceLog new columns:', expectedAttendance.map((c) => `${c}=${attendanceCols.includes(c) ? 'OK' : 'MISSING'}`).join(', '));

  const employeeCols = await cols('Employee');
  const expectedEmployee = ['geofenceLat','geofenceLng','geofenceRadius','useCompanyGeofence'];
  console.log('Employee geofence columns:', expectedEmployee.map((c) => `${c}=${employeeCols.includes(c) ? 'OK' : 'MISSING'}`).join(', '));

  const tables = await prisma.$queryRawUnsafe(
    `SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'DailyWorkReport'`
  );
  console.log('DailyWorkReport table exists:', tables.length > 0);

  const counts = await prisma.$queryRawUnsafe(
    `SELECT (SELECT COUNT(*) FROM AttendanceLog) AS logs, (SELECT COUNT(*) FROM Employee) AS employees, (SELECT COUNT(*) FROM Company) AS companies, (SELECT COUNT(*) FROM DailyWorkReport) AS reports`
  );
  console.log('Row counts:', JSON.stringify(counts[0], (k, v) => typeof v === 'bigint' ? Number(v) : v));

  const extra = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*) AS eligible, COALESCE(SUM(extraMinutes),0) AS totalExtra FROM AttendanceLog WHERE checkOut IS NOT NULL AND requiredMinutes IS NOT NULL`
  );
  console.log('Backfilled extraMinutes:', JSON.stringify(extra[0], (k, v) => typeof v === 'bigint' ? Number(v) : v));

  const geofenceDefault = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*) AS total, SUM(useCompanyGeofence) AS inherit FROM Employee`
  );
  console.log('Employee geofence defaults:', JSON.stringify(geofenceDefault[0], (k, v) => typeof v === 'bigint' ? Number(v) : v));

  await prisma.$disconnect();
})().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });

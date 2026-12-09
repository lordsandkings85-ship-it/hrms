-- Attendance enhancements (additive only)
--  - check-in photo / GPS accuracy fields on AttendanceLog
--  - shift-based extra working minutes (backfilled, no rows deleted)
--  - No-Work checkout metadata
--  - per-employee geofence overrides
--  - DailyWorkReport table + relations

-- 1. AttendanceLog: evidence + no-work + shift-based extra minutes
ALTER TABLE `AttendanceLog` ADD COLUMN `locationAccuracy` DOUBLE NULL;
ALTER TABLE `AttendanceLog` ADD COLUMN `distanceMeters` DOUBLE NULL;
ALTER TABLE `AttendanceLog` ADD COLUMN `checkInPhotoUrl` TEXT NULL;
ALTER TABLE `AttendanceLog` ADD COLUMN `checkInPhotoCapturedAt` DATETIME(3) NULL;
ALTER TABLE `AttendanceLog` ADD COLUMN `extraMinutes` INTEGER NOT NULL DEFAULT 0;
ALTER TABLE `AttendanceLog` ADD COLUMN `checkoutType` VARCHAR(191) NOT NULL DEFAULT 'NORMAL';
ALTER TABLE `AttendanceLog` ADD COLUMN `noWorkReason` TEXT NULL;
CREATE INDEX `AttendanceLog_checkoutType_idx` ON `AttendanceLog` (`checkoutType`);

-- Backfill extra minutes from the shift snapshot that is already stored on each row.
-- This does not alter the legacy overtimeMinutes values; those remain untouched.
UPDATE `AttendanceLog`
SET `extraMinutes` = GREATEST(0, COALESCE(`workedMinutes`, 0) - COALESCE(`requiredMinutes`, 0))
WHERE `checkOut` IS NOT NULL AND `requiredMinutes` IS NOT NULL;

-- 2. Employee-level geofence override (company geofence remains the fallback)
ALTER TABLE `Employee` ADD COLUMN `geofenceLat` DOUBLE NULL;
ALTER TABLE `Employee` ADD COLUMN `geofenceLng` DOUBLE NULL;
ALTER TABLE `Employee` ADD COLUMN `geofenceRadius` DOUBLE NULL;
ALTER TABLE `Employee` ADD COLUMN `useCompanyGeofence` BOOLEAN NOT NULL DEFAULT true;

-- 3. Daily work report submitted with checkout
CREATE TABLE `DailyWorkReport` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `attendanceLogId` VARCHAR(191) NULL,
    `date` DATETIME(3) NOT NULL,
    `content` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'submitted',
    `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `DailyWorkReport_attendanceLogId_key` (`attendanceLogId`),
    UNIQUE INDEX `DailyWorkReport_employeeId_date_key` (`employeeId`, `date`),
    INDEX `DailyWorkReport_companyId_date_idx` (`companyId`, `date`),
    INDEX `DailyWorkReport_employeeId_date_idx` (`employeeId`, `date`),
    CONSTRAINT `DailyWorkReport_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `DailyWorkReport_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `DailyWorkReport_attendanceLogId_fkey` FOREIGN KEY (`attendanceLogId`) REFERENCES `AttendanceLog`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

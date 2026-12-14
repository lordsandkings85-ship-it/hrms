-- Per-employee SMTP / Personal Mail connection and Daily Work Report email delivery audit

ALTER TABLE `DailyWorkReport`
  ADD COLUMN `emailStatus` VARCHAR(191) NULL,
  ADD COLUMN `emailSentFrom` VARCHAR(191) NULL,
  ADD COLUMN `emailSentTo` VARCHAR(191) NULL,
  ADD COLUMN `emailSentAt` DATETIME(3) NULL,
  ADD COLUMN `emailError` TEXT NULL;

CREATE TABLE `EmployeeMailConfig` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(191) NOT NULL DEFAULT 'gmail',
  `email` VARCHAR(191) NOT NULL,
  `smtpHost` VARCHAR(191) NOT NULL,
  `smtpPort` INTEGER NOT NULL DEFAULT 465,
  `smtpSecure` BOOLEAN NOT NULL DEFAULT true,
  `smtpPassEncrypted` TEXT NOT NULL,
  `customCc` TEXT NULL,
  `isConnected` BOOLEAN NOT NULL DEFAULT true,
  `lastVerifiedAt` DATETIME(3) NULL,
  `lastError` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `EmployeeMailConfig_employeeId_key`(`employeeId`),
  INDEX `EmployeeMailConfig_companyId_idx`(`companyId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmployeeMailConfig_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmployeeMailConfig_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

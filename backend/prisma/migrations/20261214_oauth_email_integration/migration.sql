-- Additive OAuth Email Integration, Resend OTP Verification, Immutable DailyCheckoutReport Snapshots,
-- Normalized CC Recipients, Durable Delivery Outbox, and Audit Logs (MySQL)

CREATE TABLE `EmployeeEmailConnection` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(191) NOT NULL DEFAULT 'GMAIL',
  `normalizedEmail` VARCHAR(191) NULL,
  `pendingEmail` VARCHAR(191) NULL,
  `pendingOtpVerifiedAt` DATETIME(3) NULL,
  `providerSubjectId` VARCHAR(191) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'NOT_CONNECTED',
  `encryptedAccessToken` TEXT NULL,
  `encryptedRefreshToken` TEXT NULL,
  `tokenExpiresAt` DATETIME(3) NULL,
  `grantedScopes` TEXT NULL,
  `connectedAt` DATETIME(3) NULL,
  `lastUsedAt` DATETIME(3) NULL,
  `lastErrorCode` VARCHAR(191) NULL,
  `lastErrorMessage` TEXT NULL,
  `disconnectedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `EmployeeEmailConnection_employeeId_key`(`employeeId`),
  INDEX `EmployeeEmailConnection_companyId_status_idx`(`companyId`, `status`),
  INDEX `EmployeeEmailConnection_normalizedEmail_idx`(`normalizedEmail`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmployeeEmailConnection_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmployeeEmailConnection_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `EmployeeEmailOtp` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `normalizedEmail` VARCHAR(191) NOT NULL,
  `otpHash` VARCHAR(191) NOT NULL,
  `purpose` VARCHAR(191) NOT NULL DEFAULT 'MAILBOX_CONNECT',
  `requestIp` VARCHAR(191) NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `consumedAt` DATETIME(3) NULL,
  `invalidatedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `EmployeeEmailOtp_employeeId_normalizedEmail_createdAt_idx`(`employeeId`, `normalizedEmail`, `createdAt`),
  INDEX `EmployeeEmailOtp_normalizedEmail_createdAt_idx`(`normalizedEmail`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmployeeEmailOtp_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmployeeEmailOtp_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `OAuthStateChallenge` (
  `id` VARCHAR(191) NOT NULL,
  `stateHash` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(191) NOT NULL,
  `verifiedEmail` VARCHAR(191) NOT NULL,
  `codeVerifierEncrypted` TEXT NOT NULL,
  `redirectTarget` VARCHAR(191) NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `consumedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `OAuthStateChallenge_stateHash_key`(`stateHash`),
  INDEX `OAuthStateChallenge_employeeId_createdAt_idx`(`employeeId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `OAuthStateChallenge_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `OAuthStateChallenge_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CompanyEmailIntegrationSettings` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `autoSendEnabled` BOOLEAN NOT NULL DEFAULT true,
  `employeeCanEditCc` BOOLEAN NOT NULL DEFAULT true,
  `requireConnectedMailbox` BOOLEAN NOT NULL DEFAULT false,
  `requireOtpVerification` BOOLEAN NOT NULL DEFAULT false,
  `gmailEnabled` BOOLEAN NOT NULL DEFAULT true,
  `microsoftEnabled` BOOLEAN NOT NULL DEFAULT true,
  `permittedCcDomains` TEXT NULL,
  `reportTemplateHeader` VARCHAR(191) NULL,
  `reportTemplateFooter` TEXT NULL,
  `testMode` BOOLEAN NOT NULL DEFAULT false,
  `testRecipientOverride` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `CompanyEmailIntegrationSettings_companyId_key`(`companyId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CompanyEmailIntegrationSettings_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `EmployeeReportEmailSettings` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `autoSendEnabled` BOOLEAN NOT NULL DEFAULT true,
  `useCompanyDefaults` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `EmployeeReportEmailSettings_employeeId_key`(`employeeId`),
  INDEX `EmployeeReportEmailSettings_companyId_idx`(`companyId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmployeeReportEmailSettings_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmployeeReportEmailSettings_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ReportCcRecipient` (
  `id` VARCHAR(191) NOT NULL,
  `scope` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NULL,
  `email` VARCHAR(191) NOT NULL,
  `createdBy` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `ReportCcRecipient_scope_companyId_employeeId_email_key`(`scope`, `companyId`, `employeeId`, `email`),
  INDEX `ReportCcRecipient_companyId_scope_idx`(`companyId`, `scope`),
  INDEX `ReportCcRecipient_employeeId_scope_idx`(`employeeId`, `scope`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ReportCcRecipient_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ReportCcRecipient_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `DailyCheckoutReport` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `attendanceLogId` VARCHAR(191) NULL,
  `attendanceDate` DATETIME(3) NOT NULL,
  `reportSnapshot` JSON NOT NULL,
  `reportVersion` INTEGER NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `DailyCheckoutReport_attendanceLogId_reportVersion_key`(`attendanceLogId`, `reportVersion`),
  INDEX `DailyCheckoutReport_companyId_attendanceDate_idx`(`companyId`, `attendanceDate`),
  INDEX `DailyCheckoutReport_employeeId_attendanceDate_idx`(`employeeId`, `attendanceDate`),
  PRIMARY KEY (`id`),
  CONSTRAINT `DailyCheckoutReport_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `DailyCheckoutReport_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `DailyCheckoutReport_attendanceLogId_fkey` FOREIGN KEY (`attendanceLogId`) REFERENCES `AttendanceLog`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `EmailDeliveryLog` (
  `id` VARCHAR(191) NOT NULL,
  `reportId` VARCHAR(191) NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `connectionId` VARCHAR(191) NULL,
  `provider` VARCHAR(191) NOT NULL,
  `authenticatedSender` VARCHAR(191) NULL,
  `toRecipients` TEXT NOT NULL,
  `ccRecipients` TEXT NOT NULL,
  `subject` VARCHAR(191) NOT NULL,
  `providerMessageId` VARCHAR(191) NULL,
  `idempotencyKey` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  `attemptCount` INTEGER NOT NULL DEFAULT 0,
  `nextRetryAt` DATETIME(3) NULL,
  `lastErrorCode` VARCHAR(191) NULL,
  `safeErrorMessage` TEXT NULL,
  `isTest` BOOLEAN NOT NULL DEFAULT false,
  `acceptedAt` DATETIME(3) NULL,
  `sentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `EmailDeliveryLog_idempotencyKey_key`(`idempotencyKey`),
  INDEX `EmailDeliveryLog_companyId_status_createdAt_idx`(`companyId`, `status`, `createdAt`),
  INDEX `EmailDeliveryLog_employeeId_createdAt_idx`(`employeeId`, `createdAt`),
  INDEX `EmailDeliveryLog_status_nextRetryAt_idx`(`status`, `nextRetryAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmailDeliveryLog_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmailDeliveryLog_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmailDeliveryLog_reportId_fkey` FOREIGN KEY (`reportId`) REFERENCES `DailyCheckoutReport`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `EmailDeliveryLog_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `EmployeeEmailConnection`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `EmailAuditLog` (
  `id` VARCHAR(191) NOT NULL,
  `actorId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NULL,
  `action` VARCHAR(191) NOT NULL,
  `metadata` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `EmailAuditLog_companyId_createdAt_idx`(`companyId`, `createdAt`),
  INDEX `EmailAuditLog_employeeId_createdAt_idx`(`employeeId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmailAuditLog_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmailAuditLog_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

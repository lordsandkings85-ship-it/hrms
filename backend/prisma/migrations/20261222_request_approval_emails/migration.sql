-- Additive Request Approval Emails & Signed Action Tokens (Leave, Permission, Regularization, Shift Change, Comp-Off, Overtime)

ALTER TABLE `CompanyEmailIntegrationSettings`
  ADD COLUMN `sendRequestApprovalEmails` BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE `ApprovalEmailDispatch` (
  `id` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `requestType` VARCHAR(191) NOT NULL,
  `requestId` VARCHAR(191) NOT NULL,
  `connectionId` VARCHAR(191) NULL,
  `provider` VARCHAR(191) NOT NULL DEFAULT 'NONE',
  `authenticatedSender` VARCHAR(191) NULL,
  `toRecipients` TEXT NOT NULL,
  `ccRecipients` TEXT NOT NULL,
  `subject` VARCHAR(191) NOT NULL,
  `payloadSnapshot` JSON NOT NULL,
  `providerMessageId` VARCHAR(191) NULL,
  `idempotencyKey` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  `attemptCount` INTEGER NOT NULL DEFAULT 0,
  `nextRetryAt` DATETIME(3) NULL,
  `lastErrorCode` VARCHAR(191) NULL,
  `safeErrorMessage` TEXT NULL,
  `acceptedAt` DATETIME(3) NULL,
  `sentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `ApprovalEmailDispatch_idempotencyKey_key`(`idempotencyKey`),
  INDEX `ApprovalEmailDispatch_companyId_requestType_createdAt_idx`(`companyId`, `requestType`, `createdAt`),
  INDEX `ApprovalEmailDispatch_requestType_requestId_idx`(`requestType`, `requestId`),
  INDEX `ApprovalEmailDispatch_status_nextRetryAt_idx`(`status`, `nextRetryAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `ApprovalEmailDispatch_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ApprovalEmailDispatch_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ApprovalEmailDispatch_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `EmployeeEmailConnection`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `EmailApprovalToken` (
  `id` VARCHAR(191) NOT NULL,
  `dispatchId` VARCHAR(191) NOT NULL,
  `companyId` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `requestType` VARCHAR(191) NOT NULL,
  `requestId` VARCHAR(191) NOT NULL,
  `action` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(191) NOT NULL,
  `recipientEmail` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `consumedAt` DATETIME(3) NULL,
  `invalidatedAt` DATETIME(3) NULL,
  `decisionNote` TEXT NULL,
  `actedByUserId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `EmailApprovalToken_tokenHash_key`(`tokenHash`),
  INDEX `EmailApprovalToken_requestType_requestId_consumedAt_invalidatedAt_idx`(`requestType`, `requestId`, `consumedAt`, `invalidatedAt`),
  INDEX `EmailApprovalToken_companyId_createdAt_idx`(`companyId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `EmailApprovalToken_dispatchId_fkey` FOREIGN KEY (`dispatchId`) REFERENCES `ApprovalEmailDispatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmailApprovalToken_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `EmailApprovalToken_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

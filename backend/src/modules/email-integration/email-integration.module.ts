import { Module } from '@nestjs/common';
import { TokenCryptoService } from './services/token-crypto.service';
import { ResendOtpService } from './services/resend-otp.service';
import { GmailProviderAdapter } from './adapters/gmail-provider.adapter';
import { MicrosoftGraphProviderAdapter } from './adapters/microsoft-graph-provider.adapter';
import { EmailConnectionService } from './services/email-connection.service';
import { DailyReportSnapshotService } from './services/daily-report-snapshot.service';
import { EmailDeliveryQueueService } from './services/email-delivery-queue.service';
import { ApprovalActionRegistryService } from './services/approval-action-registry.service';
import { RequestApprovalEmailService } from './services/request-approval-email.service';
import { EmailIntegrationController } from './controllers/email-integration.controller';
import { DailyReportsController } from './controllers/daily-reports.controller';
import { AdminEmailIntegrationController } from './controllers/admin-email-integration.controller';
import { RequestApprovalActionController } from './controllers/request-approval-action.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [
    EmailIntegrationController,
    DailyReportsController,
    AdminEmailIntegrationController,
    RequestApprovalActionController,
  ],
  providers: [
    TokenCryptoService,
    ResendOtpService,
    GmailProviderAdapter,
    MicrosoftGraphProviderAdapter,
    EmailConnectionService,
    DailyReportSnapshotService,
    EmailDeliveryQueueService,
    ApprovalActionRegistryService,
    RequestApprovalEmailService,
  ],
  exports: [
    EmailConnectionService,
    DailyReportSnapshotService,
    EmailDeliveryQueueService,
    ApprovalActionRegistryService,
    RequestApprovalEmailService,
  ],
})
export class EmailIntegrationModule {}

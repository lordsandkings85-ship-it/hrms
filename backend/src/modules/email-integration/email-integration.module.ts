import { Module } from '@nestjs/common';
import { TokenCryptoService } from './services/token-crypto.service';
import { ResendOtpService } from './services/resend-otp.service';
import { GmailProviderAdapter } from './adapters/gmail-provider.adapter';
import { MicrosoftGraphProviderAdapter } from './adapters/microsoft-graph-provider.adapter';
import { EmailConnectionService } from './services/email-connection.service';
import { DailyReportSnapshotService } from './services/daily-report-snapshot.service';
import { EmailDeliveryQueueService } from './services/email-delivery-queue.service';
import { EmailIntegrationController } from './controllers/email-integration.controller';
import { DailyReportsController } from './controllers/daily-reports.controller';
import { AdminEmailIntegrationController } from './controllers/admin-email-integration.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [
    EmailIntegrationController,
    DailyReportsController,
    AdminEmailIntegrationController,
  ],
  providers: [
    TokenCryptoService,
    ResendOtpService,
    GmailProviderAdapter,
    MicrosoftGraphProviderAdapter,
    EmailConnectionService,
    DailyReportSnapshotService,
    EmailDeliveryQueueService,
  ],
  exports: [EmailConnectionService, DailyReportSnapshotService, EmailDeliveryQueueService],
})
export class EmailIntegrationModule {}

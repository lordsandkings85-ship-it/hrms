import { Module } from '@nestjs/common';
import { PermissionRequestController } from './permission-request.controller';
import { PermissionRequestService } from './permission-request.service';
import { EmailIntegrationModule } from '../../email-integration/email-integration.module';

@Module({
  imports: [EmailIntegrationModule],
  controllers: [PermissionRequestController],
  providers: [PermissionRequestService],
  exports: [PermissionRequestService],
})
export class PermissionRequestModule {}
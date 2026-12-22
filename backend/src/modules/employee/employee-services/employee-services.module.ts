import { Module } from '@nestjs/common';
import { EmployeeServicesService } from './employee-services.service';
import { EmployeeServicesController } from './employee-services.controller';
import { EmailIntegrationModule } from '../../email-integration/email-integration.module';

@Module({
  imports: [EmailIntegrationModule],
  controllers: [EmployeeServicesController],
  providers: [EmployeeServicesService],
  exports: [EmployeeServicesService],
})
export class EmployeeServicesModule {}

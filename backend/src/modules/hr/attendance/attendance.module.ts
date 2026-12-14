import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceAutoMarkService } from './attendance-auto-mark.service';
import { DailyWorkReportsService } from './daily-work-reports.service';
import { EmployeeMailService } from './employee-mail.service';
import { DailyWorkReportMailerService } from './daily-work-report-mailer.service';
import { MailModule } from '../../../common/mail/mail.module';
import { EmailIntegrationModule } from '../../email-integration/email-integration.module';

@Module({
  imports: [MailModule, EmailIntegrationModule],
  controllers: [AttendanceController],
  providers: [
    AttendanceService,
    AttendanceAutoMarkService,
    DailyWorkReportsService,
    EmployeeMailService,
    DailyWorkReportMailerService,
  ],
  exports: [
    AttendanceService,
    DailyWorkReportsService,
    EmployeeMailService,
    DailyWorkReportMailerService,
  ],
})
export class AttendanceModule {}

import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceAutoMarkService } from './attendance-auto-mark.service';
import { DailyWorkReportsService } from './daily-work-reports.service';

@Module({
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceAutoMarkService, DailyWorkReportsService],
  exports: [AttendanceService, DailyWorkReportsService],
})
export class AttendanceModule {}


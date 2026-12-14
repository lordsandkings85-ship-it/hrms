import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../../../common/decorators/current-user.decorator';
import { EmailDeliveryQueueService } from '../services/email-delivery-queue.service';

@UseGuards(JwtAuthGuard)
@Controller('daily-reports')
export class DailyReportsController {
  constructor(private queue: EmailDeliveryQueueService) {}

  @Get()
  listMyReports(
    @CurrentUser() user: AuthUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.queue.listMyDailyReports(user.userId, Number(page) || 1, Number(pageSize) || 20);
  }

  @Get(':id')
  getMyReport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.queue.getMyDailyReportDetail(user.userId, id);
  }

  @Get(':id/email-status')
  async getMyReportEmailStatus(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const report = await this.queue.getMyDailyReportDetail(user.userId, id);
    return {
      reportId: report.id,
      deliveryLogs: report.deliveryLogs,
    };
  }

  @Post(':id/retry')
  retryMyReport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.queue.retryReportForEmployee(user.userId, id);
  }
}

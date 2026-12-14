import { BadRequestException, Body, Controller, Delete, Get, Param, Post, Query, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Permissions } from '../../../common/decorators/permissions.decorator';
import { CurrentUser, AuthUser } from '../../../common/decorators/current-user.decorator';
import { AttendanceService } from './attendance.service';
import { DailyWorkReportsService } from './daily-work-reports.service';
import { EmployeeMailService, MailProviderKey } from './employee-mail.service';
import { DailyWorkReportMailerService } from './daily-work-report-mailer.service';

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('attendance')
export class AttendanceController {
  constructor(
    private attendanceService: AttendanceService,
    private dailyWorkReports: DailyWorkReportsService,
    private employeeMail: EmployeeMailService,
    private dailyReportMailer: DailyWorkReportMailerService,
  ) {}

  @Post('check-in')
  @Permissions({ module: 'attendance', action: 'create' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  checkIn(
    @CurrentUser() user: AuthUser,
    @Body() body: {
      employeeId: string; method: string; lat?: number | string; lng?: number | string; macAddress?: string;
      photoUrl?: string; locationAccuracy?: number | string;
    },
    @Req() req: any,
    @UploadedFile() file?: { mimetype: string; buffer: Buffer },
  ) {
    const mac = body.macAddress || (req?.headers?.['x-device-mac'] as string) || undefined;
    const num = (v?: number | string) => (v !== undefined && v !== null && v !== '' ? Number(v) : undefined);
    let photoUrl = body.photoUrl;
    if (!photoUrl && file?.buffer) {
      const allowed = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
      if (!allowed.has(file.mimetype?.toLowerCase())) {
        throw new BadRequestException('Invalid check-in photo format (PNG, JPEG, or WebP required)');
      }
      photoUrl = `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
    }
    return this.attendanceService.checkIn(
      user.companyId,
      body.employeeId,
      body.method,
      num(body.lat),
      num(body.lng),
      user.userId,
      mac,
      photoUrl,
      num(body.locationAccuracy),
    );
  }

  @Get('check-in/photo/:logId')
  @Permissions({ module: 'attendance', action: 'view' })
  getCheckInPhoto(@CurrentUser() user: AuthUser, @Param('logId') logId: string) {
    return this.attendanceService.getCheckInPhoto(user.companyId, logId, user.userId);
  }

  @Post('check-out/:logId')
  checkOut(
    @CurrentUser() user: AuthUser,
    @Param('logId') logId: string,
    @Body() body?: { reportContent?: string; cc?: string | string[]; lat?: number; lng?: number },
  ) {
    return this.attendanceService.checkOut(user.companyId, logId, user.userId, body || undefined);
  }

  @Post('check-out-no-work/:logId')
  checkOutNoWork(
    @CurrentUser() user: AuthUser,
    @Param('logId') logId: string,
    @Body() body: { reason: string },
  ) {
    return this.attendanceService.checkOutNoWork(user.companyId, logId, user.userId, body?.reason);
  }

  @Post('manual')
  @Permissions({ module: 'attendance', action: 'edit' })
  manualPunch(
    @CurrentUser() user: AuthUser,
    @Body() body: { employeeId: string; date: string; time: string; type: 'IN' | 'OUT'; reason?: string },
  ) {
    return this.attendanceService.manualPunch(user.companyId, body.employeeId, body.date, body.time, body.type, body.reason, user.userId);
  }

  @Get('employee/:employeeId')
  @Permissions({ module: 'attendance', action: 'view' })
  listForEmployee(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.attendanceService.listForEmployee(user.companyId, employeeId, from, to, user.userId);
  }

  @Get('today')
  @Permissions({ module: 'attendance', action: 'view' })
  listToday(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.attendanceService.listForCompany(user.companyId, date, user.userId);
  }

  @Get('absent')
  @Permissions({ module: 'attendance', action: 'view' })
  listAbsent(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.attendanceService.listAbsent(user.companyId, date, user.userId);
  }

  @Get('today/status/:employeeId')
  @Permissions({ module: 'attendance', action: 'view' })
  todayStatus(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string) {
    return this.attendanceService.getTodayStatus(user.companyId, employeeId, user.userId);
  }

  // Bulk month-wide endpoints. These return EVERY active employee in scope and take no
  // employeeId, so the PermissionsGuard self-service bypass can never apply to them and a
  // plain `attendance:view` grant would read the whole group. Require `export` instead —
  // employees self-serve through `GET attendance/summary/:employeeId`.
  @Get('monthly')
  @Permissions({ module: 'attendance', action: 'export' })
  listMonthly(
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    return this.attendanceService.listForCompanyMonth(
      user.companyId,
      year ? Number(year) : undefined,
      month ? Number(month) : undefined,
      user.userId,
    );
  }

  @Get('monthly/working-days')
  @Permissions({ module: 'attendance', action: 'export' })
  monthlyWorkdays(
    @CurrentUser() user: AuthUser,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    return this.attendanceService.monthlyWorkdaySummaries(
      user.companyId,
      year ? Number(year) : undefined,
      month ? Number(month) : undefined,
      user.userId,
    );
  }

  @Get('summary/:employeeId')
  @Permissions({ module: 'attendance', action: 'view' })
  monthlySummary(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    const now = new Date();
    return this.attendanceService.getMonthlySummary(
      user.companyId,
      employeeId,
      year ? Number(year) : now.getFullYear(),
      month ? Number(month) : now.getMonth() + 1,
      user.userId,
    );
  }

  @Get('regularize/pending')
  @Permissions({ module: 'attendance', action: 'view' })
  listPendingRegularizations(@CurrentUser() user: AuthUser) {
    return this.attendanceService.listPendingRegularizations(user.companyId, user.userId);
  }

  @Get('regularize')
  @Permissions({ module: 'attendance', action: 'view' })
  listRegularizations(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
  ) {
    return this.attendanceService.listRegularizations(user.companyId, status, user.userId);
  }

  @Get('regularize/report')
  @Permissions({ module: 'attendance', action: 'export' })
  regularizationReport(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('designationId') designationId?: string,
    @Query('branchId') branchId?: string,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
  ) {
    return this.attendanceService.getRegularizationReport(user.companyId, user.userId, {
      from, to, employeeId, departmentId, designationId, branchId, companyId, status, type,
    });
  }

  @Get('regularize/summary')
  @Permissions({ module: 'attendance', action: 'export' })
  regularizationSummary(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('designationId') designationId?: string,
    @Query('branchId') branchId?: string,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
  ) {
    return this.attendanceService.getRegularizationSummary(user.companyId, user.userId, {
      from, to, employeeId, departmentId, designationId, branchId, companyId, status, type,
    });
  }

  @Post('regularize/:logId')
  @Permissions({ module: 'attendance', action: 'create' })
  requestRegularization(
    @CurrentUser() user: AuthUser,
    @Param('logId') logId: string,
    @Body() body: { employeeId: string; requestedCheckIn?: string; requestedCheckOut?: string; reason?: string; note?: string; type?: string },
  ) {
    return this.attendanceService.requestRegularization(
      user.companyId,
      logId,
      body.employeeId,
      body.requestedCheckIn,
      body.requestedCheckOut,
      body.reason || body.note || '',
      body.type || 'regularization',
      user.userId,
    );
  }

  @Post('regularize/:requestId/approve')
  @Permissions({ module: 'attendance', action: 'approve' })
  approveRegularization(
    @CurrentUser() user: AuthUser,
    @Param('requestId') requestId: string,
    @Body() body: { status?: string; note?: string },
  ) {
    if (body.status === 'rejected') {
      return this.attendanceService.rejectRegularization(requestId, user.companyId, user.userId);
    }
    return this.attendanceService.approveRegularization(requestId, user.companyId, user.userId, body.note);
  }

  @Post('regularize/:requestId/reject')
  @Permissions({ module: 'attendance', action: 'approve' })
  rejectRegularization(
    @CurrentUser() user: AuthUser,
    @Param('requestId') requestId: string,
    @Body() body: { status?: string },
  ) {
    if (body.status === 'approved') {
      return this.attendanceService.approveRegularization(requestId, user.companyId, user.userId);
    }
    return this.attendanceService.rejectRegularization(requestId, user.companyId, user.userId);
  }

  @Post('geofence')
  @Permissions({ module: 'attendance', action: 'edit' })
  setGeofence(@CurrentUser() user: AuthUser, @Body() body: { lat: number; lng: number; radius: number }) {
    return this.attendanceService.setGeofence(user.companyId, body.lat, body.lng, body.radius);
  }

  @Get('geofence')
  getGeofence(@CurrentUser() user: AuthUser, @Query('employeeId') employeeId?: string) {
    return this.attendanceService.getGeofence(user.companyId, employeeId);
  }

  @Get('geofence/employee/:employeeId')
  @Permissions({ module: 'attendance', action: 'view' })
  getEmployeeGeofence(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string) {
    return this.attendanceService.getEmployeeGeofence(user.companyId, employeeId, user.userId);
  }

  @Post('geofence/employee/:employeeId')
  @Permissions({ module: 'attendance', action: 'edit' })
  setEmployeeGeofence(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Body() body: { lat?: number | null; lng?: number | null; radius?: number | null; useCompanyGeofence?: boolean },
  ) {
    return this.attendanceService.setEmployeeGeofence(user.companyId, employeeId, body, user.userId);
  }

  @Post('geofence/employees/bulk')
  @Permissions({ module: 'attendance', action: 'edit' })
  setBulkEmployeeGeofence(
    @CurrentUser() user: AuthUser,
    @Body() body: { employeeIds: string[]; lat?: number | null; lng?: number | null; radius?: number | null; useCompanyGeofence?: boolean },
  ) {
    return this.attendanceService.setBulkEmployeeGeofence(user.companyId, body.employeeIds || [], body, user.userId);
  }

  // ---- Daily work reports -------------------------------------------------

  @Post('daily-report')
  submitDailyReport(
    @CurrentUser() user: AuthUser,
    @Body() body: { employeeId: string; content: string; date?: string; attendanceLogId?: string },
  ) {
    return this.dailyWorkReports.upsert(user.companyId, body.employeeId, body, user.userId);
  }

  @Get('daily-report/my')
  myDailyReports(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.dailyWorkReports.listMineForUser(user.userId, from, to);
  }

  @Get('daily-report')
  @Permissions({ module: 'attendance', action: 'view' })
  listDailyReports(
    @CurrentUser() user: AuthUser,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('checkoutType') checkoutType?: string,
  ) {
    return this.dailyWorkReports.listForCompany(
      user.companyId,
      { employeeId, departmentId, from, to, search, checkoutType },
      user.userId,
    );
  }

  @Get('daily-report/mail-config')
  getMyMailConfig(@CurrentUser() user: AuthUser) {
    return this.employeeMail.getMyConfig(user.userId);
  }

  @Post('daily-report/mail-config')
  connectMyMail(
    @CurrentUser() user: AuthUser,
    @Body() body: {
      provider?: MailProviderKey;
      email?: string;
      password?: string;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      customCc?: string | null;
    },
  ) {
    return this.employeeMail.connectMyMail(user.userId, body);
  }

  @Post('daily-report/mail-config/cc')
  updateMyCc(
    @CurrentUser() user: AuthUser,
    @Body() body?: { customCc?: string | null },
  ) {
    return this.employeeMail.updateMyCc(user.userId, body?.customCc ?? null);
  }

  @Post('daily-report/mail-config/test')
  testMyMail(
    @CurrentUser() user: AuthUser,
    @Body() body?: { to?: string },
  ) {
    return this.employeeMail.sendTestMail(user.userId, body?.to);
  }

  @Delete('daily-report/mail-config')
  disconnectMyMail(@CurrentUser() user: AuthUser) {
    return this.employeeMail.disconnectMyMail(user.userId);
  }

  @Post('daily-report/:id/resend-email')
  resendDailyReportEmail(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body?: { cc?: string | string[] },
  ) {
    return this.dailyReportMailer.resendForUser(user.companyId, id, user.userId, body?.cc);
  }

  @Get('daily-report/:id')
  @Permissions({ module: 'attendance', action: 'view' })
  getDailyReport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.dailyWorkReports.get(user.companyId, id, user.userId);
  }
}

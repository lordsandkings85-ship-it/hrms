import { Body, Controller, Get, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser, AuthUser } from '../../../common/decorators/current-user.decorator';
import { EmailConnectionService } from '../services/email-connection.service';
import { ResendOtpService } from '../services/resend-otp.service';
import { EmailDeliveryQueueService } from '../services/email-delivery-queue.service';
import { RequestApprovalEmailService } from '../services/request-approval-email.service';
import { RequestOtpDto, UpdateEmployeeCcDto, VerifyOtpDto } from '../dto/email-integration.dto';
import { deriveBackendCallbackUri, MailboxProvider } from '../email-integration.config';

function clientIp(req: Request): string | undefined {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip;
}

function requestOriginHint(req: Request): string | undefined {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.trim()) return origin.trim();
  const referer = req.headers.referer;
  if (typeof referer === 'string' && /^https?:\/\//i.test(referer)) {
    try {
      return new URL(referer).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function requestCallbackUri(req: Request, provider: MailboxProvider): string {
  const xfProto = req.headers['x-forwarded-proto'];
  const proto = typeof xfProto === 'string' && xfProto.trim() ? xfProto.split(',')[0].trim() : req.protocol;
  const host = (req.get('host') || '').trim();
  return deriveBackendCallbackUri(provider, proto, host);
}

@Controller('email-integration')
export class EmailIntegrationController {
  constructor(
    private connections: EmailConnectionService,
    private otpService: ResendOtpService,
    private queue: EmailDeliveryQueueService,
    private requestApprovals: RequestApprovalEmailService,
  ) {}

  @UseGuards(JwtAuthGuard)
  @Get('status')
  getStatus(@CurrentUser() user: AuthUser) {
    return this.connections.getStatus(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/request')
  async requestOtp(
    @CurrentUser() user: AuthUser,
    @Body() dto: RequestOtpDto,
    @Req() req: Request,
  ) {
    const ctx = await this.connections.resolveEmployeeContext(user.userId);
    return this.otpService.requestOtp({
      employeeId: ctx.employee.id,
      companyId: ctx.companyId,
      email: dto.email,
      provider: dto.provider,
      requestIp: clientIp(req),
      actorId: user.userId,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post('otp/verify')
  async verifyOtp(@CurrentUser() user: AuthUser, @Body() dto: VerifyOtpDto) {
    const ctx = await this.connections.resolveEmployeeContext(user.userId);
    return this.otpService.verifyOtp({
      employeeId: ctx.employee.id,
      companyId: ctx.companyId,
      email: dto.email,
      otp: dto.otp,
      actorId: user.userId,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Post('gmail/connect')
  connectGmail(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Body() body?: { emailHint?: string },
  ) {
    return this.connections.beginOAuthConnect({
      userId: user.userId,
      provider: 'GMAIL',
      isReconnect: false,
      emailHint: body?.emailHint,
      requestOrigin: requestOriginHint(req),
      callbackRedirectUri: requestCallbackUri(req, 'GMAIL'),
    });
  }

  @Get('gmail/callback')
  async gmailCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Query('error_description') errorDescription: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.connections.handleOAuthCallback({
      provider: 'GMAIL',
      code,
      state,
      error,
      errorDescription,
      callbackRedirectUri: requestCallbackUri(req, 'GMAIL'),
    });
    return res.redirect(result.redirectUrl);
  }

  @UseGuards(JwtAuthGuard)
  @Post('outlook/connect')
  connectOutlook(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Body() body?: { emailHint?: string },
  ) {
    return this.connections.beginOAuthConnect({
      userId: user.userId,
      provider: 'MICROSOFT',
      isReconnect: false,
      emailHint: body?.emailHint,
      requestOrigin: requestOriginHint(req),
      callbackRedirectUri: requestCallbackUri(req, 'MICROSOFT'),
    });
  }

  @Get('outlook/callback')
  async outlookCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Query('error_description') errorDescription: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.connections.handleOAuthCallback({
      provider: 'MICROSOFT',
      code,
      state,
      error,
      errorDescription,
      callbackRedirectUri: requestCallbackUri(req, 'MICROSOFT'),
    });
    return res.redirect(result.redirectUrl);
  }

  @UseGuards(JwtAuthGuard)
  @Post('reconnect')
  async reconnect(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Body() body?: { provider?: 'GMAIL' | 'MICROSOFT' },
  ) {
    const status = await this.connections.getStatus(user.userId);
    const provider = body?.provider || status.provider || 'GMAIL';
    return this.connections.beginOAuthConnect({
      userId: user.userId,
      provider,
      isReconnect: true,
      requestOrigin: requestOriginHint(req),
      callbackRedirectUri: requestCallbackUri(req, provider),
    });
  }

  @UseGuards(JwtAuthGuard)
  @Post('disconnect')
  async disconnect(@CurrentUser() user: AuthUser) {
    const ctx = await this.connections.resolveEmployeeContext(user.userId);
    return this.connections.disconnectEmployeeMailbox({
      employeeId: ctx.employee.id,
      companyId: ctx.companyId,
      actorId: user.userId,
      reason: 'Disconnected by employee',
    });
  }

  @UseGuards(JwtAuthGuard)
  @Post('test')
  async sendTest(
    @CurrentUser() user: AuthUser,
    @Body() body?: { kind?: 'report' | 'leave' | 'both' },
  ) {
    const kind = body?.kind || 'both';
    if (kind === 'leave') {
      const ctx = await this.connections.resolveEmployeeContext(user.userId);
      return this.requestApprovals.sendTestLeaveEmail({
        companyId: ctx.companyId,
        actorUserId: user.userId,
        employeeId: ctx.employee.id,
      });
    }

    const reportRes = await this.queue.sendTestEmail(user.userId);
    let leaveTest: any = null;
    if (kind === 'both') {
      const ctx = await this.connections.resolveEmployeeContext(user.userId);
      leaveTest = await this.requestApprovals
        .sendTestLeaveEmail({
          companyId: ctx.companyId,
          actorUserId: user.userId,
          employeeId: ctx.employee.id,
        })
        .catch((err) => ({ ok: false, error: err?.message || 'Leave test failed' }));
    }
    return { ...reportRes, leaveTest };
  }

  @UseGuards(JwtAuthGuard)
  @Post('test-leave')
  async sendTestLeave(@CurrentUser() user: AuthUser) {
    const ctx = await this.connections.resolveEmployeeContext(user.userId);
    return this.requestApprovals.sendTestLeaveEmail({
      companyId: ctx.companyId,
      actorUserId: user.userId,
      employeeId: ctx.employee.id,
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('cc')
  getCc(@CurrentUser() user: AuthUser) {
    return this.connections.getEmployeeCc(user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @Put('cc')
  updateCc(@CurrentUser() user: AuthUser, @Body() dto: UpdateEmployeeCcDto) {
    return this.connections.updateEmployeeCc(user.userId, dto);
  }
}

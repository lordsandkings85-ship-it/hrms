import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Permissions } from '../../../common/decorators/permissions.decorator';
import { CurrentUser, AuthUser } from '../../../common/decorators/current-user.decorator';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  deriveBackendCallbackUri,
  FIXED_PRIMARY_TO_EMAIL,
  inspectEmailIntegrationEnv,
  normalizeAndValidateCcList,
} from '../email-integration.config';
import { EmailConnectionService } from '../services/email-connection.service';
import { EmailDeliveryQueueService } from '../services/email-delivery-queue.service';
import { RequestApprovalEmailService } from '../services/request-approval-email.service';
import { ManagementReplyMailerService } from '../services/management-reply-mailer.service';
import {
  AdminDisconnectDto,
  AdminTestLeaveEmailDto,
  TestReplyEmailDto,
  UpdateCompanyEmailSettingsDto,
  UpdateManagementReplyConfigDto,
  UpdateOAuthAppCredentialsDto,
} from '../dto/email-integration.dto';

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('admin/email-integration')
export class AdminEmailIntegrationController {
  constructor(
    private prisma: PrismaService,
    private connections: EmailConnectionService,
    private queue: EmailDeliveryQueueService,
    private requestApprovals: RequestApprovalEmailService,
    private managementReply: ManagementReplyMailerService,
  ) {}

  @Get('settings')
  @Permissions({ module: 'settings', action: 'view' })
  async getSettings(@CurrentUser() user: AuthUser, @Req() req?: Request) {
    const xfProto = req?.headers?.['x-forwarded-proto'];
    const proto =
      typeof xfProto === 'string' && xfProto.trim()
        ? xfProto.split(',')[0].trim()
        : req?.protocol;
    const host = (req?.get?.('host') || '').trim();
    const fallbackGoogle = deriveBackendCallbackUri('GMAIL', proto, host);
    const fallbackMs = deriveBackendCallbackUri('MICROSOFT', proto, host);

    const [bundle, oauthApps, managementReply] = await Promise.all([
      this.connections.ensureCompanySettings(user.companyId),
      this.connections.getMaskedCompanyOAuthApps(user.companyId, fallbackGoogle, fallbackMs),
      this.managementReply.getMaskedConfig(user.companyId),
    ]);
    const env = inspectEmailIntegrationEnv();
    return {
      fixedTo: FIXED_PRIMARY_TO_EMAIL,
      settings: bundle.settings,
      defaultCcRecipients: bundle.defaultCc,
      oauthApps,
      managementReply,
      providerReadiness: {
        resendConfigured: env.resendConfigured,
        gmailConfigured: oauthApps.google.configured,
        gmailSource: oauthApps.google.source,
        microsoftConfigured: oauthApps.microsoft.configured,
        microsoftSource: oauthApps.microsoft.source,
        managementReplyConfigured: managementReply.configured,
        managementReplySource: managementReply.effectiveSource,
        missingEnvKeys: env.missing,
      },
    };
  }

  @Put('oauth-apps')
  @Permissions({ module: 'settings', action: 'edit' })
  async updateOAuthApps(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateOAuthAppCredentialsDto,
  ) {
    return this.connections.saveCompanyOAuthApps(
      user.companyId,
      user.userId,
      dto,
      Boolean(user.isSuperAdmin),
    );
  }

  @Put('settings')
  @Permissions({ module: 'settings', action: 'edit' })
  async updateSettings(@CurrentUser() user: AuthUser, @Body() dto: UpdateCompanyEmailSettingsDto) {
    const bundle = await this.connections.ensureCompanySettings(user.companyId);
    const nextDomains =
      dto.permittedCcDomains !== undefined ? dto.permittedCcDomains : bundle.settings.permittedCcDomains;

    let nextDefaultCc: string[] | undefined;
    if (dto.defaultCcRecipients !== undefined) {
      nextDefaultCc = normalizeAndValidateCcList(
        dto.defaultCcRecipients,
        FIXED_PRIMARY_TO_EMAIL,
        nextDomains,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.companyEmailIntegrationSettings.upsert({
        where: { companyId: user.companyId },
        create: {
          companyId: user.companyId,
          autoSendEnabled: dto.autoSendEnabled ?? true,
          sendRequestApprovalEmails: dto.sendRequestApprovalEmails ?? true,
          employeeCanEditCc: dto.employeeCanEditCc ?? true,
          requireConnectedMailbox: dto.requireConnectedMailbox ?? false,
          requireOtpVerification: dto.requireOtpVerification ?? false,
          gmailEnabled: dto.gmailEnabled ?? true,
          microsoftEnabled: dto.microsoftEnabled ?? true,
          permittedCcDomains: dto.permittedCcDomains?.trim() || null,
          reportTemplateHeader: dto.reportTemplateHeader?.trim() || null,
          reportTemplateFooter: dto.reportTemplateFooter?.trim() || null,
          testMode: dto.testMode ?? false,
          testRecipientOverride: dto.testRecipientOverride?.trim() || null,
        },
        update: {
          ...(dto.autoSendEnabled !== undefined ? { autoSendEnabled: dto.autoSendEnabled } : {}),
          ...(dto.sendRequestApprovalEmails !== undefined
            ? { sendRequestApprovalEmails: dto.sendRequestApprovalEmails }
            : {}),
          ...(dto.employeeCanEditCc !== undefined ? { employeeCanEditCc: dto.employeeCanEditCc } : {}),
          ...(dto.requireConnectedMailbox !== undefined
            ? { requireConnectedMailbox: dto.requireConnectedMailbox }
            : {}),
          ...(dto.requireOtpVerification !== undefined
            ? { requireOtpVerification: dto.requireOtpVerification }
            : {}),
          ...(dto.gmailEnabled !== undefined ? { gmailEnabled: dto.gmailEnabled } : {}),
          ...(dto.microsoftEnabled !== undefined ? { microsoftEnabled: dto.microsoftEnabled } : {}),
          ...(dto.permittedCcDomains !== undefined
            ? { permittedCcDomains: dto.permittedCcDomains.trim() || null }
            : {}),
          ...(dto.reportTemplateHeader !== undefined
            ? { reportTemplateHeader: dto.reportTemplateHeader.trim() || null }
            : {}),
          ...(dto.reportTemplateFooter !== undefined
            ? { reportTemplateFooter: dto.reportTemplateFooter.trim() || null }
            : {}),
          ...(dto.testMode !== undefined ? { testMode: dto.testMode } : {}),
          ...(dto.testRecipientOverride !== undefined
            ? { testRecipientOverride: dto.testRecipientOverride.trim() || null }
            : {}),
        },
      });

      if (nextDefaultCc !== undefined) {
        await tx.reportCcRecipient.deleteMany({
          where: { companyId: user.companyId, scope: 'COMPANY_DEFAULT' },
        });
        for (const email of nextDefaultCc) {
          await tx.reportCcRecipient.create({
            data: {
              scope: 'COMPANY_DEFAULT',
              companyId: user.companyId,
              employeeId: null,
              email,
              createdBy: user.userId,
            },
          });
        }
      }

      await tx.emailAuditLog.create({
        data: {
          actorId: user.userId,
          companyId: user.companyId,
          action: 'ADMIN_EMAIL_SETTINGS_UPDATED',
          metadata: {
            autoSendEnabled: dto.autoSendEnabled,
            employeeCanEditCc: dto.employeeCanEditCc,
            defaultCcRecipients: nextDefaultCc,
          },
        },
      });
    });

    return this.getSettings(user);
  }

  @Get('connections')
  @Permissions({ module: 'settings', action: 'view' })
  listConnections(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.queue.listConnectionsForAdmin(user.companyId, user.userId, {
      status,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 25,
    });
  }

  @Post('connections/:employeeId/disconnect')
  @Permissions({ module: 'settings', action: 'edit' })
  disconnectEmployee(
    @CurrentUser() user: AuthUser,
    @Param('employeeId') employeeId: string,
    @Body() dto: AdminDisconnectDto,
  ) {
    return this.connections.disconnectEmployeeMailbox({
      employeeId,
      companyId: user.companyId,
      actorId: user.userId,
      isAdminAction: true,
      reason: dto.reason || 'Disconnected by administrator',
    });
  }

  @Get('delivery-logs')
  @Permissions({ module: 'settings', action: 'view' })
  listDeliveryLogs(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.queue.listDeliveryLogsForAdmin(user.companyId, user.userId, {
      status,
      employeeId,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 25,
    });
  }

  @Post('delivery-logs/:id/retry')
  @Permissions({ module: 'settings', action: 'edit' })
  retryDeliveryLog(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.queue.retryDeliveryLogForAdmin(user.companyId, user.userId, id);
  }

  @Get('request-dispatches')
  @Permissions({ module: 'settings', action: 'view' })
  listRequestDispatches(
    @CurrentUser() user: AuthUser,
    @Query('requestType') requestType?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.requestApprovals.listDispatchesForCompany(user.companyId, user.userId, {
      requestType,
      status,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 25,
    });
  }

  @Post('request-dispatches/:id/retry')
  @Permissions({ module: 'settings', action: 'edit' })
  retryRequestDispatch(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.requestApprovals.retryDispatch(id, user.companyId, user.userId);
  }

  @Post('test-leave-email')
  @Permissions({ module: 'settings', action: 'edit' })
  sendTestLeaveEmail(
    @CurrentUser() user: AuthUser,
    @Body() body?: AdminTestLeaveEmailDto,
  ) {
    return this.requestApprovals.sendTestLeaveEmail({
      companyId: user.companyId,
      actorUserId: user.userId,
      employeeId: body?.employeeId,
    });
  }

  @Put('management-reply')
  @Permissions({ module: 'settings', action: 'edit' })
  updateManagementReply(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateManagementReplyConfigDto,
  ) {
    return this.managementReply.saveConfig(
      user.companyId,
      user.userId,
      dto,
      Boolean(user.isSuperAdmin),
    );
  }

  @Post('test-reply-email')
  @Permissions({ module: 'settings', action: 'edit' })
  sendTestReplyEmail(
    @CurrentUser() user: AuthUser,
    @Body() body?: TestReplyEmailDto,
  ) {
    return this.requestApprovals.sendTestReplyEmail({
      companyId: user.companyId,
      actorUserId: user.userId,
      employeeId: body?.employeeId,
      toEmail: body?.toEmail,
    });
  }
}

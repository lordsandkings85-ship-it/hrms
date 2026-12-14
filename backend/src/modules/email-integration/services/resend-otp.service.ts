import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { assertValidEmail, MailboxProvider } from '../email-integration.config';
import { TokenCryptoService } from './token-crypto.service';

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_CHALLENGES_PER_EMP_WINDOW = 5;
const MAX_CHALLENGES_PER_EMAIL_WINDOW = 5;
const MAX_CHALLENGES_PER_IP_WINDOW = 15;

@Injectable()
export class ResendOtpService {
  private readonly logger = new Logger(ResendOtpService.name);

  constructor(
    private prisma: PrismaService,
    private cryptoSvc: TokenCryptoService,
  ) {}

  isConfigured(): boolean {
    return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim());
  }

  private async sendOtpEmailViaResend(to: string, otpCode: string, employeeName: string): Promise<void> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const from = process.env.RESEND_FROM_EMAIL?.trim();
    if (!apiKey || !from) {
      throw new BadRequestException(
        'OTP verification email service (RESEND_API_KEY / RESEND_FROM_EMAIL) is not configured on the server.',
      );
    }

    const safeName = employeeName.replace(/[<>&"]/g, '');
    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 520px; margin: 0 auto; color: #0f172a; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #064e3b; color: #ffffff; padding: 18px 24px;">
          <div style="font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.85;">Lords &amp; Kings Group · Workora HRMS</div>
          <h2 style="margin: 6px 0 0 0; font-size: 18px;">Verify Your Personal Mailbox</h2>
        </div>
        <div style="padding: 24px;">
          <p style="margin: 0 0 12px 0; font-size: 14px;">Hi ${safeName || 'Team Member'},</p>
          <p style="margin: 0 0 18px 0; font-size: 13px; color: #475569;">Use this one-time verification code to confirm ownership of <b>${to}</b> before connecting Gmail or Outlook to Workora HRMS.</p>
          <div style="text-align: center; margin: 20px 0; padding: 14px; background: #f1f5f9; border-radius: 10px; font-size: 28px; font-weight: 800; letter-spacing: 0.25em; color: #064e3b; font-family: monospace;">
            ${otpCode}
          </div>
          <p style="margin: 0; font-size: 12px; color: #64748b;">This code expires in <b>5 minutes</b> and can only be used once. Do not share it with anyone.</p>
        </div>
      </div>
    `;

    const res = await fetch(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: 'Workora HRMS — Mailbox Verification Code',
        html,
        text: `Workora HRMS Verification Code: ${otpCode}\n\nThis code expires in 5 minutes and can only be used once.`,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      this.logger.warn(`Resend OTP delivery failed (${res.status}) for ${to}: ${errBody.slice(0, 200)}`);
      throw new BadRequestException('Failed to deliver OTP email via Resend. Check Resend sender verification.');
    }
  }

  async requestOtp(params: {
    employeeId: string;
    companyId: string;
    email: string;
    provider?: MailboxProvider;
    requestIp?: string;
    actorId: string;
  }) {
    const normalizedEmail = assertValidEmail(params.email, 'personal email');
    const provider: MailboxProvider = params.provider === 'MICROSOFT' ? 'MICROSOFT' : 'GMAIL';
    const now = new Date();
    const windowStart = new Date(now.getTime() - RATE_WINDOW_MS);

    const [emp, empCount, emailCount, ipCount, latestActive] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: params.employeeId },
        select: { id: true, firstName: true, lastName: true },
      }),
      this.prisma.employeeEmailOtp.count({
        where: { employeeId: params.employeeId, createdAt: { gte: windowStart } },
      }),
      this.prisma.employeeEmailOtp.count({
        where: { normalizedEmail, createdAt: { gte: windowStart } },
      }),
      params.requestIp
        ? this.prisma.employeeEmailOtp.count({
            where: { requestIp: params.requestIp, createdAt: { gte: windowStart } },
          })
        : Promise.resolve(0),
      this.prisma.employeeEmailOtp.findFirst({
        where: { employeeId: params.employeeId, normalizedEmail, invalidatedAt: null, consumedAt: null },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    if (latestActive && now.getTime() - latestActive.createdAt.getTime() < RESEND_COOLDOWN_MS) {
      const retryAfterSec = Math.ceil(
        (RESEND_COOLDOWN_MS - (now.getTime() - latestActive.createdAt.getTime())) / 1000,
      );
      throw new HttpException(
        `Please wait ${retryAfterSec} seconds before requesting a new verification code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (
      empCount >= MAX_CHALLENGES_PER_EMP_WINDOW ||
      emailCount >= MAX_CHALLENGES_PER_EMAIL_WINDOW ||
      ipCount >= MAX_CHALLENGES_PER_IP_WINDOW
    ) {
      throw new HttpException(
        'Too many OTP verification requests. Please wait a few minutes and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpHash = this.cryptoSvc.hashSecret(otpCode, `otp:${params.employeeId}:${normalizedEmail}`);
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

    // Send OTP before committing new challenge invalidation if provider fails
    const empName = `${emp?.firstName || ''} ${emp?.lastName || ''}`.trim();
    await this.sendOtpEmailViaResend(normalizedEmail, otpCode, empName);

    const existingConn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: params.employeeId },
      select: { id: true, status: true },
    });

    await this.prisma.$transaction([
      this.prisma.employeeEmailOtp.updateMany({
        where: { employeeId: params.employeeId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      }),
      this.prisma.employeeEmailOtp.create({
        data: {
          employeeId: params.employeeId,
          companyId: params.companyId,
          normalizedEmail,
          otpHash,
          purpose: 'MAILBOX_CONNECT',
          requestIp: params.requestIp || null,
          expiresAt,
        },
      }),
      this.prisma.employeeEmailConnection.upsert({
        where: { employeeId: params.employeeId },
        create: {
          employeeId: params.employeeId,
          companyId: params.companyId,
          provider,
          pendingEmail: normalizedEmail,
          pendingOtpVerifiedAt: null,
          status: 'OTP_PENDING',
        },
        update: {
          pendingEmail: normalizedEmail,
          pendingOtpVerifiedAt: null,
          // Keep existing CONNECTED mailbox intact during replacement flow until verified
          ...(existingConn?.status === 'CONNECTED' ? {} : { status: 'OTP_PENDING', provider }),
        },
      }),
      this.prisma.emailAuditLog.create({
        data: {
          actorId: params.actorId,
          companyId: params.companyId,
          employeeId: params.employeeId,
          action: 'OTP_REQUESTED',
          metadata: { email: normalizedEmail, provider },
        },
      }),
    ]);

    return {
      sent: true,
      email: normalizedEmail,
      expiresAt,
      cooldownSeconds: 60,
    };
  }

  async verifyOtp(params: {
    employeeId: string;
    companyId: string;
    email: string;
    otp: string;
    actorId: string;
  }) {
    const normalizedEmail = assertValidEmail(params.email, 'personal email');
    const otp = String(params.otp || '').trim();
    if (!/^\d{6}$/.test(otp)) {
      throw new BadRequestException('Please enter a valid 6-digit verification code');
    }

    const challenge = await this.prisma.employeeEmailOtp.findFirst({
      where: {
        employeeId: params.employeeId,
        normalizedEmail,
        purpose: 'MAILBOX_CONNECT',
        consumedAt: null,
        invalidatedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    const now = new Date();
    if (!challenge) {
      throw new BadRequestException('No active verification code found. Please request a new code.');
    }
    if (challenge.expiresAt.getTime() < now.getTime()) {
      await this.prisma.employeeEmailOtp.update({
        where: { id: challenge.id },
        data: { invalidatedAt: now },
      });
      throw new BadRequestException('Verification code expired. Please request a new code.');
    }
    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      await this.prisma.employeeEmailOtp.update({
        where: { id: challenge.id },
        data: { invalidatedAt: now },
      });
      throw new BadRequestException('Too many failed attempts. Please request a new verification code.');
    }

    const expectedHash = this.cryptoSvc.hashSecret(otp, `otp:${params.employeeId}:${normalizedEmail}`);
    const valid = this.cryptoSvc.constantTimeEqualsHex(challenge.otpHash, expectedHash);
    if (!valid) {
      const nextAttempts = challenge.attempts + 1;
      await this.prisma.employeeEmailOtp.update({
        where: { id: challenge.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= MAX_OTP_ATTEMPTS ? { invalidatedAt: now } : {}),
        },
      });
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
      throw new BadRequestException(
        remaining > 0
          ? `Incorrect verification code (${remaining} attempt(s) remaining).`
          : 'Too many failed attempts. Please request a new verification code.',
      );
    }

    const existingConn = await this.prisma.employeeEmailConnection.findUnique({
      where: { employeeId: params.employeeId },
      select: { status: true },
    });

    await this.prisma.$transaction([
      this.prisma.employeeEmailOtp.update({
        where: { id: challenge.id },
        data: { consumedAt: now },
      }),
      this.prisma.employeeEmailConnection.upsert({
        where: { employeeId: params.employeeId },
        create: {
          employeeId: params.employeeId,
          companyId: params.companyId,
          pendingEmail: normalizedEmail,
          pendingOtpVerifiedAt: now,
          status: 'OTP_VERIFIED',
        },
        update: {
          pendingEmail: normalizedEmail,
          pendingOtpVerifiedAt: now,
          ...(existingConn?.status === 'CONNECTED' ? {} : { status: 'OTP_VERIFIED' }),
        },
      }),
      this.prisma.emailAuditLog.create({
        data: {
          actorId: params.actorId,
          companyId: params.companyId,
          employeeId: params.employeeId,
          action: 'OTP_VERIFIED',
          metadata: { email: normalizedEmail },
        },
      }),
    ]);

    return {
      verified: true,
      email: normalizedEmail,
      verifiedAt: now,
    };
  }
}

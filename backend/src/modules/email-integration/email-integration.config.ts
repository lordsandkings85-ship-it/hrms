import { BadRequestException } from '@nestjs/common';

export const FIXED_PRIMARY_TO_EMAIL =
  (process.env.DAILY_REPORT_TO_EMAIL || 'hello@lordsandkingsagro.com').trim().toLowerCase();

export const DEFAULT_CC_RECIPIENTS = (
  process.env.DAILY_REPORT_DEFAULT_CC || 'chidambaram.ms@gmail.com,mickyrocky@gmail.com'
)
  .split(/[,;\s]+/)
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

export const EMAIL_ADDRESS_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MAILBOX_CONNECTION_STATES = [
  'NOT_CONNECTED',
  'OTP_PENDING',
  'OTP_VERIFIED',
  'OAUTH_PENDING',
  'CONNECTED',
  'TOKEN_EXPIRED',
  'REAUTH_REQUIRED',
  'DISCONNECTED',
  'ERROR',
] as const;

export type MailboxConnectionStatus = (typeof MAILBOX_CONNECTION_STATES)[number];
export type MailboxProvider = 'GMAIL' | 'MICROSOFT';

export type DeliveryStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'ACCEPTED_BY_PROVIDER'
  | 'SENT'
  | 'DELIVERY_CONFIRMED'
  | 'RETRYING'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED';

export function normalizeEmail(raw?: string | null): string {
  return (raw || '').trim().toLowerCase();
}

export function assertValidEmail(raw?: string | null, label = 'email address'): string {
  const normalized = normalizeEmail(raw);
  if (!normalized || normalized.length > 254 || !EMAIL_ADDRESS_REGEX.test(normalized)) {
    throw new BadRequestException(`Invalid ${label}: ${raw || '(empty)'}`);
  }
  return normalized;
}

export function normalizeAndValidateCcList(
  inputs: string[],
  fixedTo = FIXED_PRIMARY_TO_EMAIL,
  permittedDomains?: string | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const allowedDomains = (permittedDomains || '')
    .split(/[,;\s]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);

  for (const item of inputs) {
    const email = assertValidEmail(item, 'CC email address');
    if (email === fixedTo.toLowerCase()) {
      throw new BadRequestException(
        `Primary recipient ${fixedTo} cannot be duplicated as a CC recipient`,
      );
    }
    if (allowedDomains.length > 0) {
      const domain = email.split('@')[1]?.toLowerCase() || '';
      if (!allowedDomains.includes(domain)) {
        throw new BadRequestException(
          `Domain @${domain} is not permitted by company CC policy (allowed: ${allowedDomains.join(', ')})`,
        );
      }
    }
    if (!seen.has(email)) {
      seen.add(email);
      out.push(email);
    }
  }
  return out;
}

const DEFAULT_FRONTEND_ORIGINS = [
  'https://hrms.lordsandkings.co',
  'https://lordsandkings.co',
  'https://workora-hrms.vercel.app',
  'https://workora-neon.vercel.app',
  'https://workora-mu.vercel.app',
];

export interface GmailOAuthCredentials {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface MicrosoftOAuthCredentials {
  clientId: string;
  clientSecret: string;
  tenantId?: string;
  redirectUri: string;
}

export function isAllowedFrontendOrigin(origin?: string | null): boolean {
  const clean = (origin || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(clean)) return false;
  if (
    /^http:\/\/localhost(:\d+)?$/i.test(clean) ||
    /^http:\/\/127\.0\.0\.1(:\d+)?$/i.test(clean)
  ) {
    return true;
  }
  const envOrigins = [
    process.env.FRONTEND_URL?.trim(),
    ...(process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()),
    ...DEFAULT_FRONTEND_ORIGINS,
  ]
    .filter((o): o is string => Boolean(o && /^https?:\/\//i.test(o)))
    .map((o) => o.replace(/\/+$/, ''));
  return envOrigins.includes(clean);
}

export function getFrontendRedirectBase(requestOrigin?: string | null): string {
  const cleanReqOrigin = (requestOrigin || '').trim().replace(/\/+$/, '');
  if (isAllowedFrontendOrigin(cleanReqOrigin)) return cleanReqOrigin;

  const fromEnv = process.env.FRONTEND_URL?.trim();
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) return fromEnv.replace(/\/+$/, '');
  const firstCors = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .find((o) => /^https?:\/\//i.test(o));
  if (firstCors) return firstCors.replace(/\/+$/, '');

  return process.env.NODE_ENV === 'production'
    ? 'https://hrms.lordsandkings.co'
    : 'http://localhost:5173';
}

export function deriveBackendCallbackUri(
  provider: MailboxProvider,
  requestProto?: string | null,
  requestHost?: string | null,
): string {
  const path =
    provider === 'MICROSOFT'
      ? '/api/v1/email-integration/outlook/callback'
      : '/api/v1/email-integration/gmail/callback';
  const pub = process.env.BACKEND_PUBLIC_URL?.trim();
  if (pub && /^https?:\/\//i.test(pub)) {
    return `${pub.replace(/\/+$/, '')}${path}`;
  }
  const host = (requestHost || '').trim();
  if (host && /^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
    const proto = requestProto && /^https?$/i.test(requestProto.trim())
      ? requestProto.trim().toLowerCase()
      : isLocal
        ? 'http'
        : 'https';
    return `${proto}://${host}${path}`;
  }
  return process.env.NODE_ENV === 'production'
    ? `https://hrms-backend-rl2c.onrender.com${path}`
    : `http://localhost:5000${path}`;
}

export function inspectEmailIntegrationEnv() {
  const missing: string[] = [];
  if (!process.env.RESEND_API_KEY?.trim()) missing.push('RESEND_API_KEY');
  if (!process.env.RESEND_FROM_EMAIL?.trim()) missing.push('RESEND_FROM_EMAIL');
  if (!process.env.GOOGLE_CLIENT_ID?.trim()) missing.push('GOOGLE_CLIENT_ID');
  if (!process.env.GOOGLE_CLIENT_SECRET?.trim()) missing.push('GOOGLE_CLIENT_SECRET');
  if (!process.env.GOOGLE_REDIRECT_URI?.trim()) missing.push('GOOGLE_REDIRECT_URI');
  if (!process.env.MICROSOFT_CLIENT_ID?.trim()) missing.push('MICROSOFT_CLIENT_ID');
  if (!process.env.MICROSOFT_CLIENT_SECRET?.trim()) missing.push('MICROSOFT_CLIENT_SECRET');
  if (!process.env.MICROSOFT_REDIRECT_URI?.trim()) missing.push('MICROSOFT_REDIRECT_URI');

  return {
    resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim()),
    gmailConfigured: Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() &&
        process.env.GOOGLE_CLIENT_SECRET?.trim() &&
        process.env.GOOGLE_REDIRECT_URI?.trim(),
    ),
    microsoftConfigured: Boolean(
      process.env.MICROSOFT_CLIENT_ID?.trim() &&
        process.env.MICROSOFT_CLIENT_SECRET?.trim() &&
        process.env.MICROSOFT_REDIRECT_URI?.trim(),
    ),
    missing,
  };
}

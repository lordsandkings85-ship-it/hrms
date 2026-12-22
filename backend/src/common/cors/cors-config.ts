import type { CorsOptionsDelegate } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';

const DEFAULT_PRODUCTION_ORIGINS = [
  'https://hrms.lordsandkings.co',
  'https://workora-hrms.vercel.app',
  'https://workora-neon.vercel.app',
  'https://workora-mu.vercel.app',
  'file://',
];

const CORS_BASE_OPTIONS = {
  credentials: true,
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Accept',
    'Origin',
    'X-Requested-With',
    'X-Company-Id',
    'X-Device-Id',
    'X-Device-Context',
    'X-Client-Type',
    'X-Client-Platform',
    'X-Client-Arch',
    'X-OS-Version',
  ],
};

function parseConfiguredPublicOrigin(): string | null {
  const pub = process.env.BACKEND_PUBLIC_URL?.trim();
  if (!pub) return null;
  try {
    return new URL(pub).origin;
  } catch {
    return null;
  }
}

export function isSameServerOrigin(req: Request, requestOrigin: string): boolean {
  const host = (req.get?.('host') || (req.headers?.host as string | undefined) || '').trim();
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return false;

  const xfProto = req.headers?.['x-forwarded-proto'];
  const firstXf =
    typeof xfProto === 'string' && xfProto.trim()
      ? xfProto.split(',')[0].trim().toLowerCase()
      : '';
  const proto = firstXf === 'https' || firstXf === 'http' ? firstXf : req.protocol || 'http';

  const normalizedOrigin = requestOrigin.trim().replace(/\/+$/, '');
  if (normalizedOrigin === `${proto}://${host}`) return true;
  // Also allow https://<host> when upstream TLS proxy omits x-forwarded-proto
  if (normalizedOrigin === `https://${host}` || normalizedOrigin === `http://${host}`) {
    return true;
  }
  return false;
}

export function buildCorsOptionsDelegate(): CorsOptionsDelegate<Request> {
  const corsOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === 'production' && corsOrigins.length === 0) {
    console.warn(
      `[CORS] CORS_ORIGINS is unset in production; using explicit defaults: ${DEFAULT_PRODUCTION_ORIGINS.join(', ')}`,
    );
  }

  const allowedOrigins: (string | RegExp)[] =
    corsOrigins.length > 0
      ? [...corsOrigins]
      : process.env.NODE_ENV === 'production'
        ? [...DEFAULT_PRODUCTION_ORIGINS]
        : [/^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];

  const publicOrigin = parseConfiguredPublicOrigin();
  if (publicOrigin && !allowedOrigins.includes(publicOrigin)) {
    allowedOrigins.push(publicOrigin);
  }

  return (req, callback) => {
    const originHeader = req.headers?.origin;
    const requestOrigin = typeof originHeader === 'string' ? originHeader.trim() : '';

    if (!requestOrigin) {
      return callback(null, { ...CORS_BASE_OPTIONS, origin: true });
    }

    if (isSameServerOrigin(req, requestOrigin)) {
      return callback(null, { ...CORS_BASE_OPTIONS, origin: true });
    }

    const ok = allowedOrigins.some((a) =>
      typeof a === 'string' ? a === requestOrigin : a.test(requestOrigin),
    );
    if (ok) {
      return callback(null, { ...CORS_BASE_OPTIONS, origin: true });
    }

    // Return origin: false instead of an Error so browsers block cross-origin
    // reads without turning form-POST submissions (e.g. Origin: null in webviews)
    // into unhandled HTTP 500 JSON responses.
    return callback(null, {
      ...CORS_BASE_OPTIONS,
      origin: false,
    });
  };
}

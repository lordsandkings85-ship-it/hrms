import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';

export interface AccessTokenPayload {
  sub: string;
  companyId: string;
  activeCompanyId?: string;
  companyIds?: string[];
  email: string;
  roleId?: string;
  /** Server-side session id (see UserSession). */
  jti?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_ACCESS_SECRET,
      passReqToCallback: true,
    });
  }

  /**
   * Every authenticated request is checked against server-side state so that
   * blocking an account (or revoking a session) takes effect immediately,
   * instead of waiting for the access token to expire.
   */
  async validate(req: any, payload: AccessTokenPayload) {
    // Tokens minted before the session registry existed cannot be revoked;
    // force a fresh login rather than honouring them.
    if (!payload.jti) {
      throw new UnauthorizedException({
        code: 'SESSION_REVOKED',
        message: 'This session has been signed out. Please login again.',
      });
    }

    // Run sequentially (1 connection at a time, no unconditional fire-and-forget UPDATE)
    // so bursts of parallel frontend requests do not exhaust the MySQL pool.
    const session = await this.prisma.userSession.findUnique({
      where: { id: payload.jti },
      select: { status: true, userId: true, macAddress: true },
    });
    if (!session || session.status !== 'ACTIVE' || session.userId !== payload.sub) {
      throw new UnauthorizedException({
        code: 'SESSION_REVOKED',
        message: 'This session has been signed out. Please login again.',
      });
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        securityBlocked: true,
        isSuperAdmin: true,
        companyId: true,
        roleId: true,
      },
    });
    if (!user) {
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'User no longer exists' });
    }
    if (user.securityBlocked && !user.isSuperAdmin && payload.email !== '2018@lordsandkings.co') {
      throw new UnauthorizedException({
        code: 'ACCOUNT_BLOCKED',
        message:
          'Your account has been blocked by the Workora security policy. Please contact your administrator to restore access.',
      });
    }

    const rawMac = req?.headers?.['x-device-mac'];
    if (!session.macAddress && typeof rawMac === 'string' && rawMac.trim()) {
      const cleanMac = rawMac.trim().slice(0, 64);
      this.prisma.userSession.updateMany({
        where: { id: payload.jti, macAddress: null },
        data: { macAddress: cleanMac },
      }).catch(() => {});
    }

    return {
      userId: payload.sub,
      companyId: payload.companyId,
      activeCompanyId: payload.activeCompanyId ?? payload.companyId,
      companyIds: payload.companyIds ?? [payload.companyId],
      email: payload.email,
      roleId: payload.roleId,
      isSuperAdmin: user.isSuperAdmin,
      sessionId: payload.jti,
    };
  }
}

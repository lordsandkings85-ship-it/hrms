import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class IntegrationsService {
  constructor(private prisma: PrismaService) {}
  list(companyId: string) {
    return this.prisma.integration.findMany({ where: { companyId } });
  }
  connect(companyId: string, provider: string, config?: any) {
    return this.prisma.integration.create({ data: { companyId, provider, status: 'connected', config } });
  }
  async disconnect(id: string, companyId: string) {
    const integration = await this.prisma.integration.findFirst({ where: { id, companyId } });
    if (!integration) throw new NotFoundException('Integration not found');
    return this.prisma.integration.update({ where: { id }, data: { status: 'disconnected' } });
  }

  async getGoogleConfig(companyId: string) {
    const row = await this.prisma.integration.findUnique({
      where: { companyId_provider: { companyId, provider: 'google' } },
    });
    return row?.config ?? null;
  }

  async updateGoogleConfig(companyId: string, config: any) {
    return this.prisma.integration.upsert({
      where: { companyId_provider: { companyId, provider: 'google' } },
      update: { status: 'connected', config },
      create: { companyId, provider: 'google', status: 'connected', config },
    });
  }

  async getConfig(companyId: string, provider: string) {
    const row = await this.prisma.integration.findUnique({
      where: { companyId_provider: { companyId, provider } },
    });
    const cfg = (row?.config ?? null) as Record<string, any> | null;
    if (provider === 'smtp') {
      const safe = cfg ? { ...cfg } : {};
      const hasFallbackPass = Boolean(safe.pass || safe.fallbackPass);
      if ('pass' in safe) delete safe.pass;
      if ('fallbackPass' in safe) delete safe.fallbackPass;
      return {
        dailyReportTo: safe.dailyReportTo || 'hello@lordsandkingsagro.com',
        dailyReportCc:
          safe.dailyReportCc !== undefined && safe.dailyReportCc !== null
            ? safe.dailyReportCc
            : 'chidambaram.ms@gmail.com, mickyrocky@gmail.com',
        dailyReportAutoSend: safe.dailyReportAutoSend !== false,
        ...safe,
        hasFallbackPass,
      };
    }
    return cfg;
  }

  async updateConfig(companyId: string, provider: string, config: any) {
    let nextConfig = config || {};
    if (provider === 'smtp') {
      const existing = await this.prisma.integration.findUnique({
        where: { companyId_provider: { companyId, provider: 'smtp' } },
      });
      const prev = (existing?.config ?? {}) as Record<string, any>;
      nextConfig = {
        ...prev,
        ...nextConfig,
        dailyReportTo:
          typeof nextConfig.dailyReportTo === 'string' && nextConfig.dailyReportTo.trim()
            ? nextConfig.dailyReportTo.trim()
            : prev.dailyReportTo || 'hello@lordsandkingsagro.com',
        dailyReportCc:
          typeof nextConfig.dailyReportCc === 'string'
            ? nextConfig.dailyReportCc.trim()
            : Array.isArray(nextConfig.dailyReportCc)
              ? nextConfig.dailyReportCc
              : prev.dailyReportCc !== undefined
                ? prev.dailyReportCc
                : 'chidambaram.ms@gmail.com, mickyrocky@gmail.com',
      };
      delete nextConfig.hasFallbackPass;
    }
    return this.prisma.integration.upsert({
      where: { companyId_provider: { companyId, provider } },
      update: { status: 'connected', config: nextConfig },
      create: { companyId, provider, status: 'connected', config: nextConfig },
    });
  }
}

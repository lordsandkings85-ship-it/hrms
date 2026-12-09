import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

function buildDatabaseUrl(raw?: string): string | undefined {
  if (!raw) return raw;
  const params: string[] = [];
  if (!/[?&]pool_timeout=/.test(raw)) params.push('pool_timeout=30');
  if (!/[?&]connect_timeout=/.test(raw)) params.push('connect_timeout=15');
  if (params.length === 0) return raw;
  return `${raw}${raw.includes('?') ? '&' : '?'}${params.join('&')}`;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      datasources: {
        db: {
          url: buildDatabaseUrl(process.env.DATABASE_URL),
        },
      },
      log: ['error'],
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

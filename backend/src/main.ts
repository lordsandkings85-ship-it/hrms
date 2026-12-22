import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { DecimalToNumberInterceptor } from './common/interceptors/decimal-to-number.interceptor';
import { buildCorsOptionsDelegate } from './common/cors/cors-config';

function assertRequiredEnv(envs: string[]): void {
  const missing = envs.filter((e) => !process.env[e] || process.env[e]!.trim() === '');
  if (missing.length > 0) {
    // Fail fast at boot rather than silently running with weak/empty secrets.
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}`,
    );
  }
}

async function bootstrap() {
  assertRequiredEnv(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'ENCRYPTION_KEY']);

  const app = await NestFactory.create(AppModule, { bodyParser: false });

  // Let Nest run OnModuleDestroy (PrismaService.$disconnect) when the platform
  // sends SIGTERM/SIGINT during a deploy, instead of dropping in-flight work.
  app.enableShutdownHooks();

  // Increase payload size limit to support image/logo uploads
  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));

  // Trust the first hop so client IPs (used by the throttler) are correct behind
  // reverse proxies (Render/Railway/Nginx). Keep at 1 proxy hop.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // Security headers: X-Content-Type-Options, X-Frame-Options, HSTS, etc.
  app.use(helmet());

  // CORS allow-list + same-origin browser form-POST support (e.g. email approval confirm page)
  app.enableCors(buildCorsOptionsDelegate());

  app.setGlobalPrefix('api/v1');
  app.useGlobalInterceptors(new DecimalToNumberInterceptor());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  const port = process.env.PORT || 3000;
  await app.listen(port);
  console.log(`HRMS backend running on http://localhost:${port}/api/v1`);
  // console.log(`HRMS backend running on https://hrms-backend-rl2c.onrender.com/api/v1`);

}
bootstrap();

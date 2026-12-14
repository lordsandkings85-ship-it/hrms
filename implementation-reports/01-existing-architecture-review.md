# 01 — Existing Architecture Review

## Verified Stack & Entry Points
- **Backend**: NestJS 10.4 + Prisma 5.19/5.22 (MySQL) + Passport JWT (`JwtStrategy` checks `UserSession.status === 'ACTIVE'`).
- **Permissions**: `PermissionsGuard` (`backend/src/common/guards/permissions.guard.ts`) supports role grants and employee self-service rules while blocking self-bypass on `SENSITIVE_MUTATION_PREFIXES` (extended with `/admin/email-integration`).
- **Attendance & Reports**: `AttendanceService` (`checkIn`, `checkOut`, `checkOutNoWork`) persists punches and optional `DailyWorkReport` rows inside `this.prisma.$transaction(...)`.
- **Queue / Scheduling**: Although `bull` is present in `backend/package.json`, `AppModule` does not configure Redis/Bull. `ScheduleModule.forRoot()` (`@nestjs/schedule`) is already active and was reused alongside MySQL-backed outbox state (`EmailDeliveryLog`) so production deployment does not fail without Redis.
- **Frontend**: React 18, Vite, TypeScript, HashRouter (`frontend/src/App.tsx`), Zustand (`useAuthStore`), TanStack Query (`queryClient.ts`), Tailwind CSS, Lucide icons.
- **Desktop**: Electron (`desktop/electron/main.ts`, `security.ts`, `ipc.ts`) delegates external `https://` links to `shell.openExternal()`, which opens OAuth consent in the user's system browser while `EmailIntegrationPage` polls `/email-integration/status`.

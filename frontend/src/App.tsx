import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Suspense, useEffect } from 'react';
import { lazyWithRetry } from './utils/lazyWithRetry';
import Layout from './app/layouts/Layout';
import { useAuthStore } from './store/useAuthStore';
import { authApi } from './api/client';
import { FullPageSpinner } from './components/ui/Spinner';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { TapIndicatorEffect } from './components/ui/MotionPrimitives';
import { isAdminRole, isSuperAdminRole } from './navigation/permissions';

// ── Lazy route imports (code splitting per page) ─────────────────
const LoginPage           = lazyWithRetry(() => import('./pages/auth/LoginPage'));
const UnsupportedDevicePage = lazyWithRetry(() => import('./pages/security/UnsupportedDevicePage'));
const DashboardPage       = lazyWithRetry(() => import('./pages/employee/DashboardPage'));
const MyProfilePage       = lazyWithRetry(() => import('./pages/employee/profile/MyProfilePage'));

const DocumentsPage       = lazyWithRetry(() => import('./pages/employee/documents/MyDocumentsPage'));
const TimesheetsPage      = lazyWithRetry(() => import('./pages/employee/attendance/TimesheetsPage'));
const AnnouncementsPage   = lazyWithRetry(() => import('./pages/common/AnnouncementsPage'));
const TrainingPage        = lazyWithRetry(() => import('./pages/employee/performance/TrainingPage'));

const NotificationsPage   = lazyWithRetry(() => import('./pages/employee/notifications/NotificationsPage'));

// ── Tax Pages ─────────────────────────────────────────────────────
const TaxMasterPage          = lazyWithRetry(() => import('./pages/hr/tax/TaxMasterPage'));
const TaxDeclarationsPage    = lazyWithRetry(() => import('./pages/hr/tax/TaxDeclarationsPage'));
const TaxDeclarationsApprovalPage = lazyWithRetry(() => import('./pages/hr/tax/TaxDeclarationsApprovalPage'));
const TaxCalculatorPage      = lazyWithRetry(() => import('./pages/hr/tax/TaxCalculatorPage'));

// ── Attendance Pages ──────────────────────────────────────────────
const DailyAttendancePage    = lazyWithRetry(() => import('./pages/employee/attendance/DailyAttendancePage'));
const ManualPunchPage        = lazyWithRetry(() => import('./pages/employee/attendance/ManualPunchPage'));
const CustomAttendancePage   = lazyWithRetry(() => import('./pages/employee/attendance/CustomAttendancePage'));
const OvertimePage           = lazyWithRetry(() => import('./pages/employee/attendance/OvertimePage'));
const GeofencePage           = lazyWithRetry(() => import('./pages/employee/attendance/GeofencePage'));
const DailyReportPage        = lazyWithRetry(() => import('./pages/employee/attendance/DailyReportPage'));
const DailyWorkReportsPage   = lazyWithRetry(() => import('./pages/employee/attendance/DailyWorkReportsPage'));
const SummaryPage            = lazyWithRetry(() => import('./pages/employee/attendance/SummaryPage'));
const EmployeeCorrectionPage = lazyWithRetry(() => import('./pages/employee/attendance/EmployeeCorrectionPage'));
const MyAttendancePage       = lazyWithRetry(() => import('./pages/employee/attendance/MyAttendancePage'));
const PermissionRequestPage  = lazyWithRetry(() => import('./pages/employee/attendance/PermissionRequestPage'));
const MyViewAttendancePage   = lazyWithRetry(() => import('./pages/employee/attendance/MyViewAttendancePage'));

// ── Employee Lifecycle Pages ──────────────────────────────────────
const EmployeePromotionPage  = lazyWithRetry(() => import('./pages/hr/employees/EmployeePromotionPage'));
const EmployeeResignationPage= lazyWithRetry(() => import('./pages/hr/employees/EmployeeResignationPage'));
const EmployeeOffboardingPage= lazyWithRetry(() => import('./pages/hr/employees/EmployeeOffboardingPage'));

// ── Admin Pages ───────────────────────────────────────────────────
const EmployeesPage       = lazyWithRetry(() => import('./pages/admin/employees/EmployeesPage'));
const EmployeeDetailPage  = lazyWithRetry(() => import('./pages/admin/employees/EmployeeDetailPage'));
const EmployeeAssetsPage    = lazyWithRetry(() => import('./pages/admin/employees/EmployeeAssetsPage'));
const EmployeeLoansPage     = lazyWithRetry(() => import('./pages/admin/employees/EmployeeLoansPage'));
const EmployeePayslipPage   = lazyWithRetry(() => import('./pages/admin/employees/EmployeePayslipPage'));
const EmployeeSalaryPage    = lazyWithRetry(() => import('./pages/admin/employees/EmployeeSalaryPage'));
const EmployeeSalaryStructurePage = lazyWithRetry(() => import('./pages/admin/employees/EmployeeSalaryStructurePage'));
const EmployeeTransferPage  = lazyWithRetry(() => import('./pages/admin/employees/EmployeeTransferPage'));
const FinalSettlementPage   = lazyWithRetry(() => import('./pages/admin/employees/FinalSettlementPage'));
const BulkCompliancePage    = lazyWithRetry(() => import('./pages/admin/employees/BulkCompliancePage'));
const ImportManagersPage    = lazyWithRetry(() => import('./pages/admin/employees/ImportManagersPage'));
const ResignationAdminPage  = lazyWithRetry(() => import('./pages/admin/employees/ResignationPage'));
const SendCredentialsPage   = lazyWithRetry(() => import('./pages/admin/employees/SendCredentialsPage'));
const ShiftAssignPage       = lazyWithRetry(() => import('./pages/admin/employees/ShiftAssignPage'));
const OrganizationPage    = lazyWithRetry(() => import('./pages/admin/company/OrganizationPage'));
const ReportsPage         = lazyWithRetry(() => import('./pages/admin/reports/ReportsPage'));
const SettingsPage        = lazyWithRetry(() => import('./pages/admin/settings/SettingsPage'));
const EmailIntegrationPage = lazyWithRetry(() => import('./pages/employee/settings/EmailIntegrationPage'));
const AdminEmailIntegrationPage = lazyWithRetry(() => import('./pages/admin/settings/AdminEmailIntegrationPage'));
const BillingPage         = lazyWithRetry(() => import('./pages/admin/billing/BillingPage'));
const IntegrationsPage    = lazyWithRetry(() => import('./pages/admin/integrations/IntegrationsPage'));
const SuperAdminPage      = lazyWithRetry(() => import('./pages/admin/settings/SuperAdminPage'));
const SecurityManagementPage = lazyWithRetry(() => import('./pages/admin/security/SecurityManagementPage'));

// ── Employee Salary / Leave / Claims ─────────────────────────────
const FnfPage                    = lazyWithRetry(() => import('./pages/employee/salary/FnfPage'));
const Form16Page                 = lazyWithRetry(() => import('./pages/employee/salary/Form16Page'));
const InvestmentDeclarationPage  = lazyWithRetry(() => import('./pages/employee/salary/InvestmentDeclarationPage'));
const ITStatementPage            = lazyWithRetry(() => import('./pages/employee/salary/ITStatementPage'));

// ── Claims / Assets ───────────────────────────────────────────────
const LoansAdvancesPage          = lazyWithRetry(() => import('./pages/employee/claims/LoansAdvancesPage'));

// ── Employee Self-Service ──────────────────────────────────────────
const MySeparationPage           = lazyWithRetry(() => import('./pages/employee/profile/MySeparationPage'));
const MyHelpdeskPage             = lazyWithRetry(() => import('./pages/employee/helpdesk/MyHelpdeskPage'));
const FeedbackPage               = lazyWithRetry(() => import('./pages/employee/helpdesk/FeedbackPage'));
const ProjectsPage               = lazyWithRetry(() => import('./pages/employee/performance/ProjectsPage'));
const EmployeeDirectoryPage      = lazyWithRetry(() => import('./pages/employee/profile/EmployeeDirectoryPage'));
const MyAnnouncementsPage        = lazyWithRetry(() => import('./pages/employee/announcements/MyAnnouncementsPage'));
const MyDocumentsPage            = lazyWithRetry(() => import('./pages/employee/documents/MyDocumentsPage'));

// ── HR ────────────────────────────────────────────────────────────
const CompliancePage             = lazyWithRetry(() => import('./pages/hr/compliance/CompliancePage'));
const HrProjectsPage             = lazyWithRetry(() => import('./pages/hr/tasks/ProjectsPage'));

// ── HR Approval Pages ─────────────────────────────────────────────
const LeaveApprovalPage           = lazyWithRetry(() => import('./pages/hr/approvals/LeaveApprovalPage'));
const CancelLeaveApprovalPage     = lazyWithRetry(() => import('./pages/hr/approvals/CancelLeaveApprovalPage'));
const ColCoffApprovalPage         = lazyWithRetry(() => import('./pages/hr/approvals/ColCoffApprovalPage'));
const TravelClaimApprovalPage     = lazyWithRetry(() => import('./pages/hr/approvals/TravelClaimApprovalPage'));
const AdvanceClaimApprovalPage    = lazyWithRetry(() => import('./pages/hr/approvals/AdvanceClaimApprovalPage'));
const LoanAdvanceApprovalPage     = lazyWithRetry(() => import('./pages/hr/approvals/LoanAdvanceApprovalPage'));
const ShiftChangeApprovalPage     = lazyWithRetry(() => import('./pages/hr/approvals/ShiftChangeApprovalPage'));
const OptionalHolidayApprovalPage = lazyWithRetry(() => import('./pages/hr/approvals/OptionalHolidayApprovalPage'));
const OvertimeApprovalPage        = lazyWithRetry(() => import('./pages/hr/approvals/OvertimeApprovalPage'));

// ── HR Attendance Pages ───────────────────────────────────────────
const CorrectionRequestApprovalPage = lazyWithRetry(() => import('./pages/hr/attendance/CorrectionRequestApprovalPage'));
const MarkAttendanceApprovalPage    = lazyWithRetry(() => import('./pages/hr/attendance/MarkAttendanceApprovalPage'));
const RegularizationApprovalPage    = lazyWithRetry(() => import('./pages/hr/attendance/RegularizationApprovalPage'));
const PermissionApprovalPage        = lazyWithRetry(() => import('./pages/hr/attendance/PermissionApprovalPage'));
const GeoAttendanceApprovalPage     = lazyWithRetry(() => import('./pages/hr/attendance/GeoAttendanceApprovalPage'));
const TeamDailyAttendanceReportPage = lazyWithRetry(() => import('./pages/hr/attendance/TeamDailyAttendanceReportPage'));

// ── HR Performance Pages ──────────────────────────────────────────

// ── HR Recruitment Pages ──────────────────────────────────────────

// ── Helpdesk ──────────────────────────────────────────────────────
const HelpdeskPage = lazyWithRetry(() => import('./pages/common/HelpdeskPage'));

// ── Role Routers ───────────────────────────────────────────────────
const PayrollRouter = lazyWithRetry(() => import('./routes/PayrollRouter'));
const LeaveRouter = lazyWithRetry(() => import('./routes/LeaveRouter'));
const RecruitmentRouter = lazyWithRetry(() => import('./routes/RecruitmentRouter'));
const PerformanceRouter = lazyWithRetry(() => import('./routes/PerformanceRouter'));
const SharedRouter = lazyWithRetry(() => import('./routes/SharedRouter'));
const TaxSetupPage = lazyWithRetry(() => import('./pages/admin/tax/TaxSetupPage'));
const AttendancePolicyPage = lazyWithRetry(() => import('./pages/admin/settings/AttendancePolicyPage'));
const SettingsSetupPage = lazyWithRetry(() => import('./pages/admin/settings/SettingsSetupPage'));
const OrgMastersPage = lazyWithRetry(() => import('./pages/admin/company/OrgMastersPage'));
const ComplianceSetupPage = lazyWithRetry(() => import('./pages/admin/compliance/ComplianceSetupPage'));
const MorePage              = lazyWithRetry(() => import('./pages/common/MorePage'));
const AboutUpdatesPage      = lazyWithRetry(() => import('./pages/common/AboutUpdatesPage'));
const NotFoundPage = lazyWithRetry(() => import('./pages/common/NotFoundPage'));

function isAuthed() {
  return !!localStorage.getItem('accessToken');
}

/** True when the path resolves to an Admin/HR-only page (blocked for employee role) */
function isAdminOnlyPath(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '') || '/';
  const starts = (prefix: string) => p === prefix || p.startsWith(prefix + '/');

  // Employee self-service overrides
  if (starts('/employees/me') || starts('/employees/directory') || starts('/settings/email-integration')) return false;

  // Any other /employees route is Admin/HR only
  if (p === '/employees' || starts('/employees/')) return true;

  if (p === '/tax-calculator') return true;

  return [
    '/organization', '/settings', '/billing', '/integrations', '/super-admin', '/security',
    '/admin/email-integration',
    '/compliance', '/reports', '/approvals',
    '/tax-calculator/master', '/tax-calculator/declarations', '/tax-calculator/pending',
    '/tax-calculator/slabs', '/tax-calculator/sec-category', '/tax-calculator/income-slab-cat',
    '/attendance/policy', '/attendance/correction', '/attendance/mark',
    '/attendance/regularization', '/attendance/geo', '/attendance/permission-approval',
  ].some(starts);
}

/** Role-based route access: system/admin full, employee restricted to self-service */
function canAccessPath(user: { isSuperAdmin?: boolean; role?: { name?: string; isSystem?: boolean } } | null, pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (isSuperAdminRole(user?.isSuperAdmin, user?.role?.isSystem)) return true;
  if (isAdminRole(user?.role?.name)) {
    if (p === '/super-admin' || p.startsWith('/super-admin/')) return false;
    return true;
  }
  return !isAdminOnlyPath(p);
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user, setUser, isLoading, setLoading, logout } = useAuthStore();
  const location = useLocation();

  useEffect(() => {
    if (isAuthed() && !user) {
      setLoading(true);
      authApi.me()
        .then(setUser)
        .catch(() => logout())
        .finally(() => setLoading(false));
    } else if (!isAuthed()) {
      setLoading(false);
    }
  }, [user, setUser, setLoading, logout]);

  if (!isAuthed()) return <Navigate to="/login" replace />;
  if (isLoading) return <FullPageSpinner />;

  if (user && !canAccessPath(user, location.pathname)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <>
      <TapIndicatorEffect />
      <Routes>
      <Route path="/login" element={
        <Suspense fallback={<FullPageSpinner />}>
          <LoginPage />
        </Suspense>
      } />
      {/* Reachable without authentication: the backend may reject the device
          or account at any point, and the app must still explain why. */}
      <Route path="/unsupported-device" element={
        <Suspense fallback={<FullPageSpinner />}>
          <UnsupportedDevicePage />
        </Suspense>
      } />
      <Route
        path="/"
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        {[
          // ── Core ──────────────────────────────────────────────────────
          { path: 'dashboard',           El: DashboardPage },
          { path: 'notifications',       El: NotificationsPage },

          // ── Employees (Admin) ─────────────────────────────────────────
          { path: 'employees',                   El: EmployeesPage },
          { path: 'employees/:id',               El: EmployeeDetailPage },
          { path: 'employees/assets',            El: EmployeeAssetsPage },
          { path: 'employees/loans',             El: EmployeeLoansPage },
          { path: 'employees/payslips',          El: EmployeePayslipPage },
          { path: 'employees/salary-structure',  El: EmployeeSalaryPage },
          { path: 'employees/:id/salary-structure',  El: EmployeeSalaryStructurePage },
          { path: 'employees/transfer',          El: EmployeeTransferPage },
          { path: 'employees/final-settlement',  El: FinalSettlementPage },
          { path: 'employees/compliance',        El: BulkCompliancePage },
          { path: 'employees/import-managers',   El: ImportManagersPage },
          { path: 'employees/separation',        El: ResignationAdminPage },
          { path: 'employees/send-credentials',  El: SendCredentialsPage },
          { path: 'employees/shift-assign',      El: ShiftAssignPage },
          { path: 'employees/resignation',       El: EmployeeResignationPage },
          { path: 'employees/offboarding',       El: EmployeeOffboardingPage },
          { path: 'employees/promotion',         El: EmployeePromotionPage },
          { path: 'employees/directory',         El: EmployeeDirectoryPage },
          { path: 'employees/me',                El: MyProfilePage },

          // ── Attendance ────────────────────────────────────────────────
          { path: 'attendance/correction',            El: CorrectionRequestApprovalPage },
          { path: 'attendance/mark',                  El: MarkAttendanceApprovalPage },
          { path: 'attendance/regularization',        El: RegularizationApprovalPage },
          { path: 'attendance/permission-approval',   El: PermissionApprovalPage },
          { path: 'attendance/geo',                   El: GeoAttendanceApprovalPage },
          { path: 'attendance/correction-request',    El: EmployeeCorrectionPage },
          { path: 'attendance/daily',                 El: DailyAttendancePage },
          { path: 'attendance/manual',                El: ManualPunchPage },
          { path: 'attendance/custom',                El: CustomAttendancePage },
          { path: 'attendance/custom-view',           El: MyViewAttendancePage },
          { path: 'attendance/policy',                El: AttendancePolicyPage },
          { path: 'attendance/overtime',              El: OvertimePage },
          { path: 'attendance/geofence',              El: GeofencePage },
          { path: 'attendance/daily-report',          El: DailyReportPage },                                
          { path: 'attendance/work-reports',          El: DailyWorkReportsPage },                           
          { path: 'attendance/summary',               El: SummaryPage },
          { path: 'attendance/view',                  El: MyViewAttendancePage },
          { path: 'attendance/my',                    El: MyAttendancePage },
          { path: 'attendance/permission',             El: PermissionRequestPage },

          // ── Leave ─────────────────────────────────────────────────────
          { path: 'leave',                   El: LeaveRouter },
          { path: 'leave/:sub',              El: LeaveRouter },

          // ── Payroll & Salary ──────────────────────────────────────────
          { path: 'payroll',                 El: PayrollRouter },
          { path: 'payroll/history',         El: PayrollRouter },
          { path: 'payroll/:sub',            El: PayrollRouter },

          // ── Tax ───────────────────────────────────────────────────────
          { path: 'tax-calculator',              El: TaxCalculatorPage },
          { path: 'tax-calculator/form16',       El: Form16Page },
          { path: 'tax-calculator/investment',   El: InvestmentDeclarationPage },
          { path: 'tax-calculator/it-statement', El: ITStatementPage },
          { path: 'tax-calculator/master',       El: TaxMasterPage },
          { path: 'tax-calculator/declarations', El: TaxDeclarationsPage },
          { path: 'tax-calculator/pending',      El: TaxDeclarationsApprovalPage },
          { path: 'tax-calculator/slabs',        El: TaxSetupPage },
          { path: 'tax-calculator/sec-category', El: TaxSetupPage },
          { path: 'tax-calculator/income-slab-cat', El: TaxSetupPage },

          // ── Claims / Assets / Travel ──────────────────────────────────
          { path: 'assets',                  El: SharedRouter },
          { path: 'assets/:sub',             El: SharedRouter },
          { path: 'expenses',                El: SharedRouter },
          { path: 'expenses/advance',        El: SharedRouter },
          { path: 'expenses/loans',          El: LoansAdvancesPage },
          { path: 'expenses/:sub',           El: SharedRouter },
          { path: 'travel',                  El: SharedRouter },
          { path: 'travel/:sub',             El: SharedRouter },

          // ── Shifts & Timesheets ───────────────────────────────────────
          { path: 'shifts',                  El: SharedRouter },
          { path: 'shifts/:sub',             El: SharedRouter },
          { path: 'timesheets',              El: TimesheetsPage },

          // ── Reports ───────────────────────────────────────────────────
          { path: 'reports',                 El: ReportsPage },
          { path: 'reports/:sub',            El: ReportsPage },
          { path: 'reports/attendance',      El: TeamDailyAttendanceReportPage },

          // ── Recruitment ───────────────────────────────────────────────
          { path: 'recruitment',          El: RecruitmentRouter },
          { path: 'recruitment/:sub',     El: RecruitmentRouter },

          // ── Performance (role-aware) ──────────────────────────────────
          { path: 'performance',                   El: PerformanceRouter },
          { path: 'performance/:sub',              El: PerformanceRouter },

          // ── Projects / Tasks ──────────────────────────────────────────
          { path: 'projects',                El: HrProjectsPage },
          { path: 'projects/:sub',           El: ProjectsPage },

          // ── Announcements & Training ──────────────────────────────────
          { path: 'announcements',           El: AnnouncementsPage },
          { path: 'announcements/company',   El: MyAnnouncementsPage },
          { path: 'announcements/:sub',      El: AnnouncementsPage },
          { path: 'training',                El: TrainingPage },

          // ── Organization / Company Setup ──────────────────────────────
          { path: 'organization',            El: OrganizationPage },
          { path: 'organization/masters',    El: OrgMastersPage },
          { path: 'organization/import',     El: OrgMastersPage },
          { path: 'organization/forms',      El: OrgMastersPage },
          { path: 'organization/:sub',       El: OrganizationPage },

          // ── Settings & System ─────────────────────────────────────────
          { path: 'settings',                   El: SettingsPage },
          { path: 'settings/email-integration', El: EmailIntegrationPage },
          { path: 'admin/email-integration',    El: AdminEmailIntegrationPage },
          { path: 'settings/employee-id',       El: SettingsSetupPage },
          { path: 'settings/credentials',    El: SettingsSetupPage },
          { path: 'settings/:sub',           El: SettingsPage },
          { path: 'billing',                 El: BillingPage },
          { path: 'integrations',            El: IntegrationsPage },
          { path: 'super-admin',             El: SuperAdminPage },
          { path: 'super-admin/:sub',        El: SuperAdminPage },
          { path: 'security',                El: SecurityManagementPage },

          // ── Compliance ────────────────────────────────────────────────
          { path: 'compliance',              El: CompliancePage },
          { path: 'compliance/pt',           El: ComplianceSetupPage },
          { path: 'compliance/pf',           El: ComplianceSetupPage },
          { path: 'compliance/esic',         El: ComplianceSetupPage },
          { path: 'compliance/lwf',          El: ComplianceSetupPage },
          { path: 'compliance/forms',        El: ComplianceSetupPage },
          { path: 'compliance/:sub',         El: CompliancePage },

          // ── Exit / Separation / FnF ───────────────────────────────────
          { path: 'fnf',                     El: FnfPage },
          { path: 'exit',                    El: SharedRouter },
          { path: 'exit/:sub',               El: SharedRouter },
          { path: 'exit/clearance',          El: MySeparationPage },
          { path: 'exit/interview',          El: MySeparationPage },

          // ── Helpdesk ──────────────────────────────────────────────────
          { path: 'helpdesk',                El: HelpdeskPage },
          { path: 'helpdesk/my-tickets',     El: MyHelpdeskPage },
          { path: 'helpdesk/feedback',       El: FeedbackPage },
          { path: 'helpdesk/:sub',           El: HelpdeskPage },

          // ── Approvals ─────────────────────────────────────────────────
          { path: 'approvals/leave',            El: LeaveApprovalPage },
          { path: 'approvals/cancel-leave',     El: CancelLeaveApprovalPage },
          { path: 'approvals/compoff',          El: ColCoffApprovalPage },
          { path: 'approvals/travel',           El: TravelClaimApprovalPage },
          { path: 'approvals/advance',          El: AdvanceClaimApprovalPage },
          { path: 'approvals/loan',             El: LoanAdvanceApprovalPage },
          { path: 'approvals/shift',            El: ShiftChangeApprovalPage },
          { path: 'approvals/optional-holiday', El: OptionalHolidayApprovalPage },
          { path: 'approvals/overtime',         El: OvertimeApprovalPage },

          // ── Documents ─────────────────────────────────────────────────
          { path: 'documents',               El: DocumentsPage },
          { path: 'documents/payroll',       El: MyDocumentsPage },
          { path: 'documents/newsletter',    El: MyDocumentsPage },
          { path: 'documents/hr-links',      El: MyDocumentsPage },
          { path: 'documents/salary-links',  El: MyDocumentsPage },
          { path: 'documents/:sub',          El: DocumentsPage },

          // ── Misc ──────────────────────────────────────────────────────
          { path: 'more',                    El: MorePage },
          { path: 'about',                   El: AboutUpdatesPage },
          { path: 'about/update',            El: AboutUpdatesPage },

        ].map(({ path, El }) => (
          <Route
            key={path}
            path={path}
            element={
              <ErrorBoundary>
                <Suspense fallback={<FullPageSpinner />}>
                  <El />
                </Suspense>
              </ErrorBoundary>
            }
          />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      </Routes>
    </>
  );
}

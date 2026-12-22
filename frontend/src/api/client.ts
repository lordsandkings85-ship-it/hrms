
import { useAuthStore } from '../store/useAuthStore';
import { deviceHeaders, getDeviceContext } from '../utils/deviceContext';

const DEFAULT_PROD_API = 'https://hrms-backend-rl2c.onrender.com/api/v1';
const rawApiUrl =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? DEFAULT_PROD_API : 'http://localhost:5000/api/v1');
const API_BASE = rawApiUrl.endsWith('/api/v1')
  ? rawApiUrl
  : `${rawApiUrl.replace(/\/+$/, '')}/api/v1`;

function getToken() {
  return localStorage.getItem('accessToken');
}

function getActiveCompanyId(): string | null {
  // Prefer the authenticated store (populated from /auth/me) over raw storage,
  // so a stale value left by a previous user can never be sent as the tenant.
  const fromStore = useAuthStore.getState().activeCompanyId;
  if (fromStore) return fromStore;
  return localStorage.getItem('activeCompanyId');
}

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

function getUserIdFromToken(token: string): string | null {
  return decodeJwtPayload(token)?.sub ?? null;
}

function isTokenExpiringSoon(token: string, leewaySeconds = 60): boolean {
  const payload = decodeJwtPayload(token);
  if (typeof payload?.exp !== 'number') return false;
  return payload.exp * 1000 <= Date.now() + leewaySeconds * 1000;
}

let refreshPromise: Promise<{ token: string | null; sessionDead: boolean }> | null = null;

export type SecurityBlockKind = 'unsupported-device' | 'account-blocked';

export interface SecurityBlockInfo {
  kind: SecurityBlockKind;
  message?: string;
  reasons?: string[];
  eventId?: string;
  type?: string;
}

export const SECURITY_BLOCK_KEY = 'hrms.securityBlock';

export function storeSecurityBlock(info: SecurityBlockInfo): void {
  try {
    sessionStorage.setItem(SECURITY_BLOCK_KEY, JSON.stringify({ ...info, at: Date.now() }));
  } catch {
    // Storage can be unavailable (private mode); the page still shows defaults.
  }
}

export function readSecurityBlock(): SecurityBlockInfo | null {
  try {
    const raw = sessionStorage.getItem(SECURITY_BLOCK_KEY);
    return raw ? (JSON.parse(raw) as SecurityBlockInfo) : null;
  } catch {
    return null;
  }
}

export function clearSecurityBlock(): void {
  try {
    sessionStorage.removeItem(SECURITY_BLOCK_KEY);
  } catch {
    /* ignore */
  }
}

/** Maps a security rejection to the blocked page and clears local credentials. */
export function handleSecurityRejection(body: any): boolean {
  const code = body?.code;
  if (code !== 'UNSUPPORTED_DEVICE' && code !== 'ACCOUNT_BLOCKED') return false;

  storeSecurityBlock({
    kind: code === 'ACCOUNT_BLOCKED' ? 'account-blocked' : 'unsupported-device',
    message: typeof body?.message === 'string' ? body.message : undefined,
    reasons: Array.isArray(body?.reasons) ? body.reasons : undefined,
    eventId: typeof body?.eventId === 'string' ? body.eventId : undefined,
    type: typeof body?.type === 'string' ? body.type : undefined,
  });

  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  try {
    useAuthStore.getState().logout();
  } catch {
    /* ignore */
  }
  if (
    typeof window !== 'undefined' &&
    !window.location.hash.startsWith('#/unsupported-device')
  ) {
    window.location.hash = '#/unsupported-device';
  }
  return true;
}

async function refreshAccessToken(): Promise<{ token: string | null; sessionDead: boolean }> {
  const refreshToken = localStorage.getItem('refreshToken');
  const accessToken = getToken();
  const userId =
    (accessToken ? getUserIdFromToken(accessToken) : null) ||
    (refreshToken ? getUserIdFromToken(refreshToken) : null) ||
    useAuthStore.getState().user?.id ||
    null;
  if (!refreshToken || !userId) return { token: null, sessionDead: true };

  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...deviceHeaders() },
          body: JSON.stringify({ userId, refreshToken, device: getDeviceContext() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          handleSecurityRejection(data);
          return { token: null, sessionDead: true };
        }
        if (data.accessToken) {
          localStorage.setItem('accessToken', data.accessToken);
          if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
          return { token: data.accessToken, sessionDead: false };
        }
        return { token: null, sessionDead: true };
      } catch {
        return { token: null, sessionDead: false };
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

const PUBLIC_API_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/time', '/health'];

function isPublicPath(path: string): boolean {
  return PUBLIC_API_PATHS.some((p) => path === p || path.startsWith(`${p}?`) || path.startsWith(`${p}/`));
}

function clearAuthAndRedirect(): void {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  try {
    if (useAuthStore.getState().user !== null) {
      useAuthStore.getState().logout();
    }
  } catch {
    /* ignore */
  }
  if (
    typeof window !== 'undefined' &&
    window.location.hash !== '#/login' &&
    !window.location.hash.startsWith('#/unsupported-device')
  ) {
    window.location.hash = '#/login';
  }
}

export async function api<T>(path: string, options: RequestInit = {}, _retried = false): Promise<T> {
  let activeToken = getToken();
  const publicRoute = isPublicPath(path);
  if (!publicRoute) {
    if (!activeToken && !localStorage.getItem('refreshToken')) {
      clearAuthAndRedirect();
      const err = new Error('Session expired. Please login again.') as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    if ((!activeToken || isTokenExpiringSoon(activeToken)) && !_retried) {
      const refreshed = await refreshAccessToken();
      if (refreshed.token) {
        activeToken = refreshed.token;
      } else if (refreshed.sessionDead) {
        clearAuthAndRedirect();
        const err = new Error('Session expired. Please login again.') as Error & { status?: number };
        err.status = 401;
        throw err;
      }
    }
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...deviceHeaders(),
        ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        ...(getActiveCompanyId() ? { 'X-Company-Id': getActiveCompanyId()! } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error('Cannot reach the server. Please check your connection or try again in a moment.');
  }

  if (res.status === 401 && !publicRoute) {
    if (!_retried) {
      const latestToken = getToken();
      if (latestToken && latestToken !== activeToken) {
        return api<T>(path, options, true);
      }
      const refreshed = await refreshAccessToken();
      if (refreshed.token) return api<T>(path, options, true);
      if (refreshed.sessionDead) {
        clearAuthAndRedirect();
      }
    } else {
      clearAuthAndRedirect();
    }
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (handleSecurityRejection(body)) {
      const msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
      const err = new Error(msg || 'This device or account is not permitted to access Workora HRMS.') as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    const msg = Array.isArray(body.message) ? body.message.join(', ') : (body.message || `Request failed: ${res.status}`);
    const error = new Error(msg) as Error & { status?: number; code?: string; details?: any };
    error.status = res.status;
    if (typeof body.code === 'string') error.code = body.code;
    if (body.details !== undefined) error.details = body.details;
    throw error;
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface Company {
  id: string;
  name: string;
  displayName?: string | null;
  legalName?: string | null;
  label?: string;
  status?: string;
  planId?: string | null;
  timezone?: string;
  currency?: string;
  logoUrl?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  gstNumber?: string | null;
  panNumber?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  pincode?: string | null;
  industry?: string | null;
  companyType?: string | null;
  financialYearStart?: number | null;
  financialYearEnd?: number | null;
  payrollEffectiveFrom?: number | null;
  tanNumber?: string | null;
  cinNumber?: string | null;
  pfNumber?: string | null;
  esiNumber?: string | null;
  professionalTaxNumber?: string | null;
  labourWelfareFundNumber?: string | null;
  bankName?: string | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
  ifsc?: string | null;
  createdAt?: string;
  updatedAt?: string;
  _count?: { employees?: number };
}

export const companiesApi = {
  list: () => api<Company[]>('/companies'),
  create: (data: Partial<Company> & { name: string }) =>
    api<Company>('/companies', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<Company>) =>
    api<Company>(`/companies/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  ensureDefaults: () =>
    api<Company[]>('/companies/ensure-defaults', { method: 'POST' }),
  getEmployees: (companyId: string) =>
    api<any[]>(`/companies/${companyId}/employees`),
  getGroupEmployees: () =>
    api<any[]>('/group/employees'),
  assignEmployees: (companyId: string, data: { employeeIds: string[]; reason?: string; effectiveFrom?: string }) =>
    api<{ success: boolean; assignedCount: number; companyId: string; companyName: string }>(
      `/companies/${companyId}/assign-employees`,
      { method: 'POST', body: JSON.stringify(data) },
    ),
  delete: (id: string) =>
    api<{ success: boolean; message: string }>(`/companies/${id}`, { method: 'DELETE' }),
};

export const authApi = {
  me: () => api<any>('/auth/me'),
  register: (data: { companyName: string; email: string; password: string; fullName: string }) =>
    api<{ accessToken: string; refreshToken: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  login: (data: { email: string; password: string; mfaToken?: string }) =>
    api<{ accessToken: string; refreshToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ ...data, device: getDeviceContext() }),
    }),
};

export interface DashboardSummary {
  widgets: {
    totalEmployees: number;
    presentToday: number;
    absentToday: number;
    onLeaveToday: number;
    pendingApprovals: number;
    openPositions: number;
    activeProjects: number;
  };
  attendanceTrend: { month: string; present: number; absent: number; onLeave: number }[];
  headcountTrend: { month: string; count: number }[];
  departmentMix: { name: string; value: number }[];
  recruitmentPipeline: { applied: number; interview: number; offer: number; hired: number };
  
  // New Phase 3 Fields
  pendingLeaveRequests?: any[];
  leaveStatistics?: { name: string; value: number }[];
  monthlyPayrollCost?: { month: string; cost: number }[];
  attritionRate?: { month: string; rate: number }[];
  genderDistribution?: { name: string; value: number }[];
  recentActivities?: { id: string; title: string; time: string; type: string }[];
  notifications?: { id: string; title: string; type: string; actionUrl?: string }[];
  milestones?: {
    newJoiners: any[];
    anniversaries: any[];
  };
}

export const dashboardApi = {
  summary: () => api<DashboardSummary>('/dashboard/summary'),
};

/**
 * User-specific dashboard summary query key. The summary payload is
 * role/approver-dependent, so the key MUST be scoped by userId to prevent an
 * HR/Admin payload (with company-wide approval alerts) being served to an
 * employee from the shared React Query cache.
 */
export const dashboardSummaryKey = (userId?: string) => ['dashboard-summary', userId ?? 'anon'];

export interface Notification {
  id: string;
  companyId: string;
  type: string;
  title: string;
  message?: string | null;
  priority: string;
  isRead: boolean;
  readAt?: string | null;
  audience: string;
  referenceType?: string | null;
  referenceId?: string | null;
  createdAt: string;
}

export const notificationApi = {
  getMine: (opts: { unreadOnly?: boolean; limit?: number } = {}) => {
    const params = new URLSearchParams();
    if (opts.unreadOnly) params.set('unreadOnly', 'true');
    if (opts.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return api<Notification[]>(`/notifications${qs ? `?${qs}` : ''}`);
  },
  getUnreadCount: () => api<{ count: number }>('/notifications/unread-count'),
  markRead: (id: string) =>
    api(`/notifications/${id}/read`, { method: 'POST' }),
  markUnread: (id: string) =>
    api(`/notifications/${id}/unread`, { method: 'POST' }),
  markAllRead: () =>
    api('/notifications/read-all', { method: 'POST' }),
  delete: (id: string) =>
    api(`/notifications/${id}`, { method: 'POST' }),
};

export interface Employee {
  id: string;
  employeeCode: string;
  photoUrl?: string | null;
  firstName: string;
  middleName?: string | null;
  lastName: string;
  email: string;
  status: string;
  contactInfo?: {
    currentAddress?: string;
    currentCountry?: string;
    currentDistrict?: string;
    currentTaluka?: string;
    currentPost?: string;
    currentPhoneNo?: string;
    currentPersonalEmail?: string;
    currentState?: string;
    currentCity?: string;
    currentVillage?: string;
    currentPostCode?: string;
    currentMobileNo?: string;
    isPermanentSameAsCurrent?: boolean;
    permanentAddress?: string;
    permanentCountry?: string;
    permanentDistrict?: string;
    permanentTaluka?: string;
    permanentPost?: string;
    permanentPhoneNo?: string;
    permanentState?: string;
    permanentCity?: string;
    permanentVillage?: string;
    permanentPostCode?: string;
    permanentMobileNo?: string;
  };
  bankAccount?: string;
  bankIfsc?: string;
  departmentId?: string | null;
  designationId?: string | null;
  branchId?: string | null;
  managerId?: string | null;
  roleId?: string | null;
  education?: any;
  experience?: any;
  department?: { name: string; id?: string } | null;
  designation?: { title: string; id?: string } | null;
  branch?: { name: string; id?: string } | null;
  company?: { id: string; name: string; displayName?: string | null } | null;
  manager?: Employee | null;
  joiningDate?: string | null;
  uan?: string | null;
  esic?: string | null;
  pfNumber?: string | null;
  pan?: string | null;
  aadhaar?: string | null;
  workingDaysPerWeek?: number;
  saturdayOffRule?: 'SECOND' | 'FOURTH' | 'NONE' | null;
  saturdayOffEffectiveFrom?: string | null;
  ctc?: number;
  salaryStructures?: { basic: number; hra: number; specialAllowance: number; effectiveFrom: string }[];
  
  paymentInfo?: any;
  adminInfo?: any;
  personalInfo?: any;
  familyMembers?: any[];
  emergencyContacts?: any[];
}

export interface LoginStatus {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  email: string;
  hasLogin: boolean;
  isActive: boolean;
  loginEmail: string | null;
  roleName: string | null;
  lastLoginAt: string | null;
  accountCreatedAt: string | null;
}

export const employeesApi = {
  list: (params: { page?: number; pageSize?: number; search?: string; status?: string; includeExEmployees?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.includeExEmployees) qs.set('includeExEmployees', 'true');
    return api<{ items: Employee[]; total: number; page: number; totalPages: number }>(
      `/employees?${qs.toString()}`,
    );
  },
  get: (id: string) => api<Employee>(`/employees/${id}`),
  create: (data: Partial<Employee> & { employeeCode: string; firstName: string; lastName: string; email: string }) =>
    api<Employee>('/employees', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: Partial<Employee>) => 
    api<Employee>(`/employees/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  updateMyCompliance: (data: { uan?: string; pfNumber?: string; esic?: string; pan?: string; aadhaar?: string; photoUrl?: string }) =>
    api<Employee>('/employees/me/compliance', { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id: string) =>
    api<void>(`/employees/${id}`, { method: 'DELETE' }),
  sendCredentials: (employeeIds: string[]) =>
    api<any>('/employees/send-credentials', { method: 'POST', body: JSON.stringify({ employeeIds }) }),
  bulkCompliance: (items: { employeeId: string; uan?: string; pfNumber?: string; esic?: string; pan?: string; aadhaar?: string }[]) =>
    api<any>('/employees/bulk-compliance', { method: 'POST', body: JSON.stringify({ items }) }),
  importManagers: (items: { employeeCode: string; managerCode?: string; companyEmail?: string }[]) =>
    api<any>('/employees/import-managers', { method: 'POST', body: JSON.stringify({ items }) }),
  loginStatus: () => api<LoginStatus[]>('/employees/login-status'),
  createLogin: (employeeId: string, data?: { password?: string }) =>
    api<{ success: boolean; generatedPassword: string; email: string }>(
      `/employees/${employeeId}/create-login`,
      { method: 'POST', body: JSON.stringify(data || {}) },
    ),
  toggleLogin: (employeeId: string, active: boolean) =>
    api<{ success: boolean; isActive: boolean }>(
      `/employees/${employeeId}/toggle-login`,
      { method: 'PATCH', body: JSON.stringify({ active }) },
    ),
  resetPassword: (employeeId: string, sendEmail?: boolean) =>
    api<{ success: boolean; newPassword: string; email: string }>(
      `/employees/${employeeId}/reset-password`,
      { method: 'POST', body: JSON.stringify({ sendEmail: !!sendEmail }) },
    ),
  transfer: (employeeId: string, data: { targetCompanyId: string; effectiveFrom?: string; reason?: string }) =>
    api<any>(`/employees/${employeeId}/transfer`, { method: 'POST', body: JSON.stringify(data) }),
  companyHistory: (employeeId: string) =>
    api<any[]>(`/employees/${employeeId}/company-history`),
};

export const attendanceApi = {
  checkIn: (data: {
    employeeId: string;
    method: string;
    lat?: number;
    lng?: number;
    macAddress?: string;
    /** Compressed data-URL photo captured at check-in (optional). */
    photoUrl?: string;
    /** GPS accuracy reported by the browser, in metres (optional). */
    locationAccuracy?: number;
  }) => {
    const mac = data.macAddress || getDeviceContext().macAddress;
    return api<any>('/attendance/check-in', { method: 'POST', body: JSON.stringify({ ...data, ...(mac ? { macAddress: mac } : {}) }) });
  },
  checkOut: (logId: string, data?: { reportContent?: string; cc?: string | string[]; lat?: number; lng?: number }) =>
    api<any>(`/attendance/check-out/${logId}`, { method: 'POST', body: data ? JSON.stringify(data) : undefined }),
  /** "No Work" checkout — allowed only after 18:30 and notifies Admin + HR. */
  checkOutNoWork: (logId: string, reason: string) =>
    api<any>(`/attendance/check-out-no-work/${logId}`, { method: 'POST', body: JSON.stringify({ reason }) }),
  manualPunch: (data: { employeeId: string; date: string; time: string; type: 'IN' | 'OUT'; reason: string }) =>
    api<any>('/attendance/manual', { method: 'POST', body: JSON.stringify(data) }),
  list: (employeeId: string, from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    return api<any[]>(`/attendance/employee/${employeeId}?${qs.toString()}`);
  },
listToday: (date?: string) => {
    const qs = new URLSearchParams();
    if (date) qs.set('date', date);
    return api<any[]>(`/attendance/today?${qs.toString()}`);
  },
  listAbsent: (date?: string) => {
    const qs = new URLSearchParams();
    if (date) qs.set('date', date);
    return api<any>(`/attendance/absent?${qs.toString()}`);
  },
  todayStatus: (employeeId: string) =>
    api<any>(`/attendance/today/status/${employeeId}`),
  listMonthly: (year?: number, month?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    if (month) qs.set('month', String(month));
    return api<any[]>(`/attendance/monthly?${qs.toString()}`);
  },
  monthlyWorkdays: (year?: number, month?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    if (month) qs.set('month', String(month));
    return api<any[]>(`/attendance/monthly/working-days?${qs.toString()}`);
  },
  listPendingRegularizations: () =>
    api<any[]>('/attendance/regularize/pending'),
  listRegularizations: (status?: 'pending' | 'approved' | 'rejected' | 'all') =>
    api<any[]>(`/attendance/regularize${status && status !== 'all' ? `?status=${status}` : ''}`),
  regularize: (logId: string, data: { employeeId: string; requestedCheckIn?: string | null; requestedCheckOut?: string | null; reason: string; type?: string }) =>
    api<any>(`/attendance/regularize/${logId}`, { method: 'POST', body: JSON.stringify(data) }),
  approveRegularization: (requestId: string) =>
    api<any>(`/attendance/regularize/${requestId}/approve`, { method: 'POST' }),
  rejectRegularization: (requestId: string) =>
    api<any>(`/attendance/regularize/${requestId}/reject`, { method: 'POST' }),
  regularizationReport: (params: {
    from?: string;
    to?: string;
    employeeId?: string;
    departmentId?: string;
    designationId?: string;
    branchId?: string;
    companyId?: string;
    status?: string;
    type?: string;
  } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<any[]>('/attendance/regularize/report' + suffix);
  },
  regularizationSummary: (params: {
    from?: string;
    to?: string;
    employeeId?: string;
    departmentId?: string;
    designationId?: string;
    branchId?: string;
    companyId?: string;
    status?: string;
    type?: string;
  } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<any>('/attendance/regularize/summary' + suffix);
  },
};

export const leaveApi = {
  listTypes: () => api<any[]>('/leave/types'),
  createType: (data: { name: string; paid: boolean; code?: string; accrualRate?: number; annualAllocation?: number; maxConsecutiveDays?: number; halfDayAllowed?: boolean; carryForward?: boolean; carryForwardLimit?: number; encashment?: boolean; negativeBalanceAllowed?: boolean; attachmentRequired?: boolean; applicableAfterDays?: number; approvalRequired?: boolean; gender?: string }) =>
    api<any>('/leave/types', { method: 'POST', body: JSON.stringify(data) }),
  updateType: (id: string, data: Record<string, any>) =>
    api<any>(`/leave/types/${id}`, { method: 'POST', body: JSON.stringify(data) }),
  deleteType: (id: string) =>
    api<any>(`/leave/types/${id}`, { method: 'DELETE' }),
  apply: (data: { employeeId: string; leaveTypeId: string; startDate: string; endDate: string; isHalfDay?: boolean; reason?: string }) =>
    api<any>('/leave/apply', { method: 'POST', body: JSON.stringify(data) }),
  approve: (id: string) => api<any>(`/leave/${id}/approve`, { method: 'POST' }),
  reject: (id: string) => api<any>(`/leave/${id}/reject`, { method: 'POST' }),
  cancel: (id: string) => api<any>(`/leave/${id}/cancel`, { method: 'POST' }),
  listCancellationRequests: (status?: string) => {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<any[]>(`/leave/cancellations/pending${suffix}`);
  },
  approveCancellation: (id: string) => api<any>(`/leave/cancellations/${id}/approve`, { method: 'POST' }),
  rejectCancellation: (id: string) => api<any>(`/leave/cancellations/${id}/reject`, { method: 'POST' }),
  listForEmployee: (employeeId: string) => api<any[]>(`/leave/employee/${employeeId}`),
balances: (employeeId: string, year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any[]>(`/leave/balances/${employeeId}?${qs.toString()}`);
  },
  monthlyBalances: (employeeId: string, year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any[]>(`/leave/monthly-balances/${employeeId}?${qs.toString()}`);
  },
  runMonthlyAllocation: (year: number | string, month: number | string, companyId?: string) => {
    const qs = new URLSearchParams();
    qs.set('year', String(year));
    qs.set('month', String(month));
    if (companyId) qs.set('companyId', companyId);
    return api<any>(`/leave/monthly-allocation?${qs.toString()}`, { method: 'POST' });
  },
  monthlyAllocationStatus: () => api<any>('/leave/monthly-allocation/status'),
  listHolidays: () => api<any[]>('/leave/holidays'),
  createHoliday: (data: { name: string; date: string }) =>
    api<any>('/leave/holidays', { method: 'POST', body: JSON.stringify(data) }),
  deleteHoliday: (id: string) =>
    api<any>(`/leave/holidays/${id}`, { method: 'DELETE' }),

  balancesOverview: (params: { year?: number; departmentId?: string; leaveTypeId?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params.year) qs.set('year', String(params.year));
    if (params.departmentId) qs.set('departmentId', params.departmentId);
    if (params.leaveTypeId) qs.set('leaveTypeId', params.leaveTypeId);
    if (params.search) qs.set('search', params.search);
    return api<any[]>(`/leave/balances-overview?${qs.toString()}`);
  },
  listAll: (params: { departmentId?: string; status?: string; year?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.departmentId) qs.set('departmentId', params.departmentId);
    if (params.status) qs.set('status', params.status);
    if (params.year) qs.set('year', String(params.year));
    return api<any[]>(`/leave/all?${qs.toString()}`);
  },

  // Phase 4: Enterprise features
  analytics: () => api<any>('/leave/analytics'),
  getPolicies: () => api<any>('/leave/policies'),
  setPolicies: (data: any) => api<any>('/leave/policies', { method: 'POST', body: JSON.stringify(data) }),
  bulkApprove: (ids: string[]) => api<any>('/leave/bulk-approve', { method: 'POST', body: JSON.stringify({ ids }) }),
  bulkReject: (ids: string[]) => api<any>('/leave/bulk-reject', { method: 'POST', body: JSON.stringify({ ids }) }),

  // Balance allocation & transactions
  adjustBalance: (data: { employeeId: string; leaveTypeId: string; year: number; amount: number; reason?: string }) =>
    api<any>('/leave/balances/adjust', { method: 'POST', body: JSON.stringify(data) }),
  updateBalance: (id: string, data: { allotted?: number; used?: number; carriedOver?: number; encashed?: number; reason: string }) =>
    api<any>(`/leave/balances/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBalance: (id: string) =>
    api<any>(`/leave/balances/${id}`, { method: 'DELETE' }),
  bulkAllocate: (data: { employeeIds: string[]; leaveTypeId: string; year: number; amount: number; reason?: string }) =>
    api<any>('/leave/balances/bulk-allocate', { method: 'POST', body: JSON.stringify(data) }),
  transactions: (employeeId: string, year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any[]>(`/leave/balances/${employeeId}/transactions?${qs.toString()}`);
  },

  // Leave Year
  listLeaveYears: () => api<any[]>('/leave/years'),
  createLeaveYear: (data: { name: string; startDate: string; endDate: string }) =>
    api<any>('/leave/years', { method: 'POST', body: JSON.stringify(data) }),
  updateLeaveYear: (id: string, data: { isActive?: boolean; carryForwardProcessed?: boolean }) =>
    api<any>(`/leave/years/${id}`, { method: 'POST', body: JSON.stringify(data) }),
  deleteLeaveYear: (id: string) =>
    api<any>(`/leave/years/${id}`, { method: 'DELETE' }),

  // Carry Forward
  processCarryForward: (fromYearId: string) =>
    api<any>('/leave/carry-forward', { method: 'POST', body: JSON.stringify({ fromYearId }) }),
};

export const payrollApi = {
  setSalaryStructure: (employeeId: string, data: any) =>
    api<any>(`/payroll/salary-structure/${employeeId}`, { method: 'POST', body: JSON.stringify(data) }),
  getPayslips: (employeeId: string) => api<any[]>(`/payroll/payslips/${employeeId}`),
  getSalaryStructure: (employeeId: string) => api<any>(`/payroll/structure/${employeeId}`),
  getSalaryRevisions: (employeeId: string) =>
    api<any[]>(`/employee-services/salary-revisions/employee/${employeeId}`),
  getAllSalaryRevisions: () =>
    api<any[]>('/employee-services/salary-revisions'),
};

export const recruitmentApi = {
  listJobs: () => api<any[]>('/recruitment/jobs'),
  createJob: (data: { title: string; description?: string }) =>
    api<any>('/recruitment/jobs', { method: 'POST', body: JSON.stringify(data) }),
  addCandidate: (jobId: string, data: { name: string; email?: string; resumeUrl?: string }) =>
    api<any>(`/recruitment/jobs/${jobId}/candidates`, { method: 'POST', body: JSON.stringify(data) }),
  moveStage: (candidateId: string, stage: string) =>
    api<any>(`/recruitment/candidates/${candidateId}/stage`, { method: 'POST', body: JSON.stringify({ stage }) }),
  deleteCandidate: (candidateId: string) =>
    api<any>(`/recruitment/candidates/${candidateId}`, { method: 'DELETE' }),
  scheduleInterview: (candidateId: string, data: { scheduledAt: string; interviewer?: string }) =>
    api<any>(`/recruitment/candidates/${candidateId}/interviews`, { method: 'POST', body: JSON.stringify(data) }),
  listInterviews: () => api<any[]>('/recruitment/interviews'),
  submitFeedback: (interviewId: string, data: { feedback: string; rating: number }) =>
    api<any>(`/recruitment/interviews/${interviewId}/feedback`, { method: 'POST', body: JSON.stringify(data) }),
  createOffer: (candidateId: string, ctc: number) =>
    api<any>(`/recruitment/candidates/${candidateId}/offer`, { method: 'POST', body: JSON.stringify({ ctc }) }),
  evaluateCandidate: (candidateId: string) =>
    api<any>(`/recruitment/candidates/${candidateId}/evaluate`, { method: 'POST' }),
  acceptOffer: (offerId: string) =>
    api<any>(`/recruitment/offers/${offerId}/accept`, { method: 'POST' }),
};

export const performanceApi = {
  listGoals: (employeeId: string) => api<any[]>(`/performance/goals/${employeeId}`),
  createGoal: (employeeId: string, data: { title: string; description?: string; dueDate?: string }) =>
    api<any>(`/performance/goals/${employeeId}`, { method: 'POST', body: JSON.stringify(data) }),
  updateProgress: (goalId: string, progress: number) =>
    api<any>(`/performance/goals/${goalId}/progress`, { method: 'POST', body: JSON.stringify({ progress }) }),
  approveGoal: (goalId: string) => api<any>(`/performance/goals/${goalId}/approve`, { method: 'POST' }),
  rejectGoal: (goalId: string) => api<any>(`/performance/goals/${goalId}/reject`, { method: 'POST' }),
  submitReview: (employeeId: string, data: { cycle: string; type: string; score?: number; comments?: string }) =>
    api<any>(`/performance/reviews/${employeeId}`, { method: 'POST', body: JSON.stringify(data) }),
  listReviews: (employeeId: string) => api<any[]>(`/performance/reviews/${employeeId}`),
  getAggregatedScore: (employeeId: string, cycle?: string) => 
    api<any>(`/performance/reviews/${employeeId}/aggregate${cycle ? `?cycle=${cycle}` : ''}`),
};

export const documentsApi = {
  upload: (data: { employeeId: string; type: string; fileUrl: string }) =>
    api<any>('/documents', { method: 'POST', body: JSON.stringify(data) }),
  listForEmployee: (employeeId: string) => api<any[]>(`/documents/employee/${employeeId}`),
  listAll: () => api<any[]>('/documents/all'),
};

export const assetsApi = {
  list: () => api<any[]>('/assets'),
  myAssets: () => api<any[]>('/assets/my'),
  create: (data: { type: string; identifier?: string }) =>
    api<any>('/assets', { method: 'POST', body: JSON.stringify(data) }),
  assign: (id: string, employeeId: string) =>
    api<any>(`/assets/${id}/assign`, { method: 'POST', body: JSON.stringify({ employeeId }) }),
  returnAsset: (id: string, assignmentId: string) =>
    api<any>(`/assets/${id}/return`, { method: 'POST', body: JSON.stringify({ assignmentId }) }),
  remove: (id: string) =>
    api<any>(`/assets/${id}`, { method: 'DELETE' }),
};

export const expensesApi = {
  submit: (data: { employeeId: string; category: string; amount: number; receiptUrl?: string }) =>
    api<any>('/expenses', { method: 'POST', body: JSON.stringify(data) }),
  listForEmployee: (employeeId: string) => api<any[]>(`/expenses/employee/${employeeId}`),
  listForCompany: () => api<any[]>('/expenses/company'),
  approve: (id: string) => api<any>(`/expenses/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'approved' }) }),
  reject: (id: string) => api<any>(`/expenses/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'rejected' }) }),
  updateStatus: (id: string, status: string) =>
    api<any>(`/expenses/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  listLoans: (employeeId: string) => api<any[]>(`/employee-services/loans/mine?employeeId=${employeeId}`),
  applyLoan: (data: any) => api<any>('/employee-services/loans', { method: 'POST', body: JSON.stringify(data) }),
  listCompanyLoans: () => api<any[]>('/employee-services/loans'),
  approveLoan: (id: string) => api<any>(`/employee-services/loans/${id}/approve`, { method: 'POST' }),
  rejectLoan: (id: string) => api<any>(`/employee-services/loans/${id}/reject`, { method: 'POST' }),
  closeLoan: (id: string) => api<any>(`/employee-services/loans/${id}/close`, { method: 'POST' }),
};

export const travelApi = {
  request: (data: { employeeId: string; fromDate: string; toDate: string; purpose?: string; advance?: number }) =>
    api<any>('/travel', { method: 'POST', body: JSON.stringify(data) }),
  updateStatus: (id: string, status: string) =>
    api<any>(`/travel/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  listForEmployee: (employeeId: string) => api<any[]>(`/travel/employee/${employeeId}`),
  listForCompany: () => api<any[]>('/travel/company'),
};

export const shiftsApi = {
  list: () => api<any[]>('/shifts'),
  create: (data: { name: string; startTime: string; endTime: string; type: string; shiftTypeId?: string }) =>
    api<any>('/shifts', { method: 'POST', body: JSON.stringify(data) }),
  assign: (data: { shiftId: string; employeeId: string; effectiveFrom: string }) =>
    api<any>('/shifts/assign', { method: 'POST', body: JSON.stringify(data) }),
  listAssignments: () => api<any[]>('/shifts/assignments'),
  listHolidays: () => api<any[]>('/shifts/holidays'),
  requestChange: (data: { employeeId: string; shiftId: string; requestedShiftId: string; reason: string; effectiveFrom: string }) =>
    api<any>('/shifts/request-change', { method: 'POST', body: JSON.stringify(data) }),
  listChangeRequests: () => api<any[]>('/shifts/change-requests'),
  approveChangeRequest: (id: string) => api<any>(`/shifts/change-requests/${id}/approve`, { method: 'POST' }),
  rejectChangeRequest: (id: string) => api<any>(`/shifts/change-requests/${id}/reject`, { method: 'POST' }),
  remove: (id: string) =>
    api<any>(`/shifts/${id}`, { method: 'DELETE' }),
  removeAssignment: (id: string) =>
    api<any>(`/shifts/assignments/${id}`, { method: 'DELETE' }),
};

export const shiftTypesApi = {
  list: () => api<any[]>('/shift-types'),
  create: (data: { name: string; defaultStartTime: string; defaultEndTime: string; isFlexible?: boolean; graceMinutes?: number; coreHoursStart?: string; coreHoursEnd?: string; overtimeThresholdMinutes?: number }) =>
    api<any>('/shift-types', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: any) =>
    api<any>(`/shift-types/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id: string) =>
    api<any>(`/shift-types/${id}`, { method: 'DELETE' }),
};

export const timesheetsApi = {
  submit: (data: { employeeId: string; date: string; hours: number; projectId?: string }) =>
    api<any>('/timesheets', { method: 'POST', body: JSON.stringify(data) }),
  listForEmployee: (employeeId: string) => api<any[]>(`/timesheets/employee/${employeeId}`),
  approve: (id: string) => api<any>(`/timesheets/${id}/approve`, { method: 'POST' }),
  reject: (id: string) => api<any>(`/timesheets/${id}/reject`, { method: 'POST' }),
};

export const projectsApi = {
  list: () => api<any[]>('/projects'),
  create: (name: string) =>
    api<any>('/projects', { method: 'POST', body: JSON.stringify({ name }) }),
  addTask: (projectId: string, title: string) =>
    api<any>(`/projects/${projectId}/tasks`, { method: 'POST', body: JSON.stringify({ title }) }),
  updateTaskStatus: (taskId: string, status: string) =>
    api<any>(`/projects/tasks/${taskId}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
};

export const announcementsApi = {
  list: () => api<any[]>('/announcements'),
  create: (data: { title: string; body: string; category?: string; author?: string; isPinned?: boolean }) =>
    api<any>('/announcements', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: string, data: { title?: string; body?: string; category?: string; isPinned?: boolean; isActive?: boolean }) =>
    api<any>(`/announcements/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  delete: (id: string) =>
    api<any>(`/announcements/${id}`, { method: 'DELETE' }),
};

export const trainingApi = {
  listCourses: () => api<any[]>('/training/courses'),
  createCourse: (data: { title: string; description?: string }) =>
    api<any>('/training/courses', { method: 'POST', body: JSON.stringify(data) }),
  enroll: (id: string, employeeId: string) =>
    api<any>(`/training/courses/${id}/enroll`, { method: 'POST', body: JSON.stringify({ employeeId }) }),
  updateProgress: (enrollmentId: string, progress: number) =>
    api<any>(`/training/enrollments/${enrollmentId}/progress`, { method: 'POST', body: JSON.stringify({ progress }) }),
};

export const organizationApi = {
  listDepartments: () => api<any[]>('/organization/departments'),
  createDepartment: (name: string) =>
    api<any>('/organization/departments', { method: 'POST', body: JSON.stringify({ name }) }),
  deleteDepartment: (id: string) =>
    api<any>(`/organization/departments/${id}`, { method: 'DELETE' }),
  listBranches: () => api<any[]>('/organization/branches'),
  createBranch: (data: { name: string; address?: string }) =>
    api<any>('/organization/branches', { method: 'POST', body: JSON.stringify(data) }),
  updateBranch: (id: string, data: { name?: string; address?: string }) =>
    api<any>(`/organization/branches/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteBranch: (id: string) =>
    api<any>(`/organization/branches/${id}`, { method: 'DELETE' }),
  listDesignations: () => api<any[]>('/organization/designations'),
  createDesignation: (data: { title: string; grade?: string }) =>
    api<any>('/organization/designations', { method: 'POST', body: JSON.stringify(data) }),
};

export const reportsApi = {
  headcount: () => api<any[]>('/reports/headcount'),
  attrition: (year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any>(`/reports/attrition?${qs.toString()}`);
  },
  payrollCost: (year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any>(`/reports/payroll-cost?${qs.toString()}`);
  },
  payrollCostMonthly: (year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any>(`/reports/payroll-cost-monthly?${qs.toString()}`);
  },
  leaveSummary: (year?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    return api<any[]>(`/reports/leave-summary?${qs.toString()}`);
  },
};

export const taxApi = {
  getMasterConfig: () => integrationsApi.getConfig('tax-master'),
  saveMasterConfig: (data: any) => integrationsApi.saveConfig('tax-master', data),
  getDeclarations: (employeeId: string) =>
    api<any[]>(`/employee-services/tax-declarations/mine?employeeId=${employeeId}`),
  submitDeclaration: (data: any) =>
    api<any>('/employee-services/tax-declarations', { method: 'POST', body: JSON.stringify(data) }),
  // Derived from real payroll data (payslips + salary structure)
  getForm16: async (employeeId: string) => {
    const [payslips, salaryStructure] = await Promise.all([
      payrollApi.getPayslips(employeeId).catch(() => []),
      payrollApi.getSalaryStructure(employeeId).catch(() => null),
    ]);
    const byYear: Record<string, any[]> = {};
    payslips.forEach((p: any) => {
      const y = p.payrollCycle?.year || new Date(p.generatedAt).getFullYear();
      const key = `FY ${y - 1}-${String(y).slice(2)}`;
      (byYear[key] ||= []).push(p);
    });
    return Object.entries(byYear).map(([financialYear, rows]) => {
      const totalTds = rows.reduce((s, p: any) => s + (p.breakdown?.tdsMonthly || 0), 0);
      const gross = rows.reduce((s, p: any) => s + (p.grossPay || 0), 0);
      const pt = rows.reduce((s, p: any) => s + (p.breakdown?.ptDeduction || 0), 0);
      const ti = Math.max(0, gross - 50000 - pt);
      let taxOnIncome = 0;
      let rem = ti;
      if (rem > 1500000) { taxOnIncome += (rem - 1500000) * 0.30; rem = 1500000; }
      if (rem > 1200000) { taxOnIncome += (rem - 1200000) * 0.20; rem = 1200000; }
      if (rem > 900000) { taxOnIncome += (rem - 900000) * 0.15; rem = 900000; }
      if (rem > 500000) { taxOnIncome += (rem - 500000) * 0.10; rem = 500000; }
      if (rem > 250000) { taxOnIncome += (rem - 250000) * 0.05; rem = 250000; }
      const totalTaxPayable = Math.round(taxOnIncome + taxOnIncome * 0.04);
      const quarters = [1, 2, 3, 4]
        .map((q) => ({
          quarter: `Q${q}`,
          amount: rows
            .filter((p: any) => Math.ceil(((p.payrollCycle?.month || 1) + 1) / 3) === q)
            .reduce((s, p: any) => s + (p.breakdown?.tdsMonthly || 0), 0),
          status: 'deposited',
        }))
        .filter((q) => q.amount > 0);
      return {
        financialYear,
        status: rows.some((r: any) => r.payrollCycle?.status === 'processed') ? 'issued' : 'processing',
        partA: { totalTaxDeducted: totalTds, totalTaxDeposited: totalTds, quarters },
        partB: {
          grossSalary: Math.round(gross),
          standardDeduction: 50000,
          professionalTax: Math.round(pt),
          taxableIncome: ti,
          totalTaxPayable,
          tdsDeducted: totalTds,
          ...(salaryStructure ? { basic: salaryStructure.basic, hra: salaryStructure.hra } : {}),
        },
      };
    });
  },
  getITStatement: async (employeeId: string, year: string) => {
    const [form16s, declarations] = await Promise.all([
      taxApi.getForm16(employeeId),
      taxApi.getDeclarations(employeeId).catch(() => []),
    ]);
    const form16 = form16s.find((f: any) => f.financialYear === year) || form16s[0];
    if (!form16) return null;
    const grossIncome = form16.partB.grossSalary;
    const standardDeduction = 50000;
    const declared = declarations
      .filter((d: any) => d.status === 'approved')
      .reduce((s: number, d: any) => s + (d.approvedAmount || d.declaredAmount || 0), 0);
    const taxableIncome = Math.max(0, grossIncome - standardDeduction - declared);
    // Old regime slabs for FY 2025-26
    const slab = (ti: number) => {
      let tax = 0;
      if (ti > 1500000) { tax += (ti - 1500000) * 0.30; ti = 1500000; }
      if (ti > 1200000) { tax += (ti - 1200000) * 0.20; ti = 1200000; }
      if (ti > 900000) { tax += (ti - 900000) * 0.15; ti = 900000; }
      if (ti > 500000) { tax += (ti - 500000) * 0.10; ti = 500000; }
      if (ti > 250000) { tax += (ti - 250000) * 0.05; ti = 250000; }
      return tax;
    };
    const taxOnIncome = slab(taxableIncome);
    const cess = taxOnIncome * 0.04;
    const totalTaxLiability = Math.round(taxOnIncome + cess);
    const tdsDeducted = form16.partA.totalTaxDeducted;
    return {
      financialYear: `${year} (AY ${year.replace('FY ', '')})`,
      regime: 'old',
      grossIncome,
      standardDeduction,
      totalDeductions: declared,
      taxableIncome,
      taxOnIncome: Math.round(taxOnIncome),
      rebate87A: 0,
      surcharge: 0,
      cess: Math.round(cess),
      totalTaxLiability,
      tdsDeducted,
      selfAssessmentTax: 0,
      refundDue: tdsDeducted - totalTaxLiability,
      income: [
        { label: 'Salary (as per Form 16)', amount: grossIncome },
        { label: 'Less: Standard Deduction', amount: -standardDeduction, sub: true },
        { label: 'Net Salary Income', amount: grossIncome - standardDeduction },
      ],
      deductions: declarations.map((d: any) => ({
        section: d.section,
        description: d.description || 'Declared investment',
        amount: d.approvedAmount || d.declaredAmount || 0,
      })),
      taxSlabs: [
        { slab: '₹0 – ₹2,50,000', rate: 'Nil', tax: 0 },
        { slab: '₹2,50,001 – ₹5,00,000', rate: '5%', tax: Math.max(0, Math.round((Math.min(taxableIncome, 500000) - 250000) * 0.05)) },
        { slab: '₹5,00,001 – ₹10,00,000', rate: '20%', tax: Math.max(0, Math.round((Math.min(taxableIncome, 1000000) - 500000) * 0.20)) },
        { slab: 'Above ₹10,00,000', rate: '30%', tax: Math.max(0, Math.round((taxableIncome - 1000000) * 0.30)) },
      ],
    };
  },
};

export const employeeServicesApi = {
  // Comp Off
  listCompOff: (employeeId: string) => api<any[]>(`/employee-services/comp-off/mine?employeeId=${employeeId}`),
  listCompOffAll: () => api<any[]>('/employee-services/comp-off'),
  listCompOffBalances: (employeeId: string) =>
    api<any>(`/employee-services/comp-off/balance?employeeId=${employeeId}`),
  createCompOff: (data: { employeeId: string; date: string; reason?: string }) =>
    api<any>('/employee-services/comp-off', { method: 'POST', body: JSON.stringify(data) }),
  approveCompOff: (id: string) => api<any>(`/employee-services/comp-off/${id}/approve`, { method: 'POST' }),
  rejectCompOff: (id: string) => api<any>(`/employee-services/comp-off/${id}/reject`, { method: 'POST' }),
  // Flexible Holidays
  listFlexibleHolidays: (employeeId: string) => api<any[]>(`/employee-services/flexible-holiday/mine?employeeId=${employeeId}`),
  listFlexibleHolidaysAll: () => api<any[]>('/employee-services/flexible-holiday'),
  createFlexibleHoliday: (data: { employeeId: string; date: string; reason?: string }) =>
    api<any>('/employee-services/flexible-holiday', { method: 'POST', body: JSON.stringify(data) }),
  approveFlexibleHoliday: (id: string) => api<any>(`/employee-services/flexible-holiday/${id}/approve`, { method: 'POST' }),
  rejectFlexibleHoliday: (id: string) => api<any>(`/employee-services/flexible-holiday/${id}/reject`, { method: 'POST' }),
  // Overtime
  listOvertime: (employeeId: string) => api<any[]>(`/employee-services/overtime/mine?employeeId=${employeeId}`),
  listOvertimeAll: () => api<any[]>('/employee-services/overtime'),
  createOvertime: (data: { employeeId: string; date: string; hours: number; reason?: string }) =>
    api<any>('/employee-services/overtime', { method: 'POST', body: JSON.stringify(data) }),
  approveOvertime: (id: string) => api<any>(`/employee-services/overtime/${id}/approve`, { method: 'POST' }),
  rejectOvertime: (id: string) => api<any>(`/employee-services/overtime/${id}/reject`, { method: 'POST' }),
  // Optional Holidays
  listOptionalHolidays: (employeeId: string) => api<any[]>(`/employee-services/optional-holiday/mine?employeeId=${employeeId}`),
  listOptionalHolidaysAll: () => api<any[]>('/employee-services/optional-holiday'),
  createOptionalHoliday: (data: { employeeId: string; date: string; holidayName?: string; reason?: string }) =>
    api<any>('/employee-services/optional-holiday', { method: 'POST', body: JSON.stringify(data) }),
  approveOptionalHoliday: (id: string) => api<any>(`/employee-services/optional-holiday/${id}/approve`, { method: 'POST' }),
  rejectOptionalHoliday: (id: string) => api<any>(`/employee-services/optional-holiday/${id}/reject`, { method: 'POST' }),
  // Loans / Advances
  listLoansAll: () => api<any[]>('/employee-services/loans'),
  approveLoan: (id: string) => api<any>(`/employee-services/loans/${id}/approve`, { method: 'POST' }),
  rejectLoan: (id: string) => api<any>(`/employee-services/loans/${id}/reject`, { method: 'POST' }),
  closeLoan: (id: string) => api<any>(`/employee-services/loans/${id}/close`, { method: 'POST' }),
  // Salary Revisions
  listSalaryRevisionsAll: () => api<any[]>('/employee-services/salary-revisions'),
  createSalaryRevision: (data: any) =>
    api<any>('/employee-services/salary-revisions', { method: 'POST', body: JSON.stringify(data) }),
  // Tax Declarations
  listTaxDeclarationsAll: () => api<any[]>('/employee-services/tax-declarations'),
  approveTaxDeclaration: (id: string, approvedAmount?: number) =>
    api<any>(`/employee-services/tax-declarations/${id}/approve`, { method: 'POST', body: JSON.stringify({ approvedAmount }) }),
  rejectTaxDeclaration: (id: string) =>
    api<any>(`/employee-services/tax-declarations/${id}/reject`, { method: 'POST' }),
};

export const settingsApi = {
  getProfile: () => api<any>('/settings/company'),
  updateProfile: (data: any) =>
    api<any>('/settings/company', { method: 'PATCH', body: JSON.stringify(data) }),
  listRoles: () => api<any[]>('/settings/roles'),
  createRole: (data: { name: string; permissions: { module: string; action: string }[] }) =>
    api<any>('/settings/roles', { method: 'POST', body: JSON.stringify(data) }),
};

export const configApi = {
  list: () => api<any[]>('/settings/config'),
  upsert: (key: string, value: unknown) =>
    api<any>(`/settings/config/${key}`, { method: 'PUT', body: JSON.stringify({ value }) }),
};

export const billingApi = {
  getSubscription: () => api<any>('/billing/subscription'),
  listInvoices: () => api<any[]>('/billing/invoices'),
  upgradePlan: (planName: string) =>
    api<any>('/billing/upgrade', { method: 'POST', body: JSON.stringify({ planName }) }),
};

export const integrationsApi = {
  list: () => api<any[]>('/integrations'),
  connect: (data: { provider: string; config?: any }) =>
    api<any>('/integrations', { method: 'POST', body: JSON.stringify(data) }),
  disconnect: (id: string) =>
    api<any>(`/integrations/${id}/disconnect`, { method: 'POST' }),
  getConfig: (provider: string) => api<any>(`/integrations/config/${provider}`),
  saveConfig: (provider: string, data: any) =>
    api<any>(`/integrations/config/${provider}`, { method: 'POST', body: JSON.stringify(data) }),
};

export const superAdminApi = {
  listTenants: () => api<any[]>('/super-admin/tenants'),
  health: () => api<any>('/super-admin/health'),
  auditLogs: (companyId?: string) => {
    const qs = new URLSearchParams();
    if (companyId) qs.set('companyId', companyId);
    return api<any[]>(`/super-admin/audit-logs?${qs.toString()}`);
  },
  attendanceDaily: (companyId: string, date?: string) => {
    const qs = new URLSearchParams();
    qs.set('companyId', companyId);
    if (date) qs.set('date', date);
    return api<any[]>(`/super-admin/attendance/daily?${qs.toString()}`);
  },
  attendanceMonthly: (companyId: string, year?: number, month?: number) => {
    const qs = new URLSearchParams();
    qs.set('companyId', companyId);
    if (year) qs.set('year', String(year));
    if (month) qs.set('month', String(month));
    return api<any[]>(`/super-admin/attendance/monthly?${qs.toString()}`);
  },
  leaveList: (companyId: string, status?: string) => {
    const qs = new URLSearchParams();
    qs.set('companyId', companyId);
    if (status) qs.set('status', status);
    return api<any[]>(`/super-admin/leave?${qs.toString()}`);
  },
};

export const fnfApi = {
  initiate: (data: { employeeId: string; lastWorkingDay: string; noticePeriodDays?: number }) =>
    api<any>('/fnf/initiate', { method: 'POST', body: JSON.stringify(data) }),
  list: () => api<any[]>('/fnf/list'),
  get: (employeeId: string) => api<any>(`/fnf/${employeeId}`),
  approve: (id: string) => api<any>(`/fnf/${id}/approve`, { method: 'POST' }),
  updateOverrides: (id: string, data: any) =>
    api<any>(`/fnf/${id}/overrides`, { method: 'PATCH', body: JSON.stringify(data) }),
};

export const exitApi = {
  initiate: (data: { employeeId: string; resignationDate: string; lastWorkingDay: string; reason?: string }) =>
    api<any>('/exit/initiate', { method: 'POST', body: JSON.stringify(data) }),
  list: () => api<any[]>('/exit/list'),
  get: (employeeId: string) => api<any>(`/exit/${employeeId}`),
  completeChecklist: (id: string) => api<any>(`/exit/checklist/${id}/complete`, { method: 'POST' }),
  uncompleteChecklist: (id: string) => api<any>(`/exit/checklist/${id}/uncomplete`, { method: 'POST' }),
  saveInterview: (id: string, note: string) =>
    api<any>(`/exit/${id}/interview`, { method: 'POST', body: JSON.stringify({ note }) }),
  advance: (id: string, status: string) =>
    api<any>(`/exit/${id}/advance`, { method: 'POST', body: JSON.stringify({ status }) }),
};

// Enhanced attendance API
export const attendanceApiExt = {
  setGeofence: (data: { lat: number; lng: number; radius: number }) =>
    api<any>('/attendance/geofence', { method: 'POST', body: JSON.stringify(data) }),
  getGeofence: (employeeId?: string) => {
    const qs = new URLSearchParams();
    if (employeeId) qs.set('employeeId', employeeId);
    return api<any>(`/attendance/geofence?${qs.toString()}`);
  },
  getEmployeeGeofence: (employeeId: string) =>
    api<any>(`/attendance/geofence/employee/${employeeId}`),
  setEmployeeGeofence: (
    employeeId: string,
    data: { lat?: number | null; lng?: number | null; radius?: number | null; useCompanyGeofence?: boolean },
  ) =>
    api<any>(`/attendance/geofence/employee/${employeeId}`, { method: 'POST', body: JSON.stringify(data) }),
  setEmployeeGeofenceBulk: (
    data: { employeeIds: string[]; lat?: number | null; lng?: number | null; radius?: number | null; useCompanyGeofence?: boolean },
  ) =>
    api<any>('/attendance/geofence/employees/bulk', { method: 'POST', body: JSON.stringify(data) }),

  // ---- Daily work reports -------------------------------------------------
  submitDailyReport: (data: { employeeId: string; content: string; date?: string; attendanceLogId?: string }) =>
    api<any>('/attendance/daily-report', { method: 'POST', body: JSON.stringify(data) }),
  myDailyReports: (params: { from?: string; to?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return api<any[]>(`/attendance/daily-report/my?${qs.toString()}`);
  },
  listDailyReports: (params: {
    employeeId?: string;
    departmentId?: string;
    from?: string;
    to?: string;
    search?: string;
    checkoutType?: string;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.departmentId) qs.set('departmentId', params.departmentId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.search) qs.set('search', params.search);
    if (params.checkoutType) qs.set('checkoutType', params.checkoutType);
    return api<any[]>(`/attendance/daily-report?${qs.toString()}`);
  },
  getDailyReport: (id: string) => api<any>(`/attendance/daily-report/${id}`),
  resendDailyReportEmail: (id: string, cc?: string | string[]) =>
    api<any>(`/attendance/daily-report/${id}/resend-email`, {
      method: 'POST',
      body: JSON.stringify(cc !== undefined ? { cc } : {}),
    }),
  getMyMailConfig: () => api<any>('/attendance/daily-report/mail-config'),
  connectMyMail: (data: {
    provider?: 'gmail' | 'outlook' | 'zoho' | 'hostinger' | 'custom';
    email?: string;
    password?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    customCc?: string | null;
  }) =>
    api<any>('/attendance/daily-report/mail-config', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateMyCc: (customCc: string | null) =>
    api<any>('/attendance/daily-report/mail-config/cc', {
      method: 'POST',
      body: JSON.stringify({ customCc }),
    }),
  testMyMail: (to?: string) =>
    api<any>('/attendance/daily-report/mail-config/test', {
      method: 'POST',
      body: JSON.stringify(to ? { to } : {}),
    }),
  disconnectMyMail: () =>
    api<any>('/attendance/daily-report/mail-config', { method: 'DELETE' }),

  getMonthlySummary: (employeeId: string, year?: number, month?: number) => {
    const qs = new URLSearchParams();
    if (year) qs.set('year', String(year));
    if (month) qs.set('month', String(month));
    return api<any>(`/attendance/summary/${employeeId}?${qs.toString()}`);
  },
  regularize: (logId: string, note: string) =>
    api<any>(`/attendance/regularize/${logId}`, { method: 'POST', body: JSON.stringify({ note }) }),
  approveRegularization: (logId: string, status: string) =>
    api<any>(`/attendance/regularize/${logId}/approve`, { method: 'POST', body: JSON.stringify({ status }) }),
};

export interface PermissionRequest {
  id: string;
  companyId: string;
  employeeId: string;
  date: string;
  fromTime: string;
  toTime: string;
  minutes: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  rejectReason?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  createdAt: string;
  employee?: any;
  approverName?: string | null;
}

export const permissionRequestApi = {
  create: (data: { employeeId: string; date: string; fromTime: string; toTime: string; reason: string }) =>
    api<PermissionRequest>('/permission-requests', { method: 'POST', body: JSON.stringify(data) }),
  listMine: () => api<PermissionRequest[]>('/permission-requests/my'),
  listPending: () => api<PermissionRequest[]>('/permission-requests/pending'),
  list: (params: { status?: string; employeeId?: string; from?: string; to?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    return api<PermissionRequest[]>(`/permission-requests?${qs.toString()}`);
  },
  usage: (month?: string) => {
    const qs = new URLSearchParams();
    if (month) qs.set('month', month);
    return api<any>(`/permission-requests/usage?${qs.toString()}`);
  },
  cancel: (id: string) => api<PermissionRequest>(`/permission-requests/${id}/cancel`, { method: 'POST' }),
  approve: (id: string) => api<PermissionRequest>(`/permission-requests/${id}/approve`, { method: 'POST' }),
  reject: (id: string, reason: string) =>
    api<PermissionRequest>(`/permission-requests/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
};

// Enhanced payroll API
export const payrollApiExt = {
  listCycles: () => api<any[]>('/payroll/cycles'),
  lockCycle: (id: string) => api<any>(`/payroll/cycles/${id}/lock`, { method: 'POST' }),
  getPayslipDetail: (id: string) => api<any>(`/payroll/payslip/${id}`),
  taxPreview: (data: any) => api<any>('/payroll/tax-preview', { method: 'POST', body: JSON.stringify(data) }),
  runPayroll: (data: { month: number; year: number; regime?: string; employeeIds?: string[] }) =>
    api<any>('/payroll/run', { method: 'POST', body: JSON.stringify(data) }),
  
  getAttendanceSummary: (month: number, year: number) => api<any[]>(`/payroll/attendance-summary?month=${month}&year=${year}`),
  getPayouts: (month: number, year: number) => api<any[]>(`/payroll/payouts?month=${month}&year=${year}`),
  addPayout: (data: any) => api<any>('/payroll/payouts', { method: 'POST', body: JSON.stringify(data) }),
  deletePayout: (id: string) => api<any>(`/payroll/payouts/${id}`, { method: 'DELETE' }),
  getCyclePayslips: (cycleId: string) => api<any[]>(`/payroll/cycles/${cycleId}/payslips`),
  sendPayslips: (cycleId: string) => api<any>(`/payroll/cycles/${cycleId}/send-payslips`, { method: 'POST' }),
};

export const helpdeskApi = {
  list: () => api<any[]>('/helpdesk'),
  mine: () => api<any[]>('/helpdesk/mine'),
  create: (data: { subject: string; description: string; priority: string; category: string; ratings?: any }) =>
    api<any>('/helpdesk', { method: 'POST', body: JSON.stringify(data) }),
  updateStatus: (id: string, status: string) =>
    api<any>(`/helpdesk/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
};

export const performanceSetupApi = {
  list: (kind: string) => api<any[]>(`/performance-setup/${kind}`),
  create: (kind: string, data: any) =>
    api<any>(`/performance-setup/${kind}`, { method: 'POST', body: JSON.stringify(data) }),
  update: (kind: string, id: string, data: any) =>
    api<any>(`/performance-setup/${kind}/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: (kind: string, id: string) =>
    api<any>(`/performance-setup/${kind}/${id}`, { method: 'DELETE' }),
};

export const complianceSetupApi = {
  list: (kind: string) => api<any[]>(`/compliance-setup/${kind}`),
  create: (kind: string, data: any) =>
    api<any>(`/compliance-setup/${kind}`, { method: 'POST', body: JSON.stringify(data) }),
  update: (kind: string, id: string, data: any) =>
    api<any>(`/compliance-setup/${kind}/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: (kind: string, id: string) =>
    api<any>(`/compliance-setup/${kind}/${id}`, { method: 'DELETE' }),
};

export const taxSetupApi = {
  list: (kind: string) => api<any[]>(`/tax-setup/${kind}`),
  create: (kind: string, data: any) =>
    api<any>(`/tax-setup/${kind}`, { method: 'POST', body: JSON.stringify(data) }),
  update: (kind: string, id: string, data: any) =>
    api<any>(`/tax-setup/${kind}/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: (kind: string, id: string) =>
    api<any>(`/tax-setup/${kind}/${id}`, { method: 'DELETE' }),
};

export const attendancePolicyApi = {
  list: () => api<any[]>('/attendance-policy'),
  upsert: (key: string, value: string) =>
    api<any>('/attendance-policy', { method: 'POST', body: JSON.stringify({ key, value }) }),
  remove: (key: string) => api<any>(`/attendance-policy/${key}`, { method: 'DELETE' }),
};

export const orgMastersApi = {
  list: (kind: 'masters' | 'import' | 'forms') => api<any[]>(`/org-masters/${kind}`),
  create: (kind: 'masters' | 'import' | 'forms', data: any) =>
    api<any>(`/org-masters/${kind}`, { method: 'POST', body: JSON.stringify(data) }),
  update: (kind: 'masters' | 'import' | 'forms', id: string, data: any) =>
    api<any>(`/org-masters/${kind}/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  remove: (kind: 'masters' | 'import' | 'forms', id: string) =>
    api<any>(`/org-masters/${kind}/${id}`, { method: 'DELETE' }),
};

// ── Security Management (Admin / Super Admin only) ───────────────────────

export interface SecurityPolicy {
  blockEmulators: boolean;
  blockVirtualMachines: boolean;
  blockMobileClients: boolean;
  autoBlockAccounts: boolean;
  notifyAdmins: boolean;
  allowedVmHosts: string[];
}

export interface UserSessionRecord {
  id: string;
  userId: string;
  email?: string | null;
  employeeCode?: string | null;
  employeeName?: string | null;
  ipAddress?: string | null;
  macAddress?: string | null;
  platform?: string | null;
  osName?: string | null;
  osVersion?: string | null;
  arch?: string | null;
  clientType?: string | null;
  deviceId?: string | null;
  status: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface SecurityEventRecord {
  id: string;
  companyId?: string | null;
  companyName?: string | null;
  userId?: string | null;
  employeeId?: string | null;
  employeeCode?: string | null;
  employeeName?: string | null;
  eventType: string;
  severity: string;
  stage?: string | null;
  platform?: string | null;
  osName?: string | null;
  osVersion?: string | null;
  arch?: string | null;
  deviceId?: string | null;
  deviceInfo?: any;
  detectionReason?: string | null;
  ipAddress?: string | null;
  createdAt: string;
}

export interface BlockedUserRecord {
  id: string;
  email: string;
  companyId: string;
  securityBlockedAt?: string | null;
  securityBlockReason?: string | null;
  securityBlockedBy?: string | null;
  lastLoginAt?: string | null;
  employee?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    department?: { name: string } | null;
    designation?: { title: string } | null;
  } | null;
  company?: { id: string; name: string; displayName?: string | null } | null;
}

export const securityApi = {
  summary: () =>
    api<{ policy: SecurityPolicy; blockedUsers: BlockedUserRecord[]; recentEvents: SecurityEventRecord[] }>(
      '/security/summary',
    ),
  policy: () => api<SecurityPolicy>('/security/policy'),
  updatePolicy: (data: Partial<SecurityPolicy>) =>
    api<SecurityPolicy>('/security/policy', { method: 'PATCH', body: JSON.stringify(data) }),
  blockedUsers: () => api<BlockedUserRecord[]>('/security/blocked-users'),
  events: (params: {
    type?: string;
    userId?: string;
    companyId?: string;
    limit?: number;
    offset?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<SecurityEventRecord[]>(`/security/events${suffix}`);
  },
  block: (userId: string, reason: string) =>
    api<{ success: boolean; userId: string; securityEventId: string }>(
      `/security/users/${userId}/block`,
      { method: 'POST', body: JSON.stringify({ reason }) },
    ),
  unblock: (userId: string, reason: string) =>
    api<{ success: boolean; userId: string; securityEventId: string; requiresFreshLogin: boolean }>(
      `/security/users/${userId}/unblock`,
      { method: 'POST', body: JSON.stringify({ reason }) },
    ),
  sessions: (params: { limit?: number; offset?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<UserSessionRecord[]>(`/security/sessions${suffix}`);
  },
  revokeSession: (id: string) =>
    api<{ success: boolean; sessionId: string }>(`/security/sessions/${id}/revoke`, { method: 'POST' }),
  devices: () => api<any[]>('/security/devices'),
  trustDevice: (data: { deviceId: string; label?: string; userId?: string }) =>
    api<any>('/security/devices', { method: 'POST', body: JSON.stringify(data) }),
  revokeDevice: (id: string) => api<any>(`/security/devices/${id}`, { method: 'DELETE' }),
};

/** Public: used by the desktop startup gate before any login exists. */
export const securityReportApi = {
  reportDevice: (data: Record<string, unknown>) =>
    api<{ recorded: boolean; eventId: string }>('/security/device-report', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export const emailIntegrationApi = {
  getStatus: () => api<any>('/email-integration/status'),
  requestOtp: (data: { email: string; provider?: 'GMAIL' | 'MICROSOFT' }) =>
    api<{ sent: boolean; email: string; expiresAt: string; cooldownSeconds: number }>(
      '/email-integration/otp/request',
      { method: 'POST', body: JSON.stringify(data) },
    ),
  verifyOtp: (data: { email: string; otp: string }) =>
    api<{ verified: boolean; email: string; verifiedAt: string }>(
      '/email-integration/otp/verify',
      { method: 'POST', body: JSON.stringify(data) },
    ),
  connectGmail: (emailHint?: string) =>
    api<{ authorizationUrl: string; expiresAt: string }>('/email-integration/gmail/connect', {
      method: 'POST',
      body: JSON.stringify(emailHint ? { emailHint } : {}),
    }),
  connectOutlook: (emailHint?: string) =>
    api<{ authorizationUrl: string; expiresAt: string }>('/email-integration/outlook/connect', {
      method: 'POST',
      body: JSON.stringify(emailHint ? { emailHint } : {}),
    }),
  reconnect: (provider?: 'GMAIL' | 'MICROSOFT') =>
    api<{ authorizationUrl: string; expiresAt: string }>('/email-integration/reconnect', {
      method: 'POST',
      body: JSON.stringify(provider ? { provider } : {}),
    }),
  disconnect: () => api<any>('/email-integration/disconnect', { method: 'POST' }),
  sendTest: (kind: 'report' | 'leave' | 'both' = 'both') =>
    api<any>('/email-integration/test', {
      method: 'POST',
      body: JSON.stringify({ kind }),
    }),
  sendTestLeave: () => api<any>('/email-integration/test-leave', { method: 'POST' }),
  getCc: () => api<any>('/email-integration/cc'),
  updateCc: (data: { ccRecipients?: string[]; useCompanyDefaults?: boolean }) =>
    api<any>('/email-integration/cc', { method: 'PUT', body: JSON.stringify(data) }),
};

export const dailyReportsApi = {
  listMine: (page = 1, pageSize = 20) =>
    api<{ items: any[]; total: number; page: number; pageSize: number }>(
      `/daily-reports?page=${page}&pageSize=${pageSize}`,
    ),
  getDetail: (id: string) => api<any>(`/daily-reports/${id}`),
  getEmailStatus: (id: string) => api<any>(`/daily-reports/${id}/email-status`),
  retryEmail: (id: string) => api<any>(`/daily-reports/${id}/retry`, { method: 'POST' }),
};

export const adminEmailIntegrationApi = {
  getSettings: () => api<any>('/admin/email-integration/settings'),
  updateSettings: (data: Record<string, unknown>) =>
    api<any>('/admin/email-integration/settings', { method: 'PUT', body: JSON.stringify(data) }),
  updateOAuthApps: (data: Record<string, unknown>) =>
    api<any>('/admin/email-integration/oauth-apps', { method: 'PUT', body: JSON.stringify(data) }),
  listConnections: (params: { status?: string; page?: number; pageSize?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return api<{ items: any[]; total: number; page: number; pageSize: number }>(
      `/admin/email-integration/connections?${qs.toString()}`,
    );
  },
  disconnectEmployee: (employeeId: string, reason?: string) =>
    api<any>(`/admin/email-integration/connections/${employeeId}/disconnect`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  listDeliveryLogs: (
    params: { status?: string; employeeId?: string; page?: number; pageSize?: number } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.employeeId) qs.set('employeeId', params.employeeId);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return api<{ items: any[]; total: number; page: number; pageSize: number }>(
      `/admin/email-integration/delivery-logs?${qs.toString()}`,
    );
  },
  retryDeliveryLog: (id: string) =>
    api<any>(`/admin/email-integration/delivery-logs/${id}/retry`, { method: 'POST' }),
  listRequestDispatches: (
    params: { requestType?: string; status?: string; page?: number; pageSize?: number } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.requestType) qs.set('requestType', params.requestType);
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return api<{ items: any[]; total: number; page: number; pageSize: number }>(
      `/admin/email-integration/request-dispatches?${qs.toString()}`,
    );
  },
  retryRequestDispatch: (id: string) =>
    api<any>(`/admin/email-integration/request-dispatches/${id}/retry`, { method: 'POST' }),
  sendTestLeaveEmail: (employeeId?: string) =>
    api<any>('/admin/email-integration/test-leave-email', {
      method: 'POST',
      body: JSON.stringify(employeeId ? { employeeId } : {}),
    }),
  updateManagementReply: (payload: {
    fromEmail?: string;
    transportMode?: 'AUTO' | 'RESEND' | 'SMTP';
    resendApiKey?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    clearConfig?: boolean;
    applyToAllCompanies?: boolean;
  }) =>
    api<any>('/admin/email-integration/management-reply', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  sendTestReplyEmail: (payload?: { employeeId?: string; toEmail?: string }) =>
    api<any>('/admin/email-integration/test-reply-email', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
};




import { useState, useEffect, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  KeyRound,
  MoreVertical,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { employeesApi, type LoginStatus } from '../../../api/client';
import AddEmployeeModal from '../../../features/employee/AddEmployeeModal';
import CreateLoginModal from '../../../components/CreateLoginModal';
import ResetPasswordModal from '../../../components/ResetPasswordModal';
import { Modal } from '../../../components/ui/Modal';
import { Spinner } from '../../../components/ui/Spinner';
import { EmptyState } from '../../../components/ui/EmptyState';
import { NumberCounter, ExpandButton, useAnimatedSort } from '../../../components/ui/MotionPrimitives';
import { useToast } from '../../../components/ui/ToastProvider';
import { downloadHtmlDoc } from '../../../utils/htmlDoc';
import { fmtDateShort, fmtDateTime } from '../../../utils/formatDate';

type StatusTab = 'All' | 'active' | 'ex-employee';

const EXPORT_HEADERS = [
  'Employee ID',
  'Employee Name',
  'Company',
  'Branch',
  'Department',
  'Designation',
  'Joining Date',
  'Status',
];

function exportRows(items: any[]) {
  return items.map((emp) => [
    emp.employeeCode || emp.id,
    `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || '—',
    emp.company?.displayName || emp.company?.name || '—',
    emp.branch?.name || '—',
    emp.department?.name || '—',
    emp.designation?.title || '—',
    emp.joiningDate ? fmtDateShort(emp.joiningDate) : '—',
    emp.status || 'active',
  ]);
}

function exportTableHtml(headers: string[], rows: any[][]): string {
  const esc = (v: any) =>
    String(v ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string));
  const head = headers.map((h) => `<th>${esc(h)}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<table>${head ? `<thead><tr>${head}</tr></thead>` : ''}<tbody>${body}</tbody></table>`;
}

function exportToWord(items: any[], toastError: (title: string) => void) {
  if (!items || items.length === 0) {
    toastError('No employees to export.');
    return;
  }
  downloadHtmlDoc('Employees_List.doc', exportTableHtml(EXPORT_HEADERS, exportRows(items)));
}

function exportToExcel(items: any[], toastError: (title: string) => void) {
  if (!items || items.length === 0) {
    toastError('No employees to export.');
    return;
  }
  downloadHtmlDoc('Employees_List.xls', exportTableHtml(EXPORT_HEADERS, exportRows(items)), 'application/vnd.ms-excel');
}

function exportToPDF(items: any[], toastError: (title: string) => void) {
  if (!items || items.length === 0) {
    toastError('No employees to export.');
    return;
  }
  const doc = new jsPDF('l', 'mm', 'a4');
  const pageWidth = 297;
  const left = 10;
  const rowH = 7;
  const colW = (pageWidth - 20) / EXPORT_HEADERS.length;

  doc.setFillColor(18, 42, 23);
  doc.rect(0, 0, pageWidth, 12, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('WORKORA HRMS — EMPLOYEES DIRECTORY', pageWidth / 2, 7.5, { align: 'center' });
  doc.setFontSize(6);
  doc.setFont('helvetica', 'normal');
  doc.text(`${items.length} employees | Generated ${new Date().toLocaleDateString('en-IN')}`, pageWidth / 2, 10.5, {
    align: 'center',
  });

  let y = 18;
  doc.setFontSize(6);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(71, 85, 105);
  doc.setFillColor(241, 245, 249);
  EXPORT_HEADERS.forEach((h, i) => {
    doc.rect(left + i * colW, y - 3.5, colW, rowH, 'F');
    doc.text(h, left + i * colW + 1.5, y);
  });
  y += rowH;

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(30, 41, 59);
  items.forEach((emp, idx) => {
    const row = exportRows([emp])[0];
    if (y > 280) {
      doc.addPage('a4', 'l');
      y = 12;
    }
    if (idx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(left, y - 3.5, pageWidth - 20, rowH, 'F');
    }
    row.forEach((cell, i) => doc.text(String(cell).slice(0, 28), left + i * colW + 1.5, y));
    y += rowH;
  });

  doc.setFontSize(6);
  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'italic');
  doc.text('Computer-generated export from Workora HRMS.', left, 290);

  doc.save('Employees_List.pdf');
}

function formatEmpStatus(status?: string | null): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  const s = (status || 'active').toLowerCase();
  if (s === 'active') {
    return {
      label: 'Active',
      bg: 'var(--success-bg, rgba(5,150,105,0.1))',
      color: 'var(--success-text, #059669)',
      border: 'var(--success-border, rgba(5,150,105,0.22))',
    };
  }
  if (s === 'ex-employee') {
    return {
      label: 'Ex-Employee',
      bg: 'var(--warning-bg, rgba(217,119,6,0.1))',
      color: 'var(--warning-text, #D97706)',
      border: 'var(--warning-border, rgba(217,119,6,0.24))',
    };
  }
  return {
    label: s.charAt(0).toUpperCase() + s.slice(1),
    bg: 'var(--danger-bg, rgba(220,38,38,0.1))',
    color: 'var(--danger-text, #DC2626)',
    border: 'var(--danger-border, rgba(220,38,38,0.22))',
  };
}

export default function EmployeesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const pathParts = location.pathname.split('/');
  const action = pathParts.length > 2 ? pathParts[2] : 'list';

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusTab, setStatusTab] = useState<StatusTab>('All');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [loginFilter, setLoginFilter] = useState<'all' | 'active' | 'inactive' | 'none'>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [createLoginFor, setCreateLoginFor] = useState<{ id: string; name: string; email: string } | null>(null);
  const [resetPasswordFor, setResetPasswordFor] = useState<{ id: string; name: string; email: string } | null>(null);
  const [confirmDeleteEmp, setConfirmDeleteEmp] = useState<{ id: string; name: string; code: string } | null>(null);
  const [openActionMenu, setOpenActionMenu] = useState<string | null>(null);
  const [sortField, setSortField] = useState<'name' | 'department' | 'company' | 'joiningDate' | 'status' | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);

  const queryClient = useQueryClient();
  const { error: toastError, success: toastSuccess } = useToast();
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    if (action === 'add' && !isModalOpen) {
      setIsModalOpen(true);
    }
  }, [action, isModalOpen]);

  useEffect(() => {
    const handleClickOutside = () => setOpenActionMenu(null);
    if (openActionMenu) {
      document.addEventListener('click', handleClickOutside);
      return () => document.removeEventListener('click', handleClickOutside);
    }
  }, [openActionMenu]);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [search]);

  const { data, isLoading } = useQuery({
    queryKey: ['employees', debouncedSearch, page, statusTab],
    queryFn: () =>
      employeesApi.list({
        search: debouncedSearch || undefined,
        page,
        pageSize: 50,
        status: statusTab !== 'All' ? statusTab : undefined,
        includeExEmployees: statusTab === 'All',
      }),
  });

  const { data: loginStatuses } = useQuery({
    queryKey: ['login-status'],
    queryFn: () => employeesApi.loginStatus(),
  });

  const loginMap = useMemo(() => {
    if (!loginStatuses) return new Map<string, LoginStatus>();
    return new Map(loginStatuses.map((ls) => [ls.employeeId, ls]));
  }, [loginStatuses]);

  const remove = useMutation({
    mutationFn: (id: string) => employeesApi.remove(id),
    onSuccess: () => {
      toastSuccess('Employee deleted');
      setConfirmDeleteEmp(null);
      queryClient.invalidateQueries({ queryKey: ['employees'] });
      queryClient.invalidateQueries({ queryKey: ['login-status'] });
    },
    onError: (e: any) => toastError(e.message || 'Failed to delete employee'),
  });

  const toggleLogin = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => employeesApi.toggleLogin(id, active),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ['login-status'] });
      toastSuccess(vars.active ? 'Login activated' : 'Login deactivated');
    },
    onError: (e: any) => toastError(e.message || 'Failed to update login status'),
  });

  function handleModalClose() {
    setIsModalOpen(false);
    if (action === 'add') navigate('/employees');
    queryClient.invalidateQueries({ queryKey: ['employees'] });
    queryClient.invalidateQueries({ queryKey: ['login-status'] });
  }

  const departmentOptions = useMemo(() => {
    const names = new Set<string>();
    for (const emp of data?.items ?? []) {
      if (emp.department?.name) names.add(emp.department.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [data?.items]);

  const branchOptions = useMemo(() => {
    const names = new Set<string>();
    for (const emp of data?.items ?? []) {
      if (emp.branch?.name) names.add(emp.branch.name);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [data?.items]);

  const filteredEmployees = useMemo(() => {
    const items = data?.items ?? [];
    const base = items.filter((emp: any) => {
      if (departmentFilter && emp.department?.name !== departmentFilter) return false;
      if (branchFilter && emp.branch?.name !== branchFilter) return false;
      if (loginFilter !== 'all') {
        const info = loginMap.get(emp.id);
        if (loginFilter === 'none' && info?.hasLogin) return false;
        if (loginFilter === 'active' && (!info?.hasLogin || !info.isActive)) return false;
        if (loginFilter === 'inactive' && (!info?.hasLogin || info.isActive)) return false;
      }
      return true;
    });
    if (!sortField || !sortDir) return base;
    return [...base].sort((a: any, b: any) => {
      let av: string | number = '';
      let bv: string | number = '';
      if (sortField === 'name') {
        av = `${a.firstName || ''} ${a.lastName || ''}`.trim();
        bv = `${b.firstName || ''} ${b.lastName || ''}`.trim();
      } else if (sortField === 'department') {
        av = a.department?.name || '';
        bv = b.department?.name || '';
      } else if (sortField === 'company') {
        av = a.company?.displayName || a.company?.name || '';
        bv = b.company?.displayName || b.company?.name || '';
      } else if (sortField === 'joiningDate') {
        av = a.joiningDate ? new Date(a.joiningDate).getTime() : 0;
        bv = b.joiningDate ? new Date(b.joiningDate).getTime() : 0;
      } else if (sortField === 'status') {
        av = a.status || 'active';
        bv = b.status || 'active';
      }
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const cmp = String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [data?.items, departmentFilter, branchFilter, loginFilter, loginMap, sortField, sortDir]);

  const { capturePositions } = useAnimatedSort(tbodyRef, [sortField, sortDir, page, statusTab]);

  const toggleSort = (field: 'name' | 'department' | 'company' | 'joiningDate' | 'status') => {
    capturePositions();
    if (sortField !== field) {
      setSortField(field);
      setSortDir('asc');
      return;
    }
    if (sortDir === 'asc') {
      setSortDir('desc');
      return;
    }
    setSortField(null);
    setSortDir(null);
  };

  const summary = useMemo(() => {
    const items = data?.items ?? [];
    let activeCount = 0;
    let exCount = 0;
    for (const emp of items) {
      if ((emp.status || 'active').toLowerCase() === 'ex-employee') exCount++;
      else if ((emp.status || 'active').toLowerCase() === 'active') activeCount++;
    }
    const activeLogins = (loginStatuses ?? []).filter((l) => l.hasLogin && l.isActive).length;
    return {
      totalInView: data?.total ?? items.length,
      activeCount,
      exCount,
      activeLogins,
    };
  }, [data?.items, data?.total, loginStatuses]);

  const hasFilters = Boolean(search.trim() || statusTab !== 'All' || departmentFilter || branchFilter || loginFilter !== 'all');
  const totalPages = Math.max(1, data?.totalPages ?? 1);

  const resetAllFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatusTab('All');
    setDepartmentFilter('');
    setBranchFilter('');
    setLoginFilter('all');
    setPage(1);
  };

  return (
    <div className="page-container max-w-[1600px] space-y-5">
      {isModalOpen && (
        <Modal open={isModalOpen} onClose={handleModalClose} title="Add New Employee" size="lg">
          <AddEmployeeModal onClose={handleModalClose} />
        </Modal>
      )}

      {createLoginFor && (
        <Modal open={!!createLoginFor} onClose={() => setCreateLoginFor(null)} title="Create Employee Login">
          <CreateLoginModal
            employeeId={createLoginFor.id}
            employeeName={createLoginFor.name}
            employeeEmail={createLoginFor.email}
            onClose={() => setCreateLoginFor(null)}
          />
        </Modal>
      )}

      {resetPasswordFor && (
        <Modal open={!!resetPasswordFor} onClose={() => setResetPasswordFor(null)} title="Reset Password">
          <ResetPasswordModal
            employeeId={resetPasswordFor.id}
            employeeName={resetPasswordFor.name}
            employeeEmail={resetPasswordFor.email}
            onClose={() => setResetPasswordFor(null)}
          />
        </Modal>
      )}

      {confirmDeleteEmp && (
        <Modal open={!!confirmDeleteEmp} onClose={() => setConfirmDeleteEmp(null)} title="Delete Employee">
          <div className="space-y-4 text-xs">
            <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Are you sure you want to permanently delete{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {confirmDeleteEmp.name} ({confirmDeleteEmp.code})
              </strong>
              ? This removes their profile, attendance logs, and linked login account.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteEmp(null)}
                className="px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                style={{
                  background: 'var(--surface-alt)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={remove.isPending}
                onClick={() => remove.mutate(confirmDeleteEmp.id)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer text-white disabled:opacity-50"
                style={{ background: 'var(--danger, #DC2626)' }}
              >
                {remove.isPending ? 'Deleting…' : 'Delete Employee'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {(action === 'list' || action === 'add') && (
        <>
          {/* Header & KPI Card */}
          <div
            className="rounded-2xl border p-5 sm:p-6 shadow-sm"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4 min-w-0">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border"
                  style={{
                    background: 'var(--surface-alt)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--action-primary)',
                  }}
                >
                  <Users size={22} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                    All Employees
                  </h1>
                  <p className="text-xs sm:text-sm mt-1 opacity-80" style={{ color: 'var(--text-secondary)' }}>
                    Manage staff profiles, login access, and ex-employee records across your organization.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-opacity hover:opacity-90"
                  style={{
                    background: 'var(--action-primary)',
                    color: 'var(--action-primary-text)',
                  }}
                >
                  <UserPlus size={14} aria-hidden="true" />
                  Add Employee
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/employees/import')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors hover:opacity-90"
                  style={{
                    background: 'var(--surface-alt)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Upload size={14} aria-hidden="true" />
                  Import
                </button>

                <div
                  className="flex items-center gap-1 pl-2 ml-1 border-l"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <button
                    type="button"
                    title="Export to Word"
                    aria-label="Export to Word"
                    onClick={() => exportToWord(filteredEmployees, toastError)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-85"
                    style={{
                      background: 'var(--info-bg, rgba(37,99,235,0.1))',
                      borderColor: 'var(--info-border, rgba(37,99,235,0.22))',
                      color: 'var(--info-text, #2563EB)',
                    }}
                  >
                    <FileText size={13} aria-hidden="true" />
                    <span className="hidden sm:inline">Word</span>
                  </button>
                  <button
                    type="button"
                    title="Export to Excel"
                    aria-label="Export to Excel"
                    onClick={() => exportToExcel(filteredEmployees, toastError)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-85"
                    style={{
                      background: 'var(--success-bg, rgba(5,150,105,0.1))',
                      borderColor: 'var(--success-border, rgba(5,150,105,0.22))',
                      color: 'var(--success-text, #059669)',
                    }}
                  >
                    <FileSpreadsheet size={13} aria-hidden="true" />
                    <span className="hidden sm:inline">Excel</span>
                  </button>
                  <button
                    type="button"
                    title="Export to PDF"
                    aria-label="Export to PDF"
                    onClick={() => exportToPDF(filteredEmployees, toastError)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-85"
                    style={{
                      background: 'var(--danger-bg, rgba(220,38,38,0.1))',
                      borderColor: 'var(--danger-border, rgba(220,38,38,0.22))',
                      color: 'var(--danger-text, #DC2626)',
                    }}
                  >
                    <Download size={13} aria-hidden="true" />
                    <span className="hidden sm:inline">PDF</span>
                  </button>
                </div>
              </div>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t" style={{ borderColor: 'var(--border)' }}>
              <button
                type="button"
                onClick={() => {
                  setStatusTab('All');
                  setPage(1);
                }}
                className="text-left rounded-xl px-3.5 py-2.5 border cursor-pointer transition-all"
                style={{
                  background: statusTab === 'All' ? 'rgba(16,185,129,0.10)' : 'var(--surface-alt)',
                  borderColor: statusTab === 'All' ? 'rgba(16,185,129,0.35)' : 'var(--border)',
                  boxShadow: statusTab === 'All' ? 'inset 3px 0 0 #059669' : undefined,
                }}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
                  Total Employees
                </div>
                <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  <NumberCounter value={summary.totalInView} />
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStatusTab('active');
                  setPage(1);
                }}
                className="text-left rounded-xl px-3.5 py-2.5 border cursor-pointer transition-all"
                style={{
                  background: statusTab === 'active' ? 'rgba(14,165,233,0.10)' : 'var(--surface-alt)',
                  borderColor: statusTab === 'active' ? 'rgba(14,165,233,0.35)' : 'var(--border)',
                  boxShadow: statusTab === 'active' ? 'inset 3px 0 0 #0284C7' : undefined,
                }}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
                  Active Staff
                </div>
                <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: 'var(--success-text, #059669)' }}>
                  {statusTab === 'All' ? (
                    <NumberCounter value={summary.activeCount} />
                  ) : statusTab === 'active' ? (
                    <NumberCounter value={summary.totalInView} />
                  ) : (
                    '—'
                  )}
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStatusTab('ex-employee');
                  setPage(1);
                }}
                className="text-left rounded-xl px-3.5 py-2.5 border cursor-pointer transition-all"
                style={{
                  background: statusTab === 'ex-employee' ? 'rgba(245,158,11,0.12)' : 'var(--surface-alt)',
                  borderColor: statusTab === 'ex-employee' ? 'rgba(245,158,11,0.38)' : 'var(--border)',
                  boxShadow: statusTab === 'ex-employee' ? 'inset 3px 0 0 #D97706' : undefined,
                }}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
                  Ex-Employees
                </div>
                <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: 'var(--warning-text, #D97706)' }}>
                  {statusTab === 'All' ? (
                    <NumberCounter value={summary.exCount} />
                  ) : statusTab === 'ex-employee' ? (
                    <NumberCounter value={summary.totalInView} />
                  ) : (
                    '—'
                  )}
                </div>
              </button>

              <div
                className="rounded-xl px-3.5 py-2.5 border"
                style={{
                  background: 'rgba(139,92,246,0.08)',
                  borderColor: 'rgba(139,92,246,0.22)',
                }}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
                  Active Logins
                </div>
                <div className="text-lg font-bold mt-0.5 tabular-nums" style={{ color: '#7C3AED' }}>
                  <NumberCounter value={summary.activeLogins} />
                </div>
              </div>
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div
            className="rounded-2xl border p-3.5 shadow-sm space-y-3"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div role="tablist" aria-label="Filter employees by employment status" className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { key: 'All', label: 'All Employees' },
                    { key: 'active', label: 'Active' },
                    { key: 'ex-employee', label: 'Ex-Employees' },
                  ] as const
                ).map((t) => {
                  const active = statusTab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setStatusTab(t.key);
                        setPage(1);
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors border"
                      style={{
                        background: active ? 'var(--action-primary)' : 'transparent',
                        color: active ? 'var(--action-primary-text)' : 'var(--text-secondary)',
                        borderColor: active ? 'transparent' : 'var(--border)',
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <div className="relative flex-1 sm:w-72">
                  <Search
                    size={14}
                    aria-hidden="true"
                    className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none"
                    style={{ color: 'var(--text-secondary)' }}
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, code, or email…"
                    aria-label="Search employees"
                    className="w-full pl-8 pr-8 py-1.5 rounded-xl border text-xs focus:outline-none"
                    style={{
                      background: 'var(--surface-alt)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-70 hover:opacity-100 cursor-pointer"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <ExpandButton
                  expanded={showFilters}
                  onClick={() => setShowFilters((s) => !s)}
                  labelCollapsed="Filters"
                  labelExpanded="Hide Filters"
                  tone="sky"
                />

                {hasFilters && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer hover:underline"
                    style={{ color: 'var(--action-primary)' }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="expandable-grid" data-expanded={showFilters ? 'true' : 'false'}>
              <div className="expandable-inner">
                <div
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t"
                  style={{ borderColor: 'var(--border)' }}
                >
                <label className="space-y-1 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  <span>Department</span>
                  <select
                    value={departmentFilter}
                    onChange={(e) => setDepartmentFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border text-xs font-medium focus:outline-none"
                    style={{
                      background: 'var(--surface-alt)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="">All Departments</option>
                    {departmentOptions.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  <span>Branch</span>
                  <select
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl border text-xs font-medium focus:outline-none"
                    style={{
                      background: 'var(--surface-alt)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="">All Branches</option>
                    {branchOptions.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  <span>Login Account</span>
                  <select
                    value={loginFilter}
                    onChange={(e) => setLoginFilter(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 rounded-xl border text-xs font-medium focus:outline-none"
                    style={{
                      background: 'var(--surface-alt)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="all">All Logins</option>
                    <option value="active">Login Active</option>
                    <option value="inactive">Login Inactive</option>
                    <option value="none">No Account</option>
                  </select>
                </label>
                </div>
              </div>
            </div>
          </div>

          {/* Employees Table Card */}
          <div
            className="rounded-2xl border shadow-sm overflow-hidden"
            style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
          >
            {isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3">
                <Spinner size="md" />
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Loading employees directory…
                </span>
              </div>
            ) : filteredEmployees.length === 0 ? (
              <EmptyState
                icon={UserMinus}
                title="No employees found"
                description={
                  hasFilters
                    ? 'No employee records match your current search or filter criteria.'
                    : 'Add your first employee or import staff from a spreadsheet.'
                }
                action={
                  hasFilters ? (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                      style={{
                        background: 'var(--surface-alt)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Reset filters
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr
                        className="border-b text-[11px] font-bold uppercase tracking-wider"
                        style={{
                          background: 'var(--surface-alt)',
                          borderColor: 'var(--border)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {(
                          [
                            { key: 'name', label: 'Employee', cls: 'py-3 px-4' },
                            { key: 'department', label: 'Department & Role', cls: 'py-3 px-3' },
                            { key: 'company', label: 'Company / Branch', cls: 'py-3 px-3' },
                            { key: 'joiningDate', label: 'Joining Date', cls: 'py-3 px-3' },
                            { key: 'status', label: 'Employment', cls: 'py-3 px-3' },
                          ] as const
                        ).map((col) => {
                          const active = sortField === col.key;
                          return (
                            <th key={col.key} className={col.cls}>
                              <button
                                type="button"
                                onClick={() => toggleSort(col.key)}
                                className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider cursor-pointer select-none hover:opacity-80"
                                style={{ color: active ? 'var(--action-primary)' : 'inherit' }}
                              >
                                <span>{col.label}</span>
                                <span
                                  className="inline-flex items-center justify-center w-4 h-4 rounded transition-colors"
                                  style={
                                    active
                                      ? { background: 'var(--action-primary)', color: 'var(--action-primary-text)' }
                                      : undefined
                                  }
                                >
                                  {active ? (
                                    sortDir === 'asc' ? (
                                      <ArrowUp size={11} aria-hidden="true" />
                                    ) : (
                                      <ArrowDown size={11} aria-hidden="true" />
                                    )
                                  ) : (
                                    <ArrowUpDown size={11} className="opacity-40" aria-hidden="true" />
                                  )}
                                </span>
                              </button>
                            </th>
                          );
                        })}
                        <th className="py-3 px-3">Login Status</th>
                        <th className="py-3 px-3">Last Login</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>

                    <tbody ref={tbodyRef} className="divide-y divide-[var(--border)]">
                      {filteredEmployees.map((emp: any) => {
                        const empCodeText = emp.employeeCode || '—';
                        const empNameText = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || '—';
                        const loginInfo = loginMap.get(emp.id);
                        const statusMeta = formatEmpStatus(emp.status);
                        const isEx = (emp.status || '').toLowerCase() === 'ex-employee';

                        return (
                          <tr
                            key={emp.id}
                            data-flip-id={emp.id}
                            className="group transition-colors hover:bg-[var(--surface-hover)]"
                          >
                            {/* Employee + Avatar + Code */}
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3 min-w-[200px]">
                                {emp.photoUrl ? (
                                  <img
                                    src={emp.photoUrl}
                                    alt={empNameText}
                                    className="w-9 h-9 rounded-full object-cover border shrink-0"
                                    style={{ borderColor: 'var(--border)' }}
                                  />
                                ) : (
                                  <div
                                    className="w-9 h-9 rounded-full font-bold text-xs flex items-center justify-center shrink-0 uppercase border"
                                    style={{
                                      background: 'var(--surface-alt)',
                                      borderColor: 'var(--border-strong)',
                                      color: 'var(--action-primary)',
                                    }}
                                  >
                                    {(emp.firstName?.[0] || '') + (emp.lastName?.[0] || '') || 'E'}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <Link
                                    to={`/employees/${emp.id}`}
                                    className="font-semibold hover:underline flex items-center gap-1 truncate"
                                    style={{ color: 'var(--text-primary)' }}
                                  >
                                    <span className="truncate">{empNameText}</span>
                                    <ExternalLink
                                      size={11}
                                      aria-hidden="true"
                                      className="opacity-0 group-hover:opacity-70 shrink-0"
                                    />
                                  </Link>
                                  <div className="flex items-center gap-1.5 text-[11px] opacity-75 truncate" style={{ color: 'var(--text-secondary)' }}>
                                    <span className="font-mono font-semibold">{empCodeText}</span>
                                    {emp.email && (
                                      <>
                                        <span>·</span>
                                        <span className="truncate">{emp.email}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* Department & Designation */}
                            <td className="py-3 px-3 min-w-[160px]">
                              <div className="font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                                {emp.department?.name || '—'}
                              </div>
                              <div className="text-[11px] opacity-75 truncate" style={{ color: 'var(--text-secondary)' }}>
                                {emp.designation?.title || '—'}
                              </div>
                            </td>

                            {/* Company & Branch */}
                            <td className="py-3 px-3 min-w-[150px]">
                              <div className="flex items-center gap-1 font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                                <Building2 size={12} aria-hidden="true" className="opacity-60 shrink-0" />
                                <span className="truncate">{emp.company?.displayName || emp.company?.name || '—'}</span>
                              </div>
                              <div className="text-[11px] opacity-75 truncate pl-4" style={{ color: 'var(--text-secondary)' }}>
                                {emp.branch?.name || '—'}
                              </div>
                            </td>

                            {/* Joining Date */}
                            <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                              {emp.joiningDate ? fmtDateShort(emp.joiningDate) : '—'}
                            </td>

                            {/* Employment Status */}
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border"
                                style={{
                                  background: statusMeta.bg,
                                  color: statusMeta.color,
                                  borderColor: statusMeta.border,
                                }}
                              >
                                {statusMeta.label}
                              </span>
                            </td>

                            {/* Login Status */}
                            <td className="py-3 px-3 whitespace-nowrap">
                              {loginInfo?.hasLogin ? (
                                <span
                                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border"
                                  style={
                                    loginInfo.isActive
                                      ? {
                                          background: 'var(--success-bg, rgba(5,150,105,0.1))',
                                          color: 'var(--success-text, #059669)',
                                          borderColor: 'var(--success-border, rgba(5,150,105,0.22))',
                                        }
                                      : {
                                          background: 'var(--danger-bg, rgba(220,38,38,0.1))',
                                          color: 'var(--danger-text, #DC2626)',
                                          borderColor: 'var(--danger-border, rgba(220,38,38,0.22))',
                                        }
                                  }
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{
                                      background: loginInfo.isActive
                                        ? 'var(--success, #059669)'
                                        : 'var(--danger, #DC2626)',
                                    }}
                                  />
                                  {loginInfo.isActive ? 'Active' : 'Inactive'}
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border"
                                  style={{
                                    background: 'var(--surface-alt)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text-secondary)',
                                  }}
                                >
                                  No Account
                                </span>
                              )}
                            </td>

                            {/* Last Login */}
                            <td className="py-3 px-3 whitespace-nowrap text-[11px] opacity-80" style={{ color: 'var(--text-secondary)' }}>
                              {loginInfo?.lastLoginAt ? fmtDateTime(loginInfo.lastLoginAt) : '—'}
                            </td>

                            {/* Actions */}
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1 relative">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenActionMenu(openActionMenu === emp.id ? null : emp.id);
                                  }}
                                  aria-label={`Manage login for ${empNameText}`}
                                  title="Login & account actions"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors hover:opacity-85"
                                  style={{
                                    background: 'var(--surface-alt)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text-primary)',
                                  }}
                                >
                                  <KeyRound size={12} aria-hidden="true" />
                                  <span className="hidden xl:inline">Account</span>
                                  <MoreVertical size={12} aria-hidden="true" className="opacity-60" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDeleteEmp({ id: emp.id, name: empNameText, code: empCodeText })
                                  }
                                  disabled={remove.isPending}
                                  aria-label={`Delete ${empNameText}`}
                                  title="Delete employee"
                                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border cursor-pointer transition-colors hover:opacity-85 disabled:opacity-30"
                                  style={{
                                    background: 'var(--danger-bg, rgba(220,38,38,0.08))',
                                    borderColor: 'var(--danger-border, rgba(220,38,38,0.2))',
                                    color: 'var(--danger-text, #DC2626)',
                                  }}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>

                                {openActionMenu === emp.id && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="absolute right-0 top-10 z-50 rounded-xl border shadow-lg py-1.5 min-w-[180px] text-left"
                                    style={{
                                      background: 'var(--surface-elevated, var(--surface))',
                                      borderColor: 'var(--border-strong)',
                                    }}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenActionMenu(null);
                                        navigate(`/employees/${emp.id}`);
                                      }}
                                      className="w-full text-left px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                                      style={{ color: 'var(--text-primary)' }}
                                    >
                                      <ExternalLink size={13} aria-hidden="true" className="opacity-70" />
                                      View Profile
                                    </button>

                                    {!loginInfo?.hasLogin ? (
                                      <button
                                        type="button"
                                        disabled={isEx}
                                        onClick={() => {
                                          setOpenActionMenu(null);
                                          setCreateLoginFor({ id: emp.id, name: empNameText, email: emp.email || '' });
                                        }}
                                        className="w-full text-left px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                        style={{ color: 'var(--text-primary)' }}
                                      >
                                        <KeyRound size={13} aria-hidden="true" style={{ color: 'var(--info-text, #2563EB)' }} />
                                        Create Login
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenActionMenu(null);
                                            setResetPasswordFor({
                                              id: emp.id,
                                              name: empNameText,
                                              email: loginInfo.loginEmail || emp.email || '',
                                            });
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                                          style={{ color: 'var(--text-primary)' }}
                                        >
                                          <RotateCcw size={13} aria-hidden="true" style={{ color: 'var(--warning-text, #D97706)' }} />
                                          Reset Password
                                        </button>

                                        {loginInfo.isActive ? (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenActionMenu(null);
                                              toggleLogin.mutate({ id: emp.id, active: false });
                                            }}
                                            className="w-full text-left px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer"
                                            style={{ color: 'var(--danger-text, #DC2626)' }}
                                          >
                                            <UserX size={13} aria-hidden="true" />
                                            Deactivate Login
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled={isEx}
                                            title={isEx ? 'Restore employee status to active first' : undefined}
                                            onClick={() => {
                                              setOpenActionMenu(null);
                                              toggleLogin.mutate({ id: emp.id, active: true });
                                            }}
                                            className="w-full text-left px-3 py-2 text-xs font-medium hover:bg-[var(--surface-hover)] flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                            style={{ color: 'var(--success-text, #059669)' }}
                                          >
                                            <UserCheck size={13} aria-hidden="true" />
                                            Activate Login
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Footer */}
                <div
                  className="flex flex-col sm:flex-row justify-between items-center gap-3 px-4 py-3 border-t text-xs"
                  style={{
                    background: 'var(--surface-alt)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <div>
                    Showing <strong style={{ color: 'var(--text-primary)' }}>{filteredEmployees.length}</strong> of{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>{data?.total ?? filteredEmployees.length}</strong>{' '}
                    employees · Page {page} of {totalPages}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--surface-hover)]"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <ChevronLeft size={13} aria-hidden="true" />
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--surface-hover)]"
                      style={{
                        background: 'var(--surface)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Next
                      <ChevronRight size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

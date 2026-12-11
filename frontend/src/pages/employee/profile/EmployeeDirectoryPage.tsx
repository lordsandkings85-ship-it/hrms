import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Users, Search, Grid, List, Mail, Phone, MapPin, Building2,
  ChevronRight, Briefcase, UserCircle, ArrowLeft
} from 'lucide-react';
import { employeesApi } from '../../../api/client';
import { PageHeader } from '../../../components/ui/PageHeader';
import { Spinner } from '../../../components/ui/Spinner';

type ViewMode = 'grid' | 'list';

export default function EmployeeDirectoryPage() {
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [searchTerm, setSearchTerm] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [selectedEmp, setSelectedEmp] = useState<any>(null);

  const { data: employees, isLoading } = useQuery({
    queryKey: ['employee-directory'],
    queryFn: () => employeesApi.list({ pageSize: 100 }),
  });

  const empList: any[] = Array.isArray(employees) ? employees : (employees as any)?.items ?? [];

  const departments = Array.from(new Set(empList.map((e) => e.department?.name).filter(Boolean)));

  const filtered = empList.filter((e) => {
    const fullName = `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase();
    const code = String(e.employeeCode || e.employeeId || '').toLowerCase();
    const q = searchTerm.toLowerCase();
    const matchSearch =
      !q ||
      fullName.includes(q) ||
      code.includes(q) ||
      String(e.designation?.title || '').toLowerCase().includes(q) ||
      String(e.email || '').toLowerCase().includes(q);
    const matchDept = deptFilter === 'all' || e.department?.name === deptFilter;
    return matchSearch && matchDept;
  });

  function getInitials(e: any) {
    return `${e.firstName?.[0] ?? ''}${e.lastName?.[0] ?? ''}`.toUpperCase() || 'E';
  }

  if (selectedEmp) {
    const managerText = selectedEmp.manager
      ? `${selectedEmp.manager.firstName} ${selectedEmp.manager.lastName}`
      : selectedEmp.reportingManager || '—';

    return (
      <div className="page-container max-w-3xl space-y-5">
        <button
          type="button"
          onClick={() => setSelectedEmp(null)}
          className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer hover:underline"
          style={{ color: 'var(--action-primary)' }}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Directory
        </button>

        <div
          className="rounded-2xl border overflow-hidden shadow-sm"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div
            className="h-24 relative"
            style={{ background: 'var(--surface-alt)', borderBottom: '1px solid var(--border)' }}
          />
          <div className="px-6 pb-6">
            <div className="flex flex-col sm:flex-row sm:items-end gap-4 -mt-12 mb-6">
              {selectedEmp.photoUrl ? (
                <img
                  src={selectedEmp.photoUrl}
                  alt={`${selectedEmp.firstName} ${selectedEmp.lastName}`}
                  className="w-24 h-24 rounded-2xl object-cover shadow-md border-4 shrink-0"
                  style={{ borderColor: 'var(--surface)' }}
                />
              ) : (
                <div
                  className="w-24 h-24 rounded-2xl flex items-center justify-center text-2xl font-black shadow-md border-4 shrink-0"
                  style={{
                    background: 'var(--action-primary)',
                    color: 'var(--action-primary-text)',
                    borderColor: 'var(--surface)',
                  }}
                >
                  {getInitials(selectedEmp)}
                </div>
              )}
              <div className="pb-1">
                <h2 className="text-xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                  {selectedEmp.firstName} {selectedEmp.lastName}
                </h2>
                <p className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {selectedEmp.designation?.title || 'Employee'}
                  {selectedEmp.department?.name ? ` · ${selectedEmp.department.name}` : ''}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                { icon: Building2, label: 'Department', value: selectedEmp.department?.name || '—' },
                { icon: Briefcase, label: 'Employee Code', value: selectedEmp.employeeCode || selectedEmp.employeeId || '—' },
                { icon: Mail, label: 'Official Email', value: selectedEmp.email || '—' },
                { icon: Phone, label: 'Phone', value: selectedEmp.contactInfo?.currentMobileNo || selectedEmp.phone || '—' },
                { icon: MapPin, label: 'Location', value: selectedEmp.branch?.name || selectedEmp.location || '—' },
                { icon: UserCircle, label: 'Reports To', value: managerText },
              ].map(({ icon: Icon, label, value }) => (
                <div
                  key={label}
                  className="flex items-start gap-3 p-3.5 rounded-xl border"
                  style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                >
                  <Icon size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--action-primary)' }} aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
                      {label}
                    </div>
                    <div className="text-sm font-semibold mt-0.5 break-all" style={{ color: 'var(--text-primary)' }}>
                      {value}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container max-w-7xl space-y-6">
      <PageHeader
        title="Employee Directory"
        subtitle={`${filtered.length} of ${empList.length} active employees`}
        icon={Users}
      />

      <div
        className="flex flex-wrap items-center gap-3 p-3.5 rounded-2xl border"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="relative flex-1 min-w-52">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60 pointer-events-none"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by name, code, designation, or email…"
            className="w-full pl-9 pr-4 py-2 rounded-xl border text-sm focus:outline-none"
            style={{
              background: 'var(--surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border text-sm focus:outline-none"
          style={{
            background: 'var(--surface-alt)',
            borderColor: 'var(--border)',
            color: 'var(--text-primary)',
          }}
        >
          <option value="all">All Departments</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <div
          className="flex gap-1 p-1 rounded-xl border"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
        >
          {(
            [
              ['grid', Grid],
              ['list', List],
            ] as const
          ).map(([mode, Icon]) => {
            const active = viewMode === mode;
            return (
              <button
                key={mode}
                type="button"
                aria-label={`${mode} view`}
                onClick={() => setViewMode(mode)}
                className="p-1.5 rounded-lg transition-all cursor-pointer"
                style={{
                  background: active ? 'var(--action-primary)' : 'transparent',
                  color: active ? 'var(--action-primary-text)' : 'var(--text-secondary)',
                }}
              >
                <Icon size={16} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center h-44 gap-3 rounded-2xl border border-dashed"
          style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
        >
          <Users size={32} className="opacity-30" aria-hidden="true" />
          <p className="text-sm font-medium">No employees found</p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {filtered.map((emp) => (
            <button
              key={emp.id}
              type="button"
              onClick={() => setSelectedEmp(emp)}
              className="flex flex-col items-center gap-3 p-5 rounded-2xl border transition-all group text-center cursor-pointer hover:shadow-md"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              {emp.photoUrl ? (
                <img
                  src={emp.photoUrl}
                  alt={`${emp.firstName} ${emp.lastName}`}
                  className="w-16 h-16 rounded-2xl object-cover shadow-sm group-hover:scale-105 transition-transform shrink-0"
                />
              ) : (
                <div
                  className="w-16 h-16 rounded-2xl flex items-center justify-center text-lg font-black shadow-sm group-hover:scale-105 transition-transform shrink-0"
                  style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
                >
                  {getInitials(emp)}
                </div>
              )}
              <div className="min-w-0 w-full">
                <div className="font-bold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                  {emp.firstName} {emp.lastName}
                </div>
                <div className="text-xs truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {emp.designation?.title || 'Employee'}
                </div>
                <div className="flex items-center justify-center gap-1.5 mt-2">
                  {emp.employeeCode && (
                    <span
                      className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border"
                      style={{
                        background: 'var(--surface-alt)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {emp.employeeCode}
                    </span>
                  )}
                  {emp.department?.name && (
                    <span
                      className="text-[10px] font-semibold px-2 py-0.5 rounded-md"
                      style={{ background: 'var(--surface-alt)', color: 'var(--action-primary)' }}
                    >
                      {emp.department.name}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((emp) => (
            <button
              key={emp.id}
              type="button"
              onClick={() => setSelectedEmp(emp)}
              className="w-full flex items-center gap-4 px-4 py-3 rounded-2xl border transition-all text-left group cursor-pointer hover:shadow-sm"
              style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
            >
              {emp.photoUrl ? (
                <img
                  src={emp.photoUrl}
                  alt={`${emp.firstName} ${emp.lastName}`}
                  className="w-11 h-11 rounded-xl object-cover shrink-0"
                />
              ) : (
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-sm font-black shrink-0"
                  style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
                >
                  {getInitials(emp)}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                  {emp.firstName} {emp.lastName}
                </div>
                <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {emp.designation?.title || 'Employee'} · {emp.department?.name || 'General'}
                </div>
              </div>
              <div className="text-xs font-mono font-semibold hidden sm:block" style={{ color: 'var(--text-secondary)' }}>
                {emp.employeeCode || emp.employeeId || '—'}
              </div>
              <ChevronRight size={16} className="shrink-0 opacity-60 group-hover:opacity-100" style={{ color: 'var(--text-primary)' }} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

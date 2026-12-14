import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  User, Briefcase, Mail, Phone, Calendar, ShieldCheck,
  MapPin, Landmark, Users, Award, FileText, Building2,
  Edit3, Clock, GraduationCap, BadgeCheck, CheckCircle2, X
} from 'lucide-react';
import { employeesApi } from '../../../api/client';
import { useAuthStore } from '../../../store/useAuthStore';
import { Spinner } from '../../../components/ui/Spinner';
import { useToast } from '../../../components/ui/ToastProvider';
import { getServerNow } from '../../../utils/serverTime';
import { fmt24To12, fmtDateShort } from '../../../utils/formatDate';
import { EditProfileModal } from '../../../features/employee/EditProfileModal';
import { PersonalMailCard } from '../../../components/attendance/PersonalMailCard';
import {
  DirectionalSlideContainer,
  ExpandableCard,
  NumberCounter,
} from '../../../components/ui/MotionPrimitives';

type ProfileTab = 'overview' | 'personal' | 'contact' | 'mail' | 'statutory' | 'career';

function InfoField({
  label,
  value,
  mono = false,
  highlight = false,
  className = '',
}: {
  label: string;
  value?: string | number | null;
  mono?: boolean;
  highlight?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border px-3.5 py-2.5 ${className}`}
      style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
    >
      <div className="text-[10px] font-bold uppercase tracking-wider opacity-70" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </div>
      <div
        className={`mt-1 text-sm font-semibold break-words ${mono ? 'font-mono' : ''}`}
        style={{ color: highlight ? 'var(--action-primary)' : 'var(--text-primary)' }}
      >
        {value !== undefined && value !== null && String(value).trim() !== '' ? value : '—'}
      </div>
    </div>
  );
}

const TAB_TONES: Record<ProfileTab, { activeBg: string; activeBorder: string; activeText: string }> = {
  overview: { activeBg: '#059669', activeBorder: '#059669', activeText: '#FFFFFF' },
  personal: { activeBg: '#0284C7', activeBorder: '#0284C7', activeText: '#FFFFFF' },
  contact: { activeBg: '#7C3AED', activeBorder: '#7C3AED', activeText: '#FFFFFF' },
  mail: { activeBg: '#0D9488', activeBorder: '#0D9488', activeText: '#FFFFFF' },
  statutory: { activeBg: '#D97706', activeBorder: '#D97706', activeText: '#FFFFFF' },
  career: { activeBg: '#E11D48', activeBorder: '#E11D48', activeText: '#FFFFFF' },
};

export default function MyProfilePage() {
  const { user } = useAuthStore();
  const empId = user?.employee?.id;
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const queryClient = useQueryClient();
  const { success: toastSuccess, error: toastError } = useToast();
  const [isEditCompliance, setIsEditCompliance] = useState(false);
  const [complianceDraft, setComplianceDraft] = useState<{
    uan: string;
    pfNumber: string;
    esic: string;
    pan: string;
    aadhaar: string;
  }>({ uan: '', pfNumber: '', esic: '', pan: '', aadhaar: '' });

  const complianceMutation = useMutation({
    mutationFn: () =>
      employeesApi.updateMyCompliance({
        uan: complianceDraft.uan,
        pfNumber: complianceDraft.pfNumber,
        esic: complianceDraft.esic,
        pan: complianceDraft.pan,
        aadhaar: complianceDraft.aadhaar,
      }),
    onSuccess: () => {
      toastSuccess('Compliance details saved');
      setIsEditCompliance(false);
      queryClient.invalidateQueries({ queryKey: ['my-profile', empId] });
    },
    onError: (e: any) => toastError(e.message || 'Failed to save compliance details'),
  });

  const startEditCompliance = () => {
    setComplianceDraft({
      uan: emp?.uan || emp?.adminInfo?.uan || '',
      pfNumber: emp?.pfNumber || emp?.adminInfo?.pfNo || '',
      esic: emp?.esic || emp?.adminInfo?.esiNo || '',
      pan: emp?.pan || '',
      aadhaar: emp?.aadhaar || '',
    });
    setIsEditCompliance(true);
  };

  const { data: emp, isLoading } = useQuery({
    queryKey: ['my-profile', empId],
    queryFn: () => employeesApi.get(empId!),
    enabled: !!empId,
  });

  if (isLoading) {
    return (
      <div className="page-container flex flex-col items-center justify-center h-72 gap-3">
        <Spinner size="lg" />
        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          Loading your employee profile…
        </span>
      </div>
    );
  }

  if (!emp) {
    return (
      <div className="page-container max-w-4xl">
        <div
          className="rounded-2xl border p-6 text-sm font-medium"
          style={{
            background: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger-text)',
          }}
        >
          Profile data not found. Please contact HR or support.
        </div>
      </div>
    );
  }

  const empAny = emp as any;
  const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
  const initials = `${emp.firstName?.[0] || ''}${emp.lastName?.[0] || ''}`.toUpperCase() || 'U';
  const managerName = emp.manager
    ? `${emp.manager.firstName} ${emp.manager.lastName}`
    : empAny.reportingManager || '—';
  const companyName = emp.company?.displayName || emp.company?.name || '';

  const formatAddress = (addr: any) => {
    if (!addr) return '—';
    const parts = [
      addr.address,
      addr.village,
      addr.taluka,
      addr.city,
      addr.district,
      addr.state,
      addr.country,
      addr.postCode,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : '—';
  };

  const currentAddress = emp.contactInfo
    ? {
        address: emp.contactInfo.currentAddress,
        village: emp.contactInfo.currentVillage,
        taluka: emp.contactInfo.currentTaluka,
        city: emp.contactInfo.currentCity,
        district: emp.contactInfo.currentDistrict,
        state: emp.contactInfo.currentState,
        country: emp.contactInfo.currentCountry,
        postCode: emp.contactInfo.currentPostCode,
      }
    : null;

  const dobValue = empAny.dob || emp.personalInfo?.dob || null;

  const activeShift = empAny?.shiftAssignment
    ?.find((sa: any) => !sa.effectiveTo || new Date(sa.effectiveTo) > getServerNow())
    ?.shift;
  const shiftLabel = activeShift
    ? `${activeShift.name || 'Shift'}${
        activeShift.startTime
          ? ` (${fmt24To12(activeShift.startTime)}${activeShift.endTime ? ' – ' + fmt24To12(activeShift.endTime) : ''})`
          : ''
      }`
    : '—';

  const tenureParts = emp.joiningDate
    ? (() => {
        const start = new Date(emp.joiningDate);
        const end = getServerNow();
        let diff = end.getTime() - start.getTime();
        if (diff < 0) return { years: 0, months: 0, totalMonths: 0 };
        const years = Math.floor(diff / (1000 * 60 * 60 * 24 * 365.25));
        diff -= years * (1000 * 60 * 60 * 24 * 365.25);
        const months = Math.floor(diff / (1000 * 60 * 60 * 24 * 30.4375));
        return { years, months, totalMonths: years * 12 + months };
      })()
    : { years: 0, months: 0, totalMonths: 0 };

  const statusActive = (emp.status || 'active').toLowerCase() === 'active';

  const tabs: { id: ProfileTab; label: string; icon: any; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: Briefcase },
    {
      id: 'personal',
      label: 'Personal & Family',
      icon: User,
      count: emp.familyMembers?.length || undefined,
    },
    { id: 'contact', label: 'Contact & Address', icon: MapPin },
    { id: 'mail', label: 'Personal Mail', icon: Mail },
    { id: 'statutory', label: 'Bank & Statutory', icon: Landmark },
    {
      id: 'career',
      label: 'Career & Docs',
      icon: GraduationCap,
      count:
        (empAny.experiences?.length || 0) +
          (empAny.qualifications?.length || 0) +
          (empAny.certifications?.length || 0) +
          (empAny.documentInfos?.length || 0) || undefined,
    },
  ];
  const activeTabIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTab));

  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };

  return (
    <div className="page-container max-w-6xl space-y-6">
      {/* Header Identity Banner */}
      <div
        className="relative overflow-hidden rounded-2xl border p-6 sm:p-7 shadow-sm"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div
          className="absolute -right-12 -top-12 h-56 w-56 rounded-full opacity-15 blur-2xl pointer-events-none"
          style={{ background: 'linear-gradient(135deg, #059669 0%, #0284C7 100%)' }}
        />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <div
              className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl border-2 flex items-center justify-center text-3xl font-black overflow-hidden shrink-0 shadow-sm"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'rgba(16,185,129,0.35)',
                color: '#059669',
              }}
            >
              {emp.photoUrl ? (
                <img src={emp.photoUrl} alt={fullName} className="w-full h-full object-cover" />
              ) : (
                <span>{initials}</span>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                  {fullName}
                </h1>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider border"
                  style={{
                    background: statusActive ? 'var(--success-bg)' : 'var(--warning-bg)',
                    borderColor: statusActive ? 'var(--success-border)' : 'var(--warning-border)',
                    color: statusActive ? 'var(--success-text)' : 'var(--warning-text)',
                  }}
                >
                  <CheckCircle2 size={11} aria-hidden="true" />
                  {emp.status || 'Active'}
                </span>
                {emp.employeeCode && (
                  <span
                    className="rounded-lg px-2 py-0.5 text-xs font-mono font-bold border"
                    style={{
                      background: 'rgba(14,165,233,0.1)',
                      borderColor: 'rgba(14,165,233,0.28)',
                      color: '#0284C7',
                    }}
                  >
                    {emp.employeeCode}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
                <span className="inline-flex items-center gap-1.5">
                  <Briefcase size={14} style={{ color: '#059669' }} aria-hidden="true" />
                  {emp.designation?.title ?? 'Employee'}
                </span>
                <span className="opacity-40">•</span>
                <span>{emp.department?.name ?? 'General'}</span>
                {companyName && (
                  <>
                    <span className="opacity-40">•</span>
                    <span className="inline-flex items-center gap-1.5">
                      <Building2 size={14} style={{ color: '#0284C7' }} aria-hidden="true" />
                      {companyName}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                {emp.email && (
                  <span className="inline-flex items-center gap-1.5">
                    <Mail size={13} style={{ color: '#7C3AED' }} aria-hidden="true" />
                    {emp.email}
                  </span>
                )}
                {emp.contactInfo?.currentMobileNo && (
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Phone size={13} style={{ color: '#D97706' }} aria-hidden="true" />
                    {emp.contactInfo.currentMobileNo}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 self-start lg:self-center">
            <button
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer shadow-sm"
              style={{ background: '#059669', color: '#FFFFFF' }}
            >
              <Edit3 size={14} aria-hidden="true" />
              Edit Contact Info
            </button>
          </div>
        </div>

        {/* Animated KPI Strip */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-5 border-t"
          style={{ borderColor: 'var(--border)' }}
        >
          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ background: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.25)' }}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Total Tenure
            </div>
            <div className="mt-1 text-sm font-extrabold" style={{ color: '#059669' }}>
              {emp.joiningDate ? (
                <>
                  <NumberCounter value={tenureParts.years} /> yr{' '}
                  <NumberCounter value={tenureParts.months} /> mo
                </>
              ) : (
                '—'
              )}
            </div>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ background: 'rgba(14,165,233,0.08)', borderColor: 'rgba(14,165,233,0.25)' }}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Date of Joining
            </div>
            <div className="mt-1 text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              {emp.joiningDate ? fmtDateShort(emp.joiningDate) : '—'}
            </div>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ background: 'rgba(139,92,246,0.08)', borderColor: 'rgba(139,92,246,0.25)' }}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Branch / Location
            </div>
            <div className="mt-1 text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {empAny.branch?.name ?? 'Head Office'}
            </div>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ background: 'rgba(245,158,11,0.08)', borderColor: 'rgba(245,158,11,0.25)' }}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
              Reporting Manager
            </div>
            <div className="mt-1 text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {managerName}
            </div>
          </div>
        </div>
      </div>

      {/* Colored Tab Bar */}
      <div
        role="tablist"
        aria-label="Profile sections"
        className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border p-1.5"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const tone = TAB_TONES[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer border transition-all"
              style={{
                background: active ? tone.activeBg : 'transparent',
                borderColor: active ? tone.activeBorder : 'transparent',
                color: active ? tone.activeText : 'var(--text-secondary)',
              }}
            >
              <Icon size={14} aria-hidden="true" />
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                  style={{
                    background: active ? 'rgba(255,255,255,0.22)' : 'var(--surface-alt)',
                    color: active ? '#FFFFFF' : 'var(--text-primary)',
                  }}
                >
                  <NumberCounter value={tab.count} duration={360} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Directionally Sliding Tab Panels with Expandable Cards */}
      <DirectionalSlideContainer slideKey={activeTab} orderIndex={activeTabIndex}>
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ExpandableCard
              title="Employment & Organization"
              subtitle="Company, department, manager, and shift allocation"
              icon={Briefcase}
              tone="emerald"
              defaultExpanded
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <InfoField label="Company" value={companyName} />
                <InfoField label="Designation" value={emp.designation?.title} />
                <InfoField label="Department" value={emp.department?.name} />
                <InfoField label="Reporting Manager" value={managerName} />
                <InfoField label="Assigned Shift" value={shiftLabel} className="sm:col-span-2" />
                <InfoField label="Working Days / Week" value={`${emp.workingDaysPerWeek ?? 5} Days`} />
                <InfoField label="Grade / Category" value={empAny.grade || empAny.category} />
              </div>
            </ExpandableCard>

            <ExpandableCard
              title="Work Identity & Schedule"
              subtitle="Employee code, joining milestones, and email"
              icon={Clock}
              tone="sky"
              defaultExpanded
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <InfoField label="Employee Code" value={emp.employeeCode} mono />
                <InfoField
                  label="Joining Date"
                  value={emp.joiningDate ? fmtDateShort(emp.joiningDate) : '—'}
                />
                <InfoField
                  label="Total Tenure"
                  value={emp.joiningDate ? `${tenureParts.years} yr ${tenureParts.months} mo` : '—'}
                />
                <InfoField
                  label="Probation Status"
                  value={empAny.probation ? String(empAny.probation) : 'Confirmed'}
                />
                <InfoField label="Official Email" value={emp.email} className="sm:col-span-2" highlight />
              </div>
            </ExpandableCard>
          </div>
        )}

        {activeTab === 'personal' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ExpandableCard
              title="Personal & Bio Information"
              subtitle="Birth date, blood group, and nationality"
              icon={User}
              tone="sky"
              defaultExpanded
            >
              <div className="grid grid-cols-2 gap-3">
                <InfoField label="Date of Birth" value={dobValue ? fmtDateShort(dobValue) : '—'} />
                <InfoField label="Gender" value={emp.personalInfo?.gender} />
                <InfoField label="Marital Status" value={emp.personalInfo?.maritalStatus} />
                <InfoField label="Blood Group" value={emp.personalInfo?.bloodGroup} mono />
                <InfoField label="Nationality" value={emp.personalInfo?.nationality} />
                <InfoField label="Driving License" value={emp.personalInfo?.drivingLicenseNo} mono />
              </div>
            </ExpandableCard>

            <ExpandableCard
              title="Family & Dependents"
              icon={Users}
              tone="violet"
              badge={<NumberCounter value={emp.familyMembers?.length ?? 0} />}
              defaultExpanded
            >
              {emp.familyMembers && emp.familyMembers.length > 0 ? (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {emp.familyMembers.map((member: any, i: number) => (
                    <div
                      key={i}
                      className="rounded-xl border px-4 py-3 flex items-center justify-between gap-3"
                      style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                    >
                      <div>
                        <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                          {member.name || '—'}
                        </div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          {member.relation || 'Family'}
                          {member.occupation ? ` · ${member.occupation}` : ''}
                          {member.birthDate ? ` · DOB: ${fmtDateShort(member.birthDate)}` : ''}
                        </div>
                      </div>
                      <span className="text-xs font-mono font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        {member.mobile || '—'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div
                  className="rounded-xl border border-dashed py-10 text-center text-xs"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  No family or dependent records on file.
                </div>
              )}
            </ExpandableCard>
          </div>
        )}

        {activeTab === 'contact' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ExpandableCard
              title="Contact & Emergency Registry"
              icon={Phone}
              tone="violet"
              badge={<NumberCounter value={emp.emergencyContacts?.length ?? 0} suffix=" emergency" />}
              rightSlot={
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(true)}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
                  style={{ background: 'rgba(139,92,246,0.14)', color: '#7C3AED' }}
                >
                  Update
                </button>
              }
              defaultExpanded
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <InfoField label="Mobile Number" value={emp.contactInfo?.currentMobileNo} mono />
                  <InfoField label="Alternate Phone" value={emp.contactInfo?.currentPhoneNo} mono />
                  <InfoField label="Personal Email" value={emp.contactInfo?.currentPersonalEmail} className="sm:col-span-2" />
                </div>

                <div className="pt-2 space-y-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-widest opacity-70" style={{ color: 'var(--text-secondary)' }}>
                    Emergency Contacts
                  </div>
                  {emp.emergencyContacts && emp.emergencyContacts.length > 0 ? (
                    emp.emergencyContacts.map((contact: any, i: number) => (
                      <div
                        key={i}
                        className="rounded-xl border p-3.5 space-y-1"
                        style={{
                          background: 'var(--danger-bg)',
                          borderColor: 'var(--danger-border)',
                        }}
                      >
                        <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                          {contact.name}
                        </div>
                        {contact.address && (
                          <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                            {contact.address}
                          </div>
                        )}
                        <div className="text-xs font-mono font-semibold" style={{ color: 'var(--danger-text)' }}>
                          Mobile: {contact.mobileNo || contact.phone || '—'}
                          {contact.telNo ? ` · Tel: ${contact.telNo}` : ''}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div
                      className="rounded-xl border border-dashed py-6 text-center text-xs"
                      style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                    >
                      No emergency contacts listed.
                    </div>
                  )}
                </div>
              </div>
            </ExpandableCard>

            <ExpandableCard
              title="Residential Addresses"
              subtitle="Current and permanent addresses on record"
              icon={MapPin}
              tone="emerald"
              defaultExpanded
            >
              <div className="space-y-4">
                <InfoField
                  label="Current Address"
                  value={emp.contactInfo ? formatAddress(currentAddress) : '—'}
                />
                <InfoField
                  label="Permanent Address"
                  value={
                    emp.contactInfo?.isPermanentSameAsCurrent
                      ? 'Same as Current Address'
                      : emp.contactInfo
                        ? formatAddress({
                            address: emp.contactInfo.permanentAddress,
                            village: emp.contactInfo.permanentVillage,
                            taluka: emp.contactInfo.permanentTaluka,
                            city: emp.contactInfo.permanentCity,
                            district: emp.contactInfo.permanentDistrict,
                            state: emp.contactInfo.permanentState,
                            country: emp.contactInfo.permanentCountry,
                            postCode: emp.contactInfo.permanentPostCode,
                          })
                        : '—'
                  }
                />
              </div>
            </ExpandableCard>
          </div>
        )}

        {activeTab === 'statutory' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ExpandableCard
              title="Payment & Bank Details"
              subtitle="Payroll disbursement account details"
              icon={Landmark}
              tone="amber"
              defaultExpanded
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <InfoField label="Payment Method" value={emp.paymentInfo?.paymentMethod} />
                <InfoField label="Account Type" value={emp.paymentInfo?.accountType} />
                <InfoField
                  label="Account Number"
                  value={emp.paymentInfo?.accountNo || empAny.bankAccountNumber}
                  mono
                />
                <InfoField
                  label="IFSC Code"
                  value={emp.paymentInfo?.ifscCode || emp.bankIfsc}
                  mono
                />
                <InfoField label="Bank Name" value={emp.paymentInfo?.bankName} />
                <InfoField label="Branch Name" value={emp.paymentInfo?.branchName} />
              </div>
            </ExpandableCard>

            <ExpandableCard
              title="Statutory & Compliance"
              subtitle="Government & tax compliance identifiers"
              icon={ShieldCheck}
              tone="emerald"
              rightSlot={
                !isEditCompliance ? (
                  <button
                    type="button"
                    onClick={startEditCompliance}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
                    style={{ background: 'rgba(16,185,129,0.14)', color: '#059669' }}
                  >
                    <Edit3 size={12} aria-hidden="true" />
                    Edit IDs
                  </button>
                ) : null
              }
              defaultExpanded
            >
              {isEditCompliance ? (
                <div className="space-y-3">
                  {(
                    [
                      ['uan', 'Universal Account No (UAN)'],
                      ['pfNumber', 'PF Number'],
                      ['esic', 'ESIC Number'],
                      ['pan', 'PAN Card No'],
                      ['aadhaar', 'Aadhaar Card No'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="block space-y-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider opacity-75" style={{ color: 'var(--text-secondary)' }}>
                        {label}
                      </span>
                      <input
                        type="text"
                        value={complianceDraft[key]}
                        onChange={(e) => setComplianceDraft((d) => ({ ...d, [key]: e.target.value }))}
                        className="w-full px-3 py-2 rounded-xl border text-sm font-mono focus:outline-none"
                        style={inputStyle}
                      />
                    </label>
                  ))}
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsEditCompliance(false)}
                      className="inline-flex items-center gap-1 px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer"
                      style={{
                        background: 'var(--surface-alt)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <X size={13} aria-hidden="true" />
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => complianceMutation.mutate()}
                      disabled={complianceMutation.isPending}
                      className="px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
                      style={{ background: '#059669', color: '#FFFFFF' }}
                    >
                      {complianceMutation.isPending ? 'Saving…' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <InfoField label="Universal Account No (UAN)" value={emp.uan || emp.adminInfo?.uan} mono />
                  <InfoField label="PF Number" value={emp.pfNumber || emp.adminInfo?.pfNo} mono />
                  <InfoField label="ESIC Number" value={emp.esic || emp.adminInfo?.esiNo} mono />
                  <InfoField label="PAN Card No" value={emp.pan} mono />
                  <InfoField label="Aadhaar Card No" value={emp.aadhaar || emp.adminInfo?.aadhaarCardNo} mono className="sm:col-span-2" />
                </div>
              )}
            </ExpandableCard>
          </div>
        )}

        {activeTab === 'mail' && (
          <div className="max-w-3xl">
            <PersonalMailCard />
          </div>
        )}

        {activeTab === 'career' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <ExpandableCard
              title="Prior Experience & Education"
              icon={Award}
              tone="rose"
              badge={<NumberCounter value={(empAny.experiences?.length || 0) + (empAny.qualifications?.length || 0)} />}
              defaultExpanded
            >
              <div className="space-y-4">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider mb-2 opacity-70" style={{ color: 'var(--text-secondary)' }}>
                    Work Experience
                  </div>
                  {empAny.experiences?.length > 0 ? (
                    <div className="space-y-2.5">
                      {empAny.experiences.map((exp: any, i: number) => (
                        <div
                          key={i}
                          className="rounded-xl border p-3.5"
                          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                        >
                          <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                            {exp.designation || 'Role'} — {exp.organization}
                          </div>
                          <div className="text-xs mt-1 flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                            <Calendar size={12} aria-hidden="true" />
                            {exp.startDate ? fmtDateShort(exp.startDate) : '—'} to {exp.endDate ? fmtDateShort(exp.endDate) : '—'}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs italic" style={{ color: 'var(--text-secondary)' }}>
                      No prior work experience added.
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
                  <div className="text-[10px] font-bold uppercase tracking-wider mb-2 opacity-70" style={{ color: 'var(--text-secondary)' }}>
                    Qualifications
                  </div>
                  {empAny.qualifications?.length > 0 ? (
                    <div className="space-y-2.5">
                      {empAny.qualifications.map((q: any, i: number) => (
                        <div
                          key={i}
                          className="rounded-xl border p-3.5 flex items-center justify-between gap-3"
                          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                        >
                          <div>
                            <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                              {q.qualification}
                            </div>
                            <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                              {q.boardUniversity || q.schoolCollege || '—'}
                            </div>
                          </div>
                          <span className="text-xs font-mono font-bold" style={{ color: 'var(--text-secondary)' }}>
                            {q.passingYear || q.score || '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs italic" style={{ color: 'var(--text-secondary)' }}>
                      No academic qualifications listed.
                    </p>
                  )}
                </div>
              </div>
            </ExpandableCard>

            <ExpandableCard
              title="Certifications & Documents"
              icon={FileText}
              tone="sky"
              badge={<NumberCounter value={(empAny.certifications?.length || 0) + (empAny.documentInfos?.length || 0)} />}
              defaultExpanded
            >
              <div className="space-y-4">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider mb-2 opacity-70" style={{ color: 'var(--text-secondary)' }}>
                    Certifications
                  </div>
                  {empAny.certifications?.length > 0 ? (
                    <div className="space-y-2.5">
                      {empAny.certifications.map((c: any, i: number) => (
                        <div
                          key={i}
                          className="rounded-xl border p-3.5 flex items-center justify-between gap-3"
                          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                        >
                          <div className="flex items-center gap-2">
                            <BadgeCheck size={16} style={{ color: '#0284C7' }} aria-hidden="true" />
                            <div>
                              <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                                {c.certification}
                              </div>
                              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                                {c.certifiedBy}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                            {c.year || '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs italic" style={{ color: 'var(--text-secondary)' }}>
                      No certifications recorded.
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
                  <div className="text-[10px] font-bold uppercase tracking-wider mb-2 opacity-70" style={{ color: 'var(--text-secondary)' }}>
                    Documents on File
                  </div>
                  {empAny.documentInfos?.length > 0 ? (
                    <div className="space-y-2">
                      {empAny.documentInfos.map((d: any, i: number) => (
                        <div
                          key={i}
                          className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between text-xs"
                          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
                        >
                          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {d.documentName}
                          </span>
                          <span className="font-mono truncate max-w-[180px]" style={{ color: 'var(--text-secondary)' }}>
                            {d.documentFile || 'Attached'}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs italic" style={{ color: 'var(--text-secondary)' }}>
                      No documents attached.
                    </p>
                  )}
                </div>
              </div>
            </ExpandableCard>
          </div>
        )}
      </DirectionalSlideContainer>

      {isEditModalOpen && emp && (
        <EditProfileModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          employee={emp as any}
        />
      )}
    </div>
  );
}

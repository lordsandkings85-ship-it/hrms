import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import {
  Save,
  Camera,
  Trash2,
  User,
  Sliders,
  ArrowLeft,
  RotateCcw,
  Banknote,
  Phone,
  CreditCard,
  Shield,
  Users,
  HeartPulse,
  Briefcase,
  CalendarClock,
  GraduationCap,
  Award,
  FileText,
  Plane,
  Plus,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { employeesApi, organizationApi } from '../../api/client';
import { useToast } from '../../components/ui/ToastProvider';
import { getServerNow } from '../../utils/serverTime';
import { AvatarAdjustmentModal } from '../../components/ui/AvatarAdjustmentModal';
import {
  DirectionalSlideContainer,
  ExpandButton,
  NumberCounter,
} from '../../components/ui/MotionPrimitives';

interface AdvancedEmployeeFormProps {
  onClose: () => void;
  initialData?: any;
}

const TABS: { key: string; label: string; icon: any }[] = [
  { key: 'Contact', label: 'Contact', icon: Phone },
  { key: 'Payment', label: 'Payment', icon: CreditCard },
  { key: 'Admin', label: 'Statutory & Admin', icon: Shield },
  { key: 'Personal', label: 'Personal', icon: User },
  { key: 'Family', label: 'Family', icon: Users },
  { key: 'Emergency', label: 'Emergency', icon: HeartPulse },
  { key: 'Experience', label: 'Experience', icon: Briefcase },
  { key: 'WeekOff', label: 'Week Off', icon: CalendarClock },
  { key: 'Qualification', label: 'Qualification', icon: GraduationCap },
  { key: 'Certificate', label: 'Certificate', icon: Award },
  { key: 'Document', label: 'Document', icon: FileText },
  { key: 'Immigration', label: 'Immigration', icon: Plane },
];

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland',
  'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands',
  'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry',
];

const BANKS = [
  'Bank of Baroda', 'HDFC Bank', 'State Bank of India', 'State Bank of Hyderabad',
  'State Bank of Mysore', 'State Bank of Travancore', 'State Bank of Bikaner & Jaipur',
  'State Bank of Patiala', 'State Bank of Indore', 'State Bank of Saurashtra',
  'Andhra Bank', 'Corporation Bank', 'Oriental Bank of Commerce', 'Syndicate Bank',
  'Vijaya Bank', 'Allahabad Bank', 'Dena Bank', 'Indian Bank', 'United Bank of India',
  'Punjab National Bank', 'Canara Bank', 'Union Bank of India', 'Bank of India',
  'Bank of Maharashtra', 'Central Bank of India', 'Indian Overseas Bank',
  'UCO Bank', 'Punjab & Sind Bank', 'IDBI Bank', 'Axis Bank', 'ICICI Bank',
  'Kotak Mahindra Bank', 'Yes Bank', 'IndusInd Bank', 'Federal Bank', 'Karnataka Bank',
  'Karur Vysya Bank', 'South Indian Bank', 'Catholic Syrian Bank', 'Dhanlaxmi Bank',
  'Lakshmi Vilas Bank', 'Tamilnad Mercantile Bank', 'City Union Bank', 'RBL Bank',
  'Bandhan Bank', 'Jammu & Kashmir Bank', 'Nainital Bank', 'Karnataka Vikas Grameena Bank',
  'IDFC First Bank', 'AU Small Finance Bank', 'Equitas Small Finance Bank',
  'Ujjivan Small Finance Bank', 'Fincare Small Finance Bank', 'Jana Small Finance Bank',
  'Suryoday Small Finance Bank', 'Utkarsh Small Finance Bank', 'ESAF Small Finance Bank',
  'North East Small Finance Bank', 'Shivalik Small Finance Bank', 'Capital Small Finance Bank',
  'Paytm Payments Bank', 'Airtel Payments Bank', 'India Post Payments Bank',
  'Fino Payments Bank', 'Jio Payments Bank', 'NSDL Payments Bank',
  'Bank of America', 'Citibank', 'HSBC', 'Standard Chartered', 'Deutsche Bank',
  'Barclays', 'DBS Bank', 'BNP Paribas', 'JP Morgan Chase', 'Mizuho Bank',
  'JPMorgan Chase Bank', 'Societe Generale', 'American Express', 'Morgan Stanley',
  'Doha Bank', 'Mashreq Bank', 'Bank of Bahrain & Kuwait', 'SBM Bank India',
  'First Abu Dhabi Bank', 'Qatar National Bank', 'Kuwait Finance House', 'ICICI Bank UK',
  'SBI Canada', 'Bank of China', 'Citi Bank',
];

const INPUT_CLS =
  'w-full px-3 py-2 rounded-xl border text-sm focus:outline-none transition-colors';
const INPUT_STYLE: React.CSSProperties = {
  background: 'var(--surface-alt)',
  borderColor: 'var(--border)',
  color: 'var(--text-primary)',
};

function Field({
  label,
  required = false,
  children,
  className = '',
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block space-y-1.5 ${className}`}>
      <span
        className="block text-[11px] font-bold uppercase tracking-wider opacity-80"
        style={{ color: 'var(--text-secondary)' }}
      >
        {label}
        {required && <span className="text-rose-500 ml-0.5">*</span>}
      </span>
      {children}
    </label>
  );
}

function CheckboxCard({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <label
      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-colors"
      style={{
        background: checked ? 'var(--surface-active)' : 'var(--surface-alt)',
        borderColor: checked ? 'var(--border-strong)' : 'var(--border)',
        color: 'var(--text-primary)',
      }}
    >
      <span className="text-xs font-semibold">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-emerald-700 cursor-pointer"
      />
    </label>
  );
}

function BankSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BANKS;
    return BANKS.filter((b) => b.toLowerCase().includes(q));
  }, [query]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <div className="relative" ref={boxRef}>
      <input
        ref={inputRef}
        type="text"
        value={open ? query : value}
        placeholder="Type to search bank…"
        onFocus={() => {
          setQuery(value);
          setOpen(true);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        className={INPUT_CLS}
        style={INPUT_STYLE}
      />
      {open && (
        <div
          className="absolute z-30 mt-1 w-full max-h-52 overflow-auto border rounded-xl shadow-xl"
          style={{ background: 'var(--surface-elevated)', borderColor: 'var(--border-strong)' }}
        >
          {filtered.length === 0 && (
            <div className="px-3 py-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
              No banks found
            </div>
          )}
          {filtered.map((b) => (
            <div
              key={b}
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(b);
                setQuery(b);
                setOpen(false);
              }}
              className="px-3 py-2 text-xs font-medium cursor-pointer hover:bg-[var(--surface-hover)]"
              style={{ color: 'var(--text-primary)' }}
            >
              {b}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const calculateExperience = (joiningDateStr: string | null | undefined) => {
  if (!joiningDateStr) return { years: 0, months: 0 };
  const joinDate = new Date(joiningDateStr);
  const today = getServerNow();

  if (isNaN(joinDate.getTime()) || today < joinDate) return { years: 0, months: 0 };

  let years = today.getFullYear() - joinDate.getFullYear();
  let months = today.getMonth() - joinDate.getMonth();

  if (months < 0) {
    years--;
    months += 12;
  }

  if (today.getDate() < joinDate.getDate()) {
    months--;
    if (months < 0) {
      years--;
      months += 12;
    }
  }
  return { years, months };
};

export default function AdvancedEmployeeForm({ onClose, initialData }: AdvancedEmployeeFormProps) {
  const queryClient = useQueryClient();
  const { success: toastSuccess, error: toastError } = useToast();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('Contact');
  const [saving, setSaving] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [showSecondaryOrg, setShowSecondaryOrg] = useState(false);
  const [isAdjustModalOpen, setIsAdjustModalOpen] = useState(false);
  const [adjustImageSrc, setAdjustImageSrc] = useState<string | null>(null);

  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: () => organizationApi.listDepartments(),
  });
  const { data: branches = [] } = useQuery({
    queryKey: ['branches'],
    queryFn: () => organizationApi.listBranches(),
  });
  const { data: designations = [] } = useQuery({
    queryKey: ['designations'],
    queryFn: () => organizationApi.listDesignations(),
  });

  const [formData, setFormData] = useState<any>(
    initialData || {
      employeeCode: '',
      photoUrl: '',
      firstName: '',
      lastName: '',
      companyEmail: '',
      status: 'active',
      isExEmployee: false,
      contactInfo: {},
      paymentInfo: {},
      adminInfo: {},
      personalInfo: {},
      familyMembers: [{ relation: '', name: '', mobile: '', occupation: '', birthDate: '' }],
      emergencyContacts: [{ name: '', address: '', mobileNo: '', telNo: '' }],
      experiences: [],
      immigrations: [],
      documentInfos: [],
      certifications: [],
      qualifications: [],
    },
  );

  const updateSection = (section: string, field: string, value: any) => {
    setFormData((prev: any) => ({
      ...prev,
      [section]: {
        ...prev[section],
        [field]: value,
      },
    }));
  };

  const updateRoot = (field: string, value: any) => {
    setFormData((prev: any) => ({ ...prev, [field]: value }));
  };

  const mutation = useMutation({
    mutationFn: (data: any) =>
      initialData?.id ? employeesApi.update(initialData.id, data) : employeesApi.create(data),
    onSuccess: async () => {
      toastSuccess(initialData?.id ? 'Employee updated successfully' : 'Employee created successfully');
      queryClient.removeQueries({ queryKey: ['employees'] });
      if (initialData?.id) {
        queryClient.removeQueries({ queryKey: ['employee', initialData.id] });
        await queryClient.invalidateQueries({ queryKey: ['my-profile', initialData.id] });
        await queryClient.invalidateQueries({ queryKey: ['employee-detail', initialData.id] });
        await queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      }
      onClose();
    },
    onError: (error: any) => {
      toastError(error?.message || 'Failed to save employee');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => employeesApi.remove(initialData.id),
    onSuccess: async () => {
      toastSuccess('Employee deleted');
      queryClient.removeQueries({ queryKey: ['employees'] });
      onClose();
    },
    onError: (error: any) => {
      toastError('Failed to delete employee. ' + (error?.response?.data?.message || error.message || ''));
    },
  });

  const handleDelete = () => {
    if (window.confirm('Are you sure you want to permanently delete this employee? All related data will be deleted.')) {
      deleteMutation.mutate();
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    const exp = calculateExperience(formData.joiningDate);
    const payload: any = {
      employeeCode: formData.employeeCode || `EMP${crypto.randomUUID().slice(0, 8)}`,
      photoUrl: formData.photoUrl || null,
      firstName: formData.firstName || 'Unknown',
      middleName: formData.middleName,
      lastName: formData.lastName || '.',
      email: formData.companyEmail || (initialData?.id ? undefined : `emp${crypto.randomUUID().slice(0, 8)}@company.com`),
      dob: formData.dob || undefined,
      joiningDate: formData.joiningDate || undefined,
      state: formData.state,
      branchId: formData.branchId?.length > 20 ? formData.branchId : undefined,
      departmentId: formData.departmentId?.length > 20 ? formData.departmentId : undefined,
      subDepartment: formData.subDepartment,
      subDepartment1: formData.subDepartment1,
      subDepartment2: formData.subDepartment2,
      category: formData.category,
      subCategory: formData.subCategory,
      designationId: formData.designationId?.length > 20 ? formData.designationId : undefined,
      grade: formData.grade,
      reportingManager: formData.reportingManager,
      reportingManager2: formData.reportingManager2,
      probation: typeof formData.probation === 'boolean' ? (formData.probation ? 'Yes' : 'No') : formData.probation,
      experience: `${exp.years} year ${exp.months} Month`,
      status: formData.isExEmployee ? 'ex-employee' : formData.status || 'active',
      workingDaysPerWeek: formData.workingDaysPerWeek,
      saturdayOffRule: formData.saturdayOffRule || null,
      saturdayOffEffectiveFrom: formData.saturdayOffRule ? formData.saturdayOffEffectiveFrom || null : null,

      contactInfo: formData.contactInfo,
      paymentInfo: formData.paymentInfo,
      adminInfo: formData.adminInfo,
      personalInfo: formData.personalInfo,
      familyMembers: formData.familyMembers?.filter((f: any) => f.relation || f.name),
      emergencyContacts: formData.emergencyContacts?.filter((ec: any) => ec.name || ec.mobileNo),
      experiences: formData.experiences?.filter((ex: any) => ex.organization || ex.designation),
      immigrations: formData.immigrations?.filter((im: any) => im.documentNumber || im.type),
      documentInfos: formData.documentInfos?.filter((d: any) => d.documentName),
      certifications: formData.certifications?.filter((c: any) => c.certification),
      qualifications: formData.qualifications?.filter((q: any) => q.qualification),
    };

    mutation.mutate(payload, {
      onSettled: () => setSaving(false),
    });
  };

  const handleReset = () => {
    if (initialData) {
      setFormData(initialData);
      return;
    }
    setFormData({
      employeeCode: '',
      photoUrl: '',
      firstName: '',
      middleName: '',
      lastName: '',
      companyEmail: '',
      status: 'active',
      isExEmployee: false,
      paymentInfo: {},
      adminInfo: {},
      personalInfo: {},
      contactInfo: {},
      familyMembers: [{ relation: '', name: '', mobile: '', occupation: '', birthDate: '' }],
      emergencyContacts: [{ name: '', address: '', mobileNo: '', telNo: '' }],
      experiences: [],
      immigrations: [],
      documentInfos: [],
      certifications: [],
      qualifications: [],
    });
  };

  const handleContactChange = (field: string, value: any) => {
    setFormData((prev: any) => ({
      ...prev,
      contactInfo: { ...(prev.contactInfo || {}), [field]: value },
    }));
  };

  const renderEmptyState = (text: string) => (
    <div
      className="rounded-xl border border-dashed py-10 text-center text-xs font-medium mb-4"
      style={{
        background: 'var(--surface-alt)',
        borderColor: 'var(--border)',
        color: 'var(--text-secondary)',
      }}
    >
      {text}
    </div>
  );

  const renderAddBtn = (label: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer transition-opacity hover:opacity-90"
      style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
    >
      <Plus size={14} aria-hidden="true" />
      {label}
    </button>
  );

  const renderContactTab = () => (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-bold mb-3" style={{ color: 'var(--text-primary)' }}>
          Current Residential Address & Contact
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Address" required className="md:col-span-2 lg:col-span-3">
            <textarea
              value={formData.contactInfo?.currentAddress || ''}
              onChange={(e) => handleContactChange('currentAddress', e.target.value)}
              className={`${INPUT_CLS} min-h-[72px]`}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Country">
            <select
              value={formData.contactInfo?.currentCountry || ''}
              onChange={(e) => handleContactChange('currentCountry', e.target.value)}
              className={INPUT_CLS}
              style={INPUT_STYLE}
            >
              <option value="">Select</option>
              <option value="India">India</option>
            </select>
          </Field>
          <Field label="State" required>
            <select
              value={formData.contactInfo?.currentState || ''}
              onChange={(e) => handleContactChange('currentState', e.target.value)}
              className={INPUT_CLS}
              style={INPUT_STYLE}
            >
              <option value="">Select</option>
              {INDIAN_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </Field>
          <Field label="District">
            <input
              type="text"
              value={formData.contactInfo?.currentDistrict || ''}
              onChange={(e) => handleContactChange('currentDistrict', e.target.value)}
              placeholder="Enter District Name"
              className={INPUT_CLS}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="City">
            <input
              type="text"
              value={formData.contactInfo?.currentCity || ''}
              onChange={(e) => handleContactChange('currentCity', e.target.value)}
              className={INPUT_CLS}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Taluka">
            <input
              type="text"
              value={formData.contactInfo?.currentTaluka || ''}
              onChange={(e) => handleContactChange('currentTaluka', e.target.value)}
              placeholder="Enter Taluka Name"
              className={INPUT_CLS}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Village">
            <input
              type="text"
              value={formData.contactInfo?.currentVillage || ''}
              onChange={(e) => handleContactChange('currentVillage', e.target.value)}
              className={INPUT_CLS}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Post">
            <input
              type="text"
              value={formData.contactInfo?.currentPost || ''}
              onChange={(e) => handleContactChange('currentPost', e.target.value)}
              placeholder="Enter Post Name"
              className={INPUT_CLS}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Post Code">
            <input
              type="text"
              value={formData.contactInfo?.currentPostCode || ''}
              onChange={(e) => handleContactChange('currentPostCode', e.target.value)}
              className={`${INPUT_CLS} font-mono`}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Mobile No">
            <input
              type="text"
              value={formData.contactInfo?.currentMobileNo || ''}
              onChange={(e) => handleContactChange('currentMobileNo', e.target.value)}
              className={`${INPUT_CLS} font-mono`}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Phone No">
            <input
              type="text"
              value={formData.contactInfo?.currentPhoneNo || ''}
              onChange={(e) => handleContactChange('currentPhoneNo', e.target.value)}
              className={`${INPUT_CLS} font-mono`}
              style={INPUT_STYLE}
            />
          </Field>
          <Field label="Personal Email" className="md:col-span-2">
            <input
              type="email"
              value={formData.contactInfo?.currentPersonalEmail || ''}
              onChange={(e) => handleContactChange('currentPersonalEmail', e.target.value)}
              className={INPUT_CLS}
              style={INPUT_STYLE}
            />
          </Field>
        </div>
      </div>

      <div className="pt-5 border-t" style={{ borderColor: 'var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            Permanent Residential Address
          </h3>
          <label
            className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={formData.contactInfo?.isPermanentSameAsCurrent ?? true}
              onChange={(e) => handleContactChange('isPermanentSameAsCurrent', e.target.checked)}
              className="h-4 w-4 accent-emerald-700"
            />
            Same as Current Address
          </label>
        </div>

        {!(formData.contactInfo?.isPermanentSameAsCurrent ?? true) && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Address" required className="md:col-span-2 lg:col-span-3">
              <textarea
                value={formData.contactInfo?.permanentAddress || ''}
                onChange={(e) => handleContactChange('permanentAddress', e.target.value)}
                className={`${INPUT_CLS} min-h-[72px]`}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Country">
              <select
                value={formData.contactInfo?.permanentCountry || ''}
                onChange={(e) => handleContactChange('permanentCountry', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              >
                <option value="">Select</option>
                <option value="India">India</option>
              </select>
            </Field>
            <Field label="State" required>
              <select
                value={formData.contactInfo?.permanentState || ''}
                onChange={(e) => handleContactChange('permanentState', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              >
                <option value="">Select</option>
                {INDIAN_STATES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="District">
              <input
                type="text"
                value={formData.contactInfo?.permanentDistrict || ''}
                onChange={(e) => handleContactChange('permanentDistrict', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="City">
              <input
                type="text"
                value={formData.contactInfo?.permanentCity || ''}
                onChange={(e) => handleContactChange('permanentCity', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Taluka">
              <input
                type="text"
                value={formData.contactInfo?.permanentTaluka || ''}
                onChange={(e) => handleContactChange('permanentTaluka', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Village">
              <input
                type="text"
                value={formData.contactInfo?.permanentVillage || ''}
                onChange={(e) => handleContactChange('permanentVillage', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Post">
              <input
                type="text"
                value={formData.contactInfo?.permanentPost || ''}
                onChange={(e) => handleContactChange('permanentPost', e.target.value)}
                className={INPUT_CLS}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Post Code">
              <input
                type="text"
                value={formData.contactInfo?.permanentPostCode || ''}
                onChange={(e) => handleContactChange('permanentPostCode', e.target.value)}
                className={`${INPUT_CLS} font-mono`}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Mobile No">
              <input
                type="text"
                value={formData.contactInfo?.permanentMobileNo || ''}
                onChange={(e) => handleContactChange('permanentMobileNo', e.target.value)}
                className={`${INPUT_CLS} font-mono`}
                style={INPUT_STYLE}
              />
            </Field>
            <Field label="Phone No">
              <input
                type="text"
                value={formData.contactInfo?.permanentPhoneNo || ''}
                onChange={(e) => handleContactChange('permanentPhoneNo', e.target.value)}
                className={`${INPUT_CLS} font-mono`}
                style={INPUT_STYLE}
              />
            </Field>
          </div>
        )}
      </div>
    </div>
  );

  const renderPaymentTab = () => (
    <div className="space-y-4">
      <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
        Bank & Payment Information
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Field label="Payment Method" required>
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.paymentMethod || ''}
            onChange={(e) => updateSection('paymentInfo', 'paymentMethod', e.target.value)}
          >
            <option value="">Select Method</option>
            <option value="Bank Transfer">Bank Transfer</option>
            <option value="Cash">Cash</option>
            <option value="Cheque">Cheque</option>
          </select>
        </Field>
        <Field label="Payee Name">
          <input
            type="text"
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.payeeName || ''}
            onChange={(e) => updateSection('paymentInfo', 'payeeName', e.target.value)}
          />
        </Field>
        <Field label="Bank Name">
          <BankSelect
            value={formData.paymentInfo?.bankName || ''}
            onChange={(v) => updateSection('paymentInfo', 'bankName', v)}
          />
        </Field>
        <Field label="Account Type">
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.accountType || ''}
            onChange={(e) => updateSection('paymentInfo', 'accountType', e.target.value)}
          >
            <option value="">Select Type</option>
            <option value="Savings">Savings</option>
            <option value="Current">Current</option>
          </select>
        </Field>
        <Field label="Account No">
          <input
            type="text"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.accountNo || ''}
            onChange={(e) => updateSection('paymentInfo', 'accountNo', e.target.value)}
          />
        </Field>
        <Field label="IFSC Code">
          <input
            type="text"
            className={`${INPUT_CLS} font-mono uppercase`}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.ifscCode || ''}
            onChange={(e) => updateSection('paymentInfo', 'ifscCode', e.target.value)}
          />
        </Field>
        <Field label="Branch Name">
          <input
            type="text"
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.branchName || ''}
            onChange={(e) => updateSection('paymentInfo', 'branchName', e.target.value)}
          />
        </Field>
        <Field label="Branch Code">
          <input
            type="text"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.branchCode || ''}
            onChange={(e) => updateSection('paymentInfo', 'branchCode', e.target.value)}
          />
        </Field>
        <Field label="Branch Phone">
          <input
            type="text"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.paymentInfo?.branchPhone || ''}
            onChange={(e) => updateSection('paymentInfo', 'branchPhone', e.target.value)}
          />
        </Field>
      </div>
    </div>
  );

  const renderAdminTab = () => (
    <div className="space-y-5">
      <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
        Administrative & Statutory Settings
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Field label="Salary On" required>
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.adminInfo?.salaryOn || ''}
            onChange={(e) => updateSection('adminInfo', 'salaryOn', e.target.value)}
          >
            <option value="">Select</option>
            <option value="Monthly">Monthly</option>
            <option value="Daily">Daily</option>
          </select>
        </Field>
        <Field label="OT Applicable">
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.adminInfo?.otApplicable || ''}
            onChange={(e) => updateSection('adminInfo', 'otApplicable', e.target.value)}
          >
            <option value="">Select</option>
            <option value="Yes">Yes</option>
            <option value="No">No</option>
          </select>
        </Field>
        <Field label="RFID Card No.">
          <input
            type="text"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.rfidCardNo || ''}
            onChange={(e) => updateSection('adminInfo', 'rfidCardNo', e.target.value)}
          />
        </Field>
        <Field label="UAN">
          <input
            type="text"
            placeholder="Enter UAN"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.uan || ''}
            onChange={(e) => updateSection('adminInfo', 'uan', e.target.value)}
          />
        </Field>
        <Field label="PF No.">
          <input
            type="text"
            placeholder="Enter PF No."
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.pfNo || ''}
            onChange={(e) => updateSection('adminInfo', 'pfNo', e.target.value)}
          />
        </Field>
        <Field label="ESI No.">
          <input
            type="text"
            placeholder="Enter ESI No."
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.esiNo || ''}
            onChange={(e) => updateSection('adminInfo', 'esiNo', e.target.value)}
          />
        </Field>
        <Field label="VPF Percentage">
          <input
            type="text"
            placeholder="Enter VPF Percentage"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.vpfPercentage || ''}
            onChange={(e) => updateSection('adminInfo', 'vpfPercentage', e.target.value)}
          />
        </Field>
        <Field label="Gratuity No.">
          <input
            type="text"
            placeholder="Enter Gratuity No."
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.gratuityNo || ''}
            onChange={(e) => updateSection('adminInfo', 'gratuityNo', e.target.value)}
          />
        </Field>
        <Field label="Aadhaar Card No.">
          <input
            type="text"
            placeholder="Enter Aadhaar Card No."
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.adminInfo?.aadhaarCardNo || ''}
            onChange={(e) => updateSection('adminInfo', 'aadhaarCardNo', e.target.value)}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
        <CheckboxCard
          label="PT Applicable"
          checked={formData.adminInfo?.ptApplicable || false}
          onChange={(v) => updateSection('adminInfo', 'ptApplicable', v)}
        />
        <CheckboxCard
          label="ESIC Applicable"
          checked={formData.adminInfo?.esicApplicable || false}
          onChange={(v) => updateSection('adminInfo', 'esicApplicable', v)}
        />
        <CheckboxCard
          label="PF As Per Govt"
          checked={formData.adminInfo?.pfAsPerGovt || false}
          onChange={(v) => updateSection('adminInfo', 'pfAsPerGovt', v)}
        />
        <CheckboxCard
          label="PF On Total Basic"
          checked={formData.adminInfo?.pfOnTotalBasic || false}
          onChange={(v) => updateSection('adminInfo', 'pfOnTotalBasic', v)}
        />
        <CheckboxCard
          label="TDS Applicable"
          checked={formData.adminInfo?.tdsApplicable || false}
          onChange={(v) => updateSection('adminInfo', 'tdsApplicable', v)}
        />
        <CheckboxCard
          label="Gratuity Applicable"
          checked={formData.adminInfo?.gratuityApplicable || false}
          onChange={(v) => updateSection('adminInfo', 'gratuityApplicable', v)}
        />
      </div>
    </div>
  );

  const renderPersonalTab = () => (
    <div className="space-y-4">
      <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
        Personal & Bio Details
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Field label="Gender">
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.gender || ''}
            onChange={(e) => updateSection('personalInfo', 'gender', e.target.value)}
          >
            <option value="">Select</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
            <option value="Other">Other</option>
          </select>
        </Field>
        <Field label="Marital Status">
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.maritalStatus || ''}
            onChange={(e) => updateSection('personalInfo', 'maritalStatus', e.target.value)}
          >
            <option value="">Select</option>
            <option value="Single">Single</option>
            <option value="Married">Married</option>
          </select>
        </Field>
        <Field label="Blood Group">
          <select
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.bloodGroup || ''}
            onChange={(e) => updateSection('personalInfo', 'bloodGroup', e.target.value)}
          >
            <option value="">Select</option>
            {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
              <option key={bg} value={bg}>
                {bg}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nationality">
          <input
            type="text"
            placeholder="Enter Nationality"
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.nationality || ''}
            onChange={(e) => updateSection('personalInfo', 'nationality', e.target.value)}
          />
        </Field>
        <Field label="PAN No">
          <input
            type="text"
            placeholder="Enter PAN No"
            className={`${INPUT_CLS} font-mono uppercase`}
            style={INPUT_STYLE}
            value={formData.personalInfo?.panNo || ''}
            onChange={(e) => updateSection('personalInfo', 'panNo', e.target.value)}
          />
        </Field>
        <Field label="Driving License No">
          <input
            type="text"
            placeholder="Enter Driving License No"
            className={`${INPUT_CLS} font-mono`}
            style={INPUT_STYLE}
            value={formData.personalInfo?.drivingLicenseNo || ''}
            onChange={(e) => updateSection('personalInfo', 'drivingLicenseNo', e.target.value)}
          />
        </Field>
        <Field label="Religion">
          <input
            type="text"
            placeholder="Enter Religion"
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.religion || ''}
            onChange={(e) => updateSection('personalInfo', 'religion', e.target.value)}
          />
        </Field>
        <Field label="Height (Ft)">
          <input
            type="text"
            placeholder="Enter Height in Ft"
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.height || ''}
            onChange={(e) => updateSection('personalInfo', 'height', e.target.value)}
          />
        </Field>
        <Field label="Weight (Kg)">
          <input
            type="text"
            placeholder="Enter Weight in Kg"
            className={INPUT_CLS}
            style={INPUT_STYLE}
            value={formData.personalInfo?.weight || ''}
            onChange={(e) => updateSection('personalInfo', 'weight', e.target.value)}
          />
        </Field>
      </div>
    </div>
  );

  const renderFamilyTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Family & Dependents
        </h3>
        {renderAddBtn('Add Family Member', () =>
          updateRoot('familyMembers', [
            ...formData.familyMembers,
            { relation: '', name: '', mobile: '', occupation: '', birthDate: '' },
          ]),
        )}
      </div>

      {formData.familyMembers.map((member: any, idx: number) => (
        <div
          key={idx}
          className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
        >
          {formData.familyMembers.length > 1 && (
            <button
              type="button"
              onClick={() =>
                updateRoot(
                  'familyMembers',
                  formData.familyMembers.filter((_: any, i: number) => i !== idx),
                )
              }
              className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
              style={{ color: 'var(--danger-text)' }}
            >
              Remove
            </button>
          )}
          <Field label="Relation" required>
            <input
              type="text"
              placeholder="e.g. Spouse, Father"
              className={INPUT_CLS}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={member.relation}
              onChange={(e) => {
                const next = [...formData.familyMembers];
                next[idx].relation = e.target.value;
                updateRoot('familyMembers', next);
              }}
            />
          </Field>
          <Field label="Name" required>
            <input
              type="text"
              placeholder="Enter Name"
              className={INPUT_CLS}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={member.name}
              onChange={(e) => {
                const next = [...formData.familyMembers];
                next[idx].name = e.target.value;
                updateRoot('familyMembers', next);
              }}
            />
          </Field>
          <Field label="Mobile">
            <input
              type="text"
              placeholder="Enter Mobile"
              className={`${INPUT_CLS} font-mono`}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={member.mobile}
              onChange={(e) => {
                const next = [...formData.familyMembers];
                next[idx].mobile = e.target.value;
                updateRoot('familyMembers', next);
              }}
            />
          </Field>
          <Field label="Occupation">
            <input
              type="text"
              placeholder="Enter Occupation"
              className={INPUT_CLS}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={member.occupation}
              onChange={(e) => {
                const next = [...formData.familyMembers];
                next[idx].occupation = e.target.value;
                updateRoot('familyMembers', next);
              }}
            />
          </Field>
        </div>
      ))}
    </div>
  );

  const renderEmergencyTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Emergency Contacts
        </h3>
        {renderAddBtn('Add Emergency Contact', () =>
          updateRoot('emergencyContacts', [
            ...formData.emergencyContacts,
            { name: '', address: '', mobileNo: '', telNo: '' },
          ]),
        )}
      </div>

      {formData.emergencyContacts.map((contact: any, idx: number) => (
        <div
          key={idx}
          className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-3 gap-4"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
        >
          {formData.emergencyContacts.length > 1 && (
            <button
              type="button"
              onClick={() =>
                updateRoot(
                  'emergencyContacts',
                  formData.emergencyContacts.filter((_: any, i: number) => i !== idx),
                )
              }
              className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
              style={{ color: 'var(--danger-text)' }}
            >
              Remove
            </button>
          )}
          <Field label="Contact Name" required>
            <input
              type="text"
              placeholder="Enter Name"
              className={INPUT_CLS}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={contact.name}
              onChange={(e) => {
                const next = [...formData.emergencyContacts];
                next[idx].name = e.target.value;
                updateRoot('emergencyContacts', next);
              }}
            />
          </Field>
          <Field label="Mobile No." required>
            <input
              type="text"
              placeholder="Enter Mobile No"
              className={`${INPUT_CLS} font-mono`}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={contact.mobileNo}
              onChange={(e) => {
                const next = [...formData.emergencyContacts];
                next[idx].mobileNo = e.target.value;
                updateRoot('emergencyContacts', next);
              }}
            />
          </Field>
          <Field label="Address / Relation">
            <input
              type="text"
              placeholder="Enter Address or Relation"
              className={INPUT_CLS}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={contact.address}
              onChange={(e) => {
                const next = [...formData.emergencyContacts];
                next[idx].address = e.target.value;
                updateRoot('emergencyContacts', next);
              }}
            />
          </Field>
        </div>
      ))}
    </div>
  );

  const renderExperienceTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Work Experience History
        </h3>
        {renderAddBtn('Add Experience', () =>
          updateRoot('experiences', [
            ...formData.experiences,
            {
              organization: '',
              designation: '',
              startDate: '',
              endDate: '',
              lastSalary: '',
              reasonForLeaving: '',
            },
          ]),
        )}
      </div>

      {formData.experiences.length === 0
        ? renderEmptyState('No prior experience records added yet.')
        : formData.experiences.map((exp: any, idx: number) => (
            <div
              key={idx}
              className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
                style={{ color: 'var(--danger-text)' }}
                onClick={() =>
                  updateRoot(
                    'experiences',
                    formData.experiences.filter((_: any, i: number) => i !== idx),
                  )
                }
              >
                Remove
              </button>
              <Field label="Organization" required>
                <input
                  type="text"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={exp.organization}
                  onChange={(e) => {
                    const arr = [...formData.experiences];
                    arr[idx].organization = e.target.value;
                    updateRoot('experiences', arr);
                  }}
                />
              </Field>
              <Field label="Designation" required>
                <input
                  type="text"
                  placeholder="Enter Designation"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={exp.designation}
                  onChange={(e) => {
                    const arr = [...formData.experiences];
                    arr[idx].designation = e.target.value;
                    updateRoot('experiences', arr);
                  }}
                />
              </Field>
              <Field label="Last Salary">
                <input
                  type="text"
                  placeholder="Enter Last Salary Amount"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={exp.lastSalary || ''}
                  onChange={(e) => {
                    const arr = [...formData.experiences];
                    arr[idx].lastSalary = e.target.value;
                    updateRoot('experiences', arr);
                  }}
                />
              </Field>
              <Field label="Start Date" required>
                <input
                  type="date"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={exp.startDate}
                  onChange={(e) => {
                    const arr = [...formData.experiences];
                    arr[idx].startDate = e.target.value;
                    updateRoot('experiences', arr);
                  }}
                />
              </Field>
              <Field label="End Date" required>
                <input
                  type="date"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={exp.endDate}
                  onChange={(e) => {
                    const arr = [...formData.experiences];
                    arr[idx].endDate = e.target.value;
                    updateRoot('experiences', arr);
                  }}
                />
              </Field>
              <Field label="Reason for Leaving">
                <input
                  type="text"
                  placeholder="Enter Reason"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={exp.reasonForLeaving || ''}
                  onChange={(e) => {
                    const arr = [...formData.experiences];
                    arr[idx].reasonForLeaving = e.target.value;
                    updateRoot('experiences', arr);
                  }}
                />
              </Field>
            </div>
          ))}
    </div>
  );

  const renderWeekOffTab = () => (
    <div className="space-y-4">
      <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
        Week Off & Saturday Schedule
      </h3>
      <div
        className="rounded-xl border p-4 grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl"
        style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
      >
        <Field label="Working Days Per Week" required>
          <input
            type="number"
            min="1"
            max="7"
            className={INPUT_CLS}
            style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
            value={formData.workingDaysPerWeek || 5}
            onChange={(e) => updateRoot('workingDaysPerWeek', parseInt(e.target.value) || 5)}
          />
        </Field>
        <Field label="Primary Week Off">
          <select
            className={INPUT_CLS}
            style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
            value={formData.primaryWeekOff || 'Sunday'}
            onChange={(e) => updateRoot('primaryWeekOff', e.target.value)}
          >
            {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
              (d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ),
            )}
          </select>
        </Field>
        <Field label="Secondary Week Off">
          <select
            className={INPUT_CLS}
            style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
            value={formData.secondaryWeekOff || 'Saturday'}
            onChange={(e) => updateRoot('secondaryWeekOff', e.target.value)}
          >
            <option value="">None</option>
            {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
              (d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ),
            )}
          </select>
        </Field>
        <Field label="Saturday Off Rule">
          <select
            className={INPUT_CLS}
            style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
            value={formData.saturdayOffRule || ''}
            onChange={(e) => {
              const rule = e.target.value;
              updateRoot('saturdayOffRule', rule || null);
              if (!rule) updateRoot('saturdayOffEffectiveFrom', '');
            }}
          >
            <option value="">Inherit company policy</option>
            <option value="NONE">None</option>
            <option value="SECOND">2nd Saturday</option>
            <option value="FOURTH">4th Saturday</option>
          </select>
        </Field>
        {formData.saturdayOffRule && (
          <Field label="Effective From" className="md:col-span-2">
            <input
              type="date"
              className={INPUT_CLS}
              style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
              value={(formData.saturdayOffEffectiveFrom || '').slice(0, 10)}
              onChange={(e) => updateRoot('saturdayOffEffectiveFrom', e.target.value)}
            />
            <p className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
              Leave blank to apply from the beginning. Before this date the employee keeps the company policy.
            </p>
          </Field>
        )}
      </div>
    </div>
  );

  const renderQualificationTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Academic Qualifications
        </h3>
        {renderAddBtn('Add Qualification', () =>
          updateRoot('qualifications', [
            ...formData.qualifications,
            {
              qualification: '',
              boardUniversity: '',
              subject: '',
              score: '',
              schoolCollege: '',
              passingYear: '',
              description: '',
            },
          ]),
        )}
      </div>

      {formData.qualifications.length === 0
        ? renderEmptyState('No academic qualification records added yet.')
        : formData.qualifications.map((qual: any, idx: number) => (
            <div
              key={idx}
              className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
                style={{ color: 'var(--danger-text)' }}
                onClick={() =>
                  updateRoot(
                    'qualifications',
                    formData.qualifications.filter((_: any, i: number) => i !== idx),
                  )
                }
              >
                Remove
              </button>
              <Field label="Qualification" required>
                <input
                  type="text"
                  placeholder="Enter Qualification"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.qualification}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].qualification = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
              <Field label="Board / University" required>
                <input
                  type="text"
                  placeholder="Enter Board/University"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.boardUniversity}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].boardUniversity = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
              <Field label="School / College">
                <input
                  type="text"
                  placeholder="Enter School/College Name"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.schoolCollege || ''}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].schoolCollege = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
              <Field label="Subject">
                <input
                  type="text"
                  placeholder="Enter Subject"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.subject || ''}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].subject = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
              <Field label="Score" required>
                <input
                  type="text"
                  placeholder="Enter Score"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.score}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].score = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
              <Field label="Passing Year" required>
                <input
                  type="text"
                  placeholder="Enter Passing Year"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.passingYear}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].passingYear = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
              <Field label="Description" className="md:col-span-2 lg:col-span-3">
                <textarea
                  placeholder="Enter Description"
                  className={`${INPUT_CLS} min-h-[60px]`}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={qual.description || ''}
                  onChange={(e) => {
                    const arr = [...formData.qualifications];
                    arr[idx].description = e.target.value;
                    updateRoot('qualifications', arr);
                  }}
                />
              </Field>
            </div>
          ))}
    </div>
  );

  const renderCertificateTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Certifications
        </h3>
        {renderAddBtn('Add Certification', () =>
          updateRoot('certifications', [
            ...formData.certifications,
            { certification: '', certifiedBy: '', year: '', score: '' },
          ]),
        )}
      </div>

      {formData.certifications.length === 0
        ? renderEmptyState('No certifications added yet.')
        : formData.certifications.map((cert: any, idx: number) => (
            <div
              key={idx}
              className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
                style={{ color: 'var(--danger-text)' }}
                onClick={() =>
                  updateRoot(
                    'certifications',
                    formData.certifications.filter((_: any, i: number) => i !== idx),
                  )
                }
              >
                Remove
              </button>
              <Field label="Certification" required>
                <input
                  type="text"
                  placeholder="Enter Certification Name"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={cert.certification}
                  onChange={(e) => {
                    const arr = [...formData.certifications];
                    arr[idx].certification = e.target.value;
                    updateRoot('certifications', arr);
                  }}
                />
              </Field>
              <Field label="Certified By" required>
                <input
                  type="text"
                  placeholder="Enter Certified By"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={cert.certifiedBy}
                  onChange={(e) => {
                    const arr = [...formData.certifications];
                    arr[idx].certifiedBy = e.target.value;
                    updateRoot('certifications', arr);
                  }}
                />
              </Field>
              <Field label="Year">
                <input
                  type="text"
                  placeholder="Passing Year"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={cert.year || ''}
                  onChange={(e) => {
                    const arr = [...formData.certifications];
                    arr[idx].year = e.target.value;
                    updateRoot('certifications', arr);
                  }}
                />
              </Field>
              <Field label="Score">
                <input
                  type="text"
                  placeholder="Score / Grade"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={cert.score || ''}
                  onChange={(e) => {
                    const arr = [...formData.certifications];
                    arr[idx].score = e.target.value;
                    updateRoot('certifications', arr);
                  }}
                />
              </Field>
            </div>
          ))}
    </div>
  );

  const renderDocumentTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Employee Documents
        </h3>
        {renderAddBtn('Add Document', () =>
          updateRoot('documentInfos', [
            ...formData.documentInfos,
            { documentName: '', documentFile: '' },
          ]),
        )}
      </div>

      {formData.documentInfos.length === 0
        ? renderEmptyState('No documents attached yet.')
        : formData.documentInfos.map((doc: any, idx: number) => (
            <div
              key={idx}
              className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
                style={{ color: 'var(--danger-text)' }}
                onClick={() =>
                  updateRoot(
                    'documentInfos',
                    formData.documentInfos.filter((_: any, i: number) => i !== idx),
                  )
                }
              >
                Remove
              </button>
              <Field label="Document Name" required>
                <input
                  type="text"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={doc.documentName}
                  onChange={(e) => {
                    const arr = [...formData.documentInfos];
                    arr[idx].documentName = e.target.value;
                    updateRoot('documentInfos', arr);
                  }}
                />
              </Field>
              <Field label="Document File" required>
                <div className="space-y-1">
                  <input
                    type="file"
                    className="text-xs w-full"
                    style={{ color: 'var(--text-primary)' }}
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        const arr = [...formData.documentInfos];
                        arr[idx].documentFile = e.target.files[0].name;
                        updateRoot('documentInfos', arr);
                      }
                    }}
                  />
                  {doc.documentFile && (
                    <span className="text-xs font-mono" style={{ color: 'var(--action-primary)' }}>
                      {doc.documentFile}
                    </span>
                  )}
                </div>
              </Field>
            </div>
          ))}
    </div>
  );

  const renderImmigrationTab = () => (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
          Passport & Visa Details
        </h3>
        {renderAddBtn('Add Immigration Record', () =>
          updateRoot('immigrations', [
            ...formData.immigrations,
            {
              type: 'Passport',
              documentNumber: '',
              citizenship: '',
              issuedDate: '',
              expiryDate: '',
              comments: '',
            },
          ]),
        )}
      </div>

      {formData.immigrations.length === 0
        ? renderEmptyState('No passport or visa records added yet.')
        : formData.immigrations.map((item: any, idx: number) => (
            <div
              key={idx}
              className="rounded-xl border p-4 relative grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                className="absolute top-2.5 right-3 text-xs font-bold cursor-pointer"
                style={{ color: 'var(--danger-text)' }}
                onClick={() =>
                  updateRoot(
                    'immigrations',
                    formData.immigrations.filter((_: any, i: number) => i !== idx),
                  )
                }
              >
                Remove
              </button>
              <Field label="Type">
                <select
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={item.type}
                  onChange={(e) => {
                    const arr = [...formData.immigrations];
                    arr[idx].type = e.target.value;
                    updateRoot('immigrations', arr);
                  }}
                >
                  <option value="Passport">Passport</option>
                  <option value="Visa">Visa</option>
                </select>
              </Field>
              <Field label="Number" required>
                <input
                  type="text"
                  placeholder="Enter Number"
                  className={`${INPUT_CLS} font-mono`}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={item.documentNumber}
                  onChange={(e) => {
                    const arr = [...formData.immigrations];
                    arr[idx].documentNumber = e.target.value;
                    updateRoot('immigrations', arr);
                  }}
                />
              </Field>
              <Field label="Citizenship">
                <input
                  type="text"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={item.citizenship || ''}
                  onChange={(e) => {
                    const arr = [...formData.immigrations];
                    arr[idx].citizenship = e.target.value;
                    updateRoot('immigrations', arr);
                  }}
                />
              </Field>
              <Field label="Issued Date" required>
                <input
                  type="date"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={item.issuedDate}
                  onChange={(e) => {
                    const arr = [...formData.immigrations];
                    arr[idx].issuedDate = e.target.value;
                    updateRoot('immigrations', arr);
                  }}
                />
              </Field>
              <Field label="Expiry Date" required>
                <input
                  type="date"
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={item.expiryDate}
                  onChange={(e) => {
                    const arr = [...formData.immigrations];
                    arr[idx].expiryDate = e.target.value;
                    updateRoot('immigrations', arr);
                  }}
                />
              </Field>
              <Field label="Comments" className="md:col-span-2 lg:col-span-3">
                <textarea
                  placeholder="Enter Comments"
                  className={`${INPUT_CLS} min-h-[60px]`}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={item.comments || ''}
                  onChange={(e) => {
                    const arr = [...formData.immigrations];
                    arr[idx].comments = e.target.value;
                    updateRoot('immigrations', arr);
                  }}
                />
              </Field>
            </div>
          ))}
    </div>
  );

  const renderTabContent = () => {
    switch (activeTab) {
      case 'Contact':
        return renderContactTab();
      case 'Payment':
        return renderPaymentTab();
      case 'Admin':
        return renderAdminTab();
      case 'Personal':
        return renderPersonalTab();
      case 'Family':
        return renderFamilyTab();
      case 'Emergency':
        return renderEmergencyTab();
      case 'Experience':
        return renderExperienceTab();
      case 'WeekOff':
        return renderWeekOffTab();
      case 'Immigration':
        return renderImmigrationTab();
      case 'Document':
        return renderDocumentTab();
      case 'Certificate':
        return renderCertificateTab();
      case 'Qualification':
        return renderQualificationTab();
      default:
        return null;
    }
  };

  const { years: expYears, months: expMonths } = calculateExperience(formData.joiningDate);
  const fullName = `${formData.firstName || ''} ${formData.lastName || ''}`.trim();
  const isEditMode = Boolean(initialData?.id);
  const activeTabIndex = Math.max(0, TABS.findIndex((t) => t.key === activeTab));

  const tabCounts: Record<string, number> = {
    Family: formData.familyMembers?.filter((f: any) => f.relation || f.name).length || 0,
    Emergency: formData.emergencyContacts?.filter((ec: any) => ec.name || ec.mobileNo).length || 0,
    Experience: formData.experiences?.length || 0,
    Qualification: formData.qualifications?.length || 0,
    Certificate: formData.certifications?.length || 0,
    Document: formData.documentInfos?.length || 0,
    Immigration: formData.immigrations?.length || 0,
  };

  const TAB_COLORS: Record<string, string> = {
    Contact: '#059669',
    Payment: '#0284C7',
    Admin: '#7C3AED',
    Personal: '#D97706',
    Family: '#E11D48',
    Emergency: '#E11D48',
    Experience: '#0284C7',
    WeekOff: '#059669',
    Qualification: '#7C3AED',
    Certificate: '#D97706',
    Document: '#0284C7',
    Immigration: '#059669',
  };

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div
        className="rounded-2xl border p-5 sm:p-6 shadow-sm"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-3.5">
            {isEditMode && (
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl border cursor-pointer hover:opacity-80"
                style={{
                  background: 'var(--surface-alt)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
                title="Back to All Employees"
                aria-label="Back to All Employees"
              >
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight font-display" style={{ color: 'var(--text-primary)' }}>
                  {isEditMode ? fullName || 'Employee Profile' : 'New Employee Master'}
                </h1>
                {formData.employeeCode && (
                  <span
                    className="rounded-lg px-2 py-0.5 text-xs font-mono font-bold border"
                    style={{
                      background: 'var(--surface-alt)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {formData.employeeCode}
                  </span>
                )}
              </div>
              <p className="text-xs font-medium mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {isEditMode
                  ? 'Manage identity, organization assignment, payroll bank details, and compliance records.'
                  : 'Complete core identity and optional profile tabs to onboard a new employee.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isEditMode && (
              <button
                type="button"
                onClick={() => navigate(`/employees/${initialData.id}/salary-structure`)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer hover:opacity-90"
                style={{
                  background: 'rgba(14,165,233,0.12)',
                  borderColor: 'rgba(14,165,233,0.3)',
                  color: '#0284C7',
                }}
              >
                <Banknote size={14} aria-hidden="true" />
                Salary Structure
              </button>
            )}
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer hover:opacity-90"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              Reset
            </button>
            {isEditMode && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleteMutation.isPending}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer disabled:opacity-50"
                style={{
                  background: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--danger-text)',
                }}
              >
                <Trash2 size={13} aria-hidden="true" />
                {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
              </button>
            )}
            <button
              type="submit"
              form="master-form"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer shadow-sm hover:opacity-90 disabled:opacity-50"
              style={{ background: '#059669', color: '#FFFFFF' }}
            >
              <Save size={14} aria-hidden="true" />
              {saving ? 'Saving…' : isEditMode ? 'Save Changes' : 'Create Employee'}
            </button>
          </div>
        </div>

        {/* Employee Master Form */}
        <form id="master-form" onSubmit={handleSubmit} className="pt-5 space-y-6">
          {/* Photo & Status Strip */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-center">
            <div
              className="lg:col-span-2 flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-2xl border"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <div
                className="relative group w-24 h-24 rounded-2xl border-2 border-dashed flex items-center justify-center overflow-hidden shrink-0"
                style={{
                  background: 'var(--surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
              >
                {formData.photoUrl ? (
                  <img src={formData.photoUrl} alt="Employee" className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center justify-center opacity-60">
                    <User size={30} className="stroke-[1.5]" aria-hidden="true" />
                    <span className="text-[9px] font-bold mt-1 uppercase tracking-wider">No Photo</span>
                  </div>
                )}
                <label
                  htmlFor="emp-photo-input"
                  className="absolute inset-0 bg-black/60 text-white flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer text-[10px] font-bold gap-1"
                >
                  <Camera size={16} aria-hidden="true" />
                  <span>{formData.photoUrl ? 'Change' : 'Upload'}</span>
                </label>
              </div>

              <div className="space-y-2 flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                    Employee Photo
                  </span>
                  {formData.photoUrl && (
                    <span
                      className="text-[10px] font-bold px-2 py-0.5 rounded-full border"
                      style={{
                        background: 'var(--success-bg)',
                        borderColor: 'var(--success-border)',
                        color: 'var(--success-text)',
                      }}
                    >
                      Uploaded
                    </span>
                  )}
                </div>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  JPG, PNG or WebP. Used across employee directory, profile passport, and badges.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="emp-photo-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/jpg"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (re) => {
                          const src = re.target?.result as string;
                          if (src) {
                            setAdjustImageSrc(src);
                            setIsAdjustModalOpen(true);
                          }
                        };
                        reader.readAsDataURL(file);
                      }
                      e.target.value = '';
                    }}
                  />
                  <label
                    htmlFor="emp-photo-input"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer"
                    style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
                  >
                    <Camera size={13} aria-hidden="true" />
                    {formData.photoUrl ? 'Change Picture' : 'Upload Picture'}
                  </label>
                  {formData.photoUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustImageSrc(formData.photoUrl);
                          setIsAdjustModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer"
                        style={{
                          background: 'var(--surface)',
                          borderColor: 'var(--border)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Sliders size={13} aria-hidden="true" />
                        Adjust
                      </button>
                      <button
                        type="button"
                        onClick={() => updateRoot('photoUrl', '')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer"
                        style={{
                          background: 'var(--danger-bg)',
                          borderColor: 'var(--danger-border)',
                          color: 'var(--danger-text)',
                        }}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div
              className="p-4 rounded-2xl border space-y-3"
              style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
            >
              <Field label="Employment Status" required>
                <select
                  className={INPUT_CLS}
                  style={{ ...INPUT_STYLE, background: 'var(--surface)' }}
                  value={formData.status || 'active'}
                  onChange={(e) => updateRoot('status', e.target.value)}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </Field>
              <div className="flex items-center justify-between gap-2 pt-1">
                <label
                  className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <input
                    type="checkbox"
                    checked={formData.isExEmployee || false}
                    onChange={(e) => updateRoot('isExEmployee', e.target.checked)}
                    className="h-4 w-4 accent-amber-600"
                  />
                  Mark as Ex-Employee
                </label>
                <span className="text-xs font-mono font-semibold" style={{ color: '#059669' }}>
                  <NumberCounter value={expYears} />y <NumberCounter value={expMonths} />m tenure
                </span>
              </div>
            </div>
          </div>

          {/* Core Identity & Organization Fields */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Field label="Employee No">
              <input
                type="text"
                className={`${INPUT_CLS} font-mono`}
                style={INPUT_STYLE}
                value={formData.employeeCode || ''}
                onChange={(e) => updateRoot('employeeCode', e.target.value)}
              />
            </Field>
            <Field label="First Name" required>
              <input
                type="text"
                required
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.firstName || ''}
                onChange={(e) => updateRoot('firstName', e.target.value)}
              />
            </Field>
            <Field label="Middle Name">
              <input
                type="text"
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.middleName || ''}
                onChange={(e) => updateRoot('middleName', e.target.value)}
              />
            </Field>
            <Field label="Last Name" required>
              <input
                type="text"
                required
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.lastName || ''}
                onChange={(e) => updateRoot('lastName', e.target.value)}
              />
            </Field>
            <Field label="Date of Joining" required>
              <input
                type="date"
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.joiningDate || ''}
                onChange={(e) => updateRoot('joiningDate', e.target.value)}
              />
            </Field>
            <Field label="Date of Birth" required>
              <input
                type="date"
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.dob || ''}
                onChange={(e) => updateRoot('dob', e.target.value)}
              />
            </Field>
            <Field label="Company Email" className="md:col-span-2">
              <input
                type="email"
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.companyEmail || ''}
                onChange={(e) => updateRoot('companyEmail', e.target.value)}
              />
            </Field>
            <Field label="State" required>
              <select
                required
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.state || ''}
                onChange={(e) => updateRoot('state', e.target.value)}
              >
                <option value="">Select</option>
                {INDIAN_STATES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Branch" required>
              <select
                required
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.branchId || ''}
                onChange={(e) => updateRoot('branchId', e.target.value)}
              >
                <option value="">Select Branch</option>
                {branches.map((branch: any) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Department" required>
              <select
                required
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.departmentId || ''}
                onChange={(e) => updateRoot('departmentId', e.target.value)}
              >
                <option value="">Select Department</option>
                {departments.map((dept: any) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Designation" required>
              <select
                required
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.designationId || ''}
                onChange={(e) => updateRoot('designationId', e.target.value)}
              >
                <option value="">Select Designation</option>
                {designations.map((desig: any) => (
                  <option key={desig.id} value={desig.id}>
                    {desig.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reporting Manager">
              <input
                type="text"
                placeholder="Employee Code or Name"
                className={INPUT_CLS}
                style={INPUT_STYLE}
                value={formData.reportingManager || ''}
                onChange={(e) => updateRoot('reportingManager', e.target.value)}
              />
            </Field>
            <div className="md:col-span-2 lg:col-span-3 flex items-end justify-between gap-2">
              <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Optional sub-departments, grade, secondary manager, and probation controls
              </div>
              <ExpandButton
                expanded={showSecondaryOrg}
                onClick={() => setShowSecondaryOrg((s) => !s)}
                labelCollapsed="More Assignment Fields"
                labelExpanded="Hide Extra Fields"
                tone="violet"
              />
            </div>

            <div className="md:col-span-2 lg:col-span-4 expandable-grid" data-expanded={showSecondaryOrg ? 'true' : 'false'}>
              <div className="expandable-inner">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
                  <Field label="Reporting Manager 2">
                    <input
                      type="text"
                      placeholder="Employee Code or Name"
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.reportingManager2 || ''}
                      onChange={(e) => updateRoot('reportingManager2', e.target.value)}
                    />
                  </Field>
                  <Field label="Category">
                    <select
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.category || ''}
                      onChange={(e) => updateRoot('category', e.target.value)}
                    >
                      <option value="">Staff</option>
                    </select>
                  </Field>
                  <Field label="Grade / Cadre">
                    <select
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.grade || ''}
                      onChange={(e) => updateRoot('grade', e.target.value)}
                    >
                      <option value="">NA</option>
                    </select>
                  </Field>
                  <Field label="Sub Department">
                    <select
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.subDepartment || ''}
                      onChange={(e) => updateRoot('subDepartment', e.target.value)}
                    >
                      <option value="">NA</option>
                    </select>
                  </Field>
                  <Field label="Sub Department 1">
                    <select
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.subDepartment1 || ''}
                      onChange={(e) => updateRoot('subDepartment1', e.target.value)}
                    >
                      <option value="">NA</option>
                    </select>
                  </Field>
                  <Field label="Sub Department 2">
                    <select
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.subDepartment2 || ''}
                      onChange={(e) => updateRoot('subDepartment2', e.target.value)}
                    >
                      <option value="">NA</option>
                    </select>
                  </Field>
                  <Field label="Sub Category">
                    <select
                      className={INPUT_CLS}
                      style={INPUT_STYLE}
                      value={formData.subCategory || ''}
                      onChange={(e) => updateRoot('subCategory', e.target.value)}
                    >
                      <option value="">NA</option>
                    </select>
                  </Field>
                  <div className="md:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3 pt-1">
                    <label
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer"
                      style={{
                        background: 'var(--surface-alt)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(formData.probation)}
                        onChange={(e) => updateRoot('probation', e.target.checked)}
                        className="h-4 w-4 accent-emerald-700"
                      />
                      Probation Period Active
                    </label>
                    <button
                      type="button"
                      onClick={() => setManageOpen((o) => !o)}
                      className="px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer"
                      style={{
                        background: 'var(--surface-alt)',
                        borderColor: 'var(--border)',
                        color: 'var(--action-primary)',
                      }}
                    >
                      Manage Probation
                    </button>
                    {manageOpen && (
                      <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        <span>Status: {formData.probation ? 'On probation' : 'Not on probation'}</span>
                        <button
                          type="button"
                          onClick={() => {
                            updateRoot('probation', true);
                            setManageOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer"
                          style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
                        >
                          Start Probation
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateRoot('probation', false);
                            setManageOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer"
                          style={{
                            background: 'var(--surface)',
                            borderColor: 'var(--border)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          End Probation
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </form>
      </div>

      {/* Detailed Sections Card */}
      <div
        className="rounded-2xl border shadow-sm overflow-hidden"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
      >
        <div
          className="flex items-center gap-1 overflow-x-auto p-2 border-b no-scrollbar"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            const accent = TAB_COLORS[tab.key] || '#059669';
            const count = tabCounts[tab.key];
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-all"
                style={{
                  background: active ? accent : 'transparent',
                  color: active ? '#FFFFFF' : 'var(--text-secondary)',
                }}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{tab.label}</span>
                {count !== undefined && count > 0 && (
                  <span
                    className="px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold"
                    style={{
                      background: active ? 'rgba(255,255,255,0.22)' : 'var(--surface)',
                      color: active ? '#FFFFFF' : accent,
                    }}
                  >
                    <NumberCounter value={count} duration={340} />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <form onSubmit={(e) => e.preventDefault()} className="flex flex-col">
          <div className="p-5 sm:p-6">
            <DirectionalSlideContainer slideKey={activeTab} orderIndex={activeTabIndex}>
              {renderTabContent()}
            </DirectionalSlideContainer>
          </div>

          <div
            className="px-5 sm:px-6 py-4 flex justify-end gap-2.5 border-t"
            style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
          >
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer"
              style={{
                background: 'var(--surface)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <RotateCcw size={13} aria-hidden="true" />
              Reset
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer shadow-sm hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
            >
              <Save size={14} aria-hidden="true" />
              {saving ? 'Saving…' : isEditMode ? 'Save Employee' : 'Create Employee'}
            </button>
          </div>
        </form>
      </div>

      <AvatarAdjustmentModal
        open={isAdjustModalOpen}
        imageSrc={adjustImageSrc}
        onClose={() => {
          setIsAdjustModalOpen(false);
          setAdjustImageSrc(null);
        }}
        onSave={(adjustedDataUrl) => {
          updateRoot('photoUrl', adjustedDataUrl);
        }}
      />
    </div>
  );
}

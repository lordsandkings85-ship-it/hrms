import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { employeesApi } from '../../../api/client';
import { Spinner } from '../../../components/ui/Spinner';
import AdvancedEmployeeForm from '../../../features/employee/AdvancedEmployeeForm';

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data: emp, isLoading } = useQuery({
    queryKey: ['employee', id],
    queryFn: () => employeesApi.get(id!),
    enabled: !!id,
  });

  if (isLoading) {
    return (
      <div className="page-container flex flex-col items-center justify-center h-72 gap-3">
        <Spinner size="lg" />
        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          Loading employee profile…
        </span>
      </div>
    );
  }

  if (!emp) {
    return (
      <div className="page-container max-w-4xl space-y-4">
        <button
          type="button"
          onClick={() => navigate('/employees')}
          className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer hover:underline"
          style={{ color: 'var(--action-primary)' }}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to All Employees
        </button>
        <div
          className="rounded-2xl border p-6 text-sm font-medium"
          style={{
            background: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger-text)',
          }}
        >
          Employee not found.
        </div>
      </div>
    );
  }

  const empAny = emp as any;
  const toDateString = (v: any) => {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  };

  const initialData = {
    ...empAny,
    companyEmail: empAny.email || '',
    joiningDate: toDateString(empAny.joiningDate),
    dob: toDateString(empAny.dob),
    confirmationDate: toDateString(empAny.confirmationDate),
    contactInfo: empAny.contactInfo || {},
    paymentInfo: empAny.paymentInfo || {},
    adminInfo: empAny.adminInfo || {},
    personalInfo: empAny.personalInfo || {},
    familyMembers: empAny.familyMembers?.length
      ? empAny.familyMembers
      : [{ relation: '', name: '', mobile: '', occupation: '', birthDate: '' }],
    emergencyContacts: empAny.emergencyContacts?.length
      ? empAny.emergencyContacts
      : [{ name: '', address: '', mobileNo: '', telNo: '' }],
    experiences: empAny.experiences?.length ? empAny.experiences : [],
    immigrations: empAny.immigrations?.length ? empAny.immigrations : [],
    documentInfos: empAny.documentInfos?.length ? empAny.documentInfos : [],
    certifications: empAny.certifications?.length ? empAny.certifications : [],
    qualifications: empAny.qualifications?.length ? empAny.qualifications : [],
  };

  return (
    <div className="page-container max-w-7xl">
      <AdvancedEmployeeForm
        initialData={initialData}
        onClose={() => navigate('/employees')}
      />
    </div>
  );
}

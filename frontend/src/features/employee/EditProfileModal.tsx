import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X, Save, ShieldCheck } from 'lucide-react';
import { employeesApi, Employee } from '../../api/client';
import { useToast } from '../../components/ui/ToastProvider';

const schema = z.object({
  contactInfo: z.object({
    currentMobileNo: z.string().optional(),
    currentPhoneNo: z.string().optional(),
    currentPersonalEmail: z.string().email('Invalid email').optional().or(z.literal('')),
    currentAddress: z.string().min(3, 'Address is required'),
    currentCity: z.string().min(2, 'City is required'),
    currentState: z.string().min(2, 'State is required'),
    currentCountry: z.string().min(2, 'Country is required'),
    currentPostCode: z.string().min(4, 'Post code is required'),
  }),
  emergencyContacts: z
    .array(
      z.object({
        name: z.string().optional(),
        address: z.string().optional(),
        mobileNo: z.string().optional(),
      }),
    )
    .optional(),
});

type FormData = z.infer<typeof schema>;

interface EditProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  employee: Employee;
}

export function EditProfileModal({ isOpen, onClose, employee }: EditProfileModalProps) {
  const queryClient = useQueryClient();
  const { success: toastSuccess, error: toastError } = useToast();

  const existingEmergency = (employee.emergencyContacts as any[]) || [];

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      contactInfo: {
        currentMobileNo: employee.contactInfo?.currentMobileNo || '',
        currentPhoneNo: employee.contactInfo?.currentPhoneNo || '',
        currentPersonalEmail: employee.contactInfo?.currentPersonalEmail || '',
        currentAddress: employee.contactInfo?.currentAddress || '',
        currentCity: employee.contactInfo?.currentCity || '',
        currentState: employee.contactInfo?.currentState || '',
        currentCountry: employee.contactInfo?.currentCountry || 'India',
        currentPostCode: employee.contactInfo?.currentPostCode || '',
      },
      emergencyContacts: existingEmergency.length
        ? existingEmergency.map((ec) => ({
            name: ec.name || '',
            address: ec.address || '',
            mobileNo: ec.mobileNo || ec.phone || '',
          }))
        : [{ name: '', address: '', mobileNo: '' }],
    },
  });

  const mutation = useMutation({
    mutationFn: (data: FormData) =>
      employeesApi.update(employee.id, {
        contactInfo: { ...employee.contactInfo, ...data.contactInfo },
        emergencyContacts: (data.emergencyContacts || [])
          .filter((c) => c.name?.trim() || c.mobileNo?.trim())
          .map((c) => ({
            name: c.name || '',
            address: c.address || '',
            mobileNo: c.mobileNo || '',
          })),
      }),
    onSuccess: () => {
      toastSuccess('Contact details updated');
      queryClient.invalidateQueries({ queryKey: ['my-profile', employee.id] });
      onClose();
    },
    onError: (err: any) => {
      toastError(err.message || 'Failed to update profile');
    },
  });

  if (!isOpen) return null;

  const inputCls =
    'w-full px-3 py-2 rounded-xl border text-sm focus:outline-none transition-colors';
  const inputStyle = {
    background: 'var(--surface-alt)',
    borderColor: 'var(--border)',
    color: 'var(--text-primary)',
  };
  const labelCls = 'block text-[11px] font-bold uppercase tracking-wider mb-1.5 opacity-80';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden border animate-in zoom-in-95 duration-200"
        style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-6 py-4 border-b"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center border"
              style={{
                background: 'var(--surface-alt)',
                borderColor: 'var(--border)',
                color: 'var(--action-primary)',
              }}
            >
              <ShieldCheck size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Update Contact Details
              </h2>
              <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Keep your address, phone numbers, and emergency contacts current.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="p-2 rounded-xl border cursor-pointer hover:opacity-80 transition-opacity"
            style={{
              background: 'var(--surface-alt)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          <form
            id="edit-profile-form"
            onSubmit={handleSubmit((data) => mutation.mutate(data))}
            className="space-y-6"
          >
            <div className="space-y-3">
              <h3
                className="text-xs font-bold uppercase tracking-wider pb-2 border-b"
                style={{ color: 'var(--text-primary)', borderColor: 'var(--border)' }}
              >
                Primary Contact
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Mobile Number
                  </label>
                  <input
                    {...register('contactInfo.currentMobileNo')}
                    className={`${inputCls} font-mono`}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Alternate Phone
                  </label>
                  <input
                    {...register('contactInfo.currentPhoneNo')}
                    className={`${inputCls} font-mono`}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Personal Email
                  </label>
                  <input
                    type="email"
                    {...register('contactInfo.currentPersonalEmail')}
                    className={inputCls}
                    style={inputStyle}
                  />
                  {errors.contactInfo?.currentPersonalEmail && (
                    <p className="text-xs text-rose-500 mt-1">
                      {errors.contactInfo.currentPersonalEmail.message}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3
                className="text-xs font-bold uppercase tracking-wider pb-2 border-b"
                style={{ color: 'var(--text-primary)', borderColor: 'var(--border)' }}
              >
                Current Address
              </h3>
              <div>
                <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                  Address Line
                </label>
                <input
                  {...register('contactInfo.currentAddress')}
                  className={inputCls}
                  style={inputStyle}
                />
                {errors.contactInfo?.currentAddress && (
                  <p className="text-xs text-rose-500 mt-1">
                    {errors.contactInfo.currentAddress.message}
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    City
                  </label>
                  <input
                    {...register('contactInfo.currentCity')}
                    className={inputCls}
                    style={inputStyle}
                  />
                  {errors.contactInfo?.currentCity && (
                    <p className="text-xs text-rose-500 mt-1">
                      {errors.contactInfo.currentCity.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    State
                  </label>
                  <input
                    {...register('contactInfo.currentState')}
                    className={inputCls}
                    style={inputStyle}
                  />
                  {errors.contactInfo?.currentState && (
                    <p className="text-xs text-rose-500 mt-1">
                      {errors.contactInfo.currentState.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Country
                  </label>
                  <input
                    {...register('contactInfo.currentCountry')}
                    className={inputCls}
                    style={inputStyle}
                  />
                  {errors.contactInfo?.currentCountry && (
                    <p className="text-xs text-rose-500 mt-1">
                      {errors.contactInfo.currentCountry.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Pincode
                  </label>
                  <input
                    {...register('contactInfo.currentPostCode')}
                    className={`${inputCls} font-mono`}
                    style={inputStyle}
                  />
                  {errors.contactInfo?.currentPostCode && (
                    <p className="text-xs text-rose-500 mt-1">
                      {errors.contactInfo.currentPostCode.message}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3
                className="text-xs font-bold uppercase tracking-wider pb-2 border-b"
                style={{ color: 'var(--text-primary)', borderColor: 'var(--border)' }}
              >
                Emergency Contact
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Contact Name
                  </label>
                  <input
                    {...register('emergencyContacts.0.name')}
                    className={inputCls}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Relationship / Address
                  </label>
                  <input
                    {...register('emergencyContacts.0.address')}
                    className={inputCls}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label className={labelCls} style={{ color: 'var(--text-secondary)' }}>
                    Mobile Number
                  </label>
                  <input
                    {...register('emergencyContacts.0.mobileNo')}
                    className={`${inputCls} font-mono`}
                    style={inputStyle}
                  />
                </div>
              </div>
            </div>
          </form>
        </div>

        <div
          className="px-6 py-4 border-t flex justify-end gap-3"
          style={{ background: 'var(--surface-alt)', borderColor: 'var(--border)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-xl border cursor-pointer"
            style={{
              background: 'var(--surface)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            form="edit-profile-form"
            disabled={mutation.isPending}
            className="px-5 py-2 text-xs font-bold uppercase tracking-wider rounded-xl shadow-sm cursor-pointer inline-flex items-center gap-2 disabled:opacity-50"
            style={{ background: 'var(--action-primary)', color: 'var(--action-primary-text)' }}
          >
            {mutation.isPending ? (
              'Saving…'
            ) : (
              <>
                <Save size={14} aria-hidden="true" />
                Save Changes
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

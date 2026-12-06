import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Save, ArrowLeft, User, Truck } from 'lucide-react';
import { useSellerProfile } from '../../hooks/useSellerProfile';
import { useUIStore } from '../../store/uiStore';
import { useAuthStore } from '../../store/authStore';
import { BUSINESS_TYPES, EMPLOYEE_RANGES, INDIAN_STATES } from '../../constants/units';
import { Input } from '../../components/common/Input';
import { Select } from '../../components/common/Select';
import { Textarea } from '../../components/common/Textarea';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';

function buildFormState(profile, user) {
  const rawType = String(profile?.businessType || 'DISTRIBUTOR').toUpperCase().trim();
  const validType = BUSINESS_TYPES.some((t) => t.value === rawType) ? rawType : 'DISTRIBUTOR';
  const serviceAreas = Array.isArray(profile?.serviceAreas) && profile.serviceAreas.length > 0
    ? profile.serviceAreas.join(', ')
    : 'PAN India';

  return {
    fullName: profile?.fullName || profile?.name || user?.name || user?.fullName || '',
    designation: profile?.designation || 'Primary Administrator',
    companyName: profile?.companyName || user?.companyName || '',
    businessType: validType,
    establishedYear: profile?.establishedYear || new Date().getFullYear(),
    employees: profile?.employees || '11-50',
    website: profile?.website || '',
    companyEmail: profile?.companyEmail || profile?.email || user?.email || '',
    businessPhone: profile?.businessPhone || profile?.mobileNumber || user?.phone || user?.mobile || '',
    description: profile?.description || '',
    minOrderValue: profile?.minOrderValue ?? 0,
    serviceAreasText: serviceAreas,
    address: {
      country: profile?.address?.country || 'India',
      state: profile?.address?.state || '',
      district: profile?.address?.district || '',
      city: profile?.address?.city || '',
      area: profile?.address?.area || '',
      pincode: profile?.address?.pincode || '',
      completeAddress: profile?.address?.completeAddress || '',
    },
    legal: {
      gstin: profile?.legal?.gstin || '',
      pan: profile?.legal?.pan || '',
      cin: profile?.legal?.cin || '',
      tradeLicense: profile?.legal?.tradeLicense || '',
      msme: profile?.legal?.msme || '',
    },
  };
}

export function BusinessDetailsPage() {
  const { profile, isLoadingProfile, updateProfile, isUpdating } = useSellerProfile();
  const addToast = useUIStore((state) => state.addToast);
  const user = useAuthStore((state) => state.user);
  const hasHydratedRef = useRef(false);

  const [formData, setFormData] = useState(() => buildFormState(profile, user));

  useEffect(() => {
    if (profile && !hasHydratedRef.current) {
      setFormData(buildFormState(profile, user));
      hasHydratedRef.current = true;
    }
  }, [profile, user]);

  const employeeOptions = EMPLOYEE_RANGES.includes(formData.employees) || !formData.employees
    ? EMPLOYEE_RANGES
    : [...EMPLOYEE_RANGES, formData.employees];

  const handleSave = async (e) => {
    e.preventDefault();

    const cleanGstin = (formData.legal.gstin || '').trim().toUpperCase();
    const cleanPan = (formData.legal.pan || '').trim().toUpperCase();
    const cleanPin = String(formData.address.pincode || '').replace(/\D/g, '');

    if (!formData.companyName.trim()) {
      addToast({ title: 'Validation Error', message: 'Company Name is required.', type: 'error' });
      return;
    }
    if (!formData.companyEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.companyEmail.trim())) {
      addToast({ title: 'Validation Error', message: 'Please enter a valid Company Email.', type: 'error' });
      return;
    }
    if (cleanGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(cleanGstin)) {
      addToast({ title: 'Invalid GSTIN', message: 'GSTIN must be a valid 15-character GST number.', type: 'error' });
      return;
    }
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
      addToast({ title: 'Invalid PAN', message: 'Company PAN must be a valid 10-character PAN (e.g. AABCA1234K).', type: 'error' });
      return;
    }
    if (cleanPin && cleanPin.length !== 6) {
      addToast({ title: 'Invalid PIN Code', message: 'PIN Code must be 6 digits.', type: 'error' });
      return;
    }

    const serviceAreas = formData.serviceAreasText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      ...formData,
      name: formData.fullName.trim(),
      fullName: formData.fullName.trim(),
      companyName: formData.companyName.trim(),
      companyEmail: formData.companyEmail.trim(),
      email: formData.companyEmail.trim(),
      businessPhone: formData.businessPhone.trim(),
      serviceAreas: serviceAreas.length > 0 ? serviceAreas : ['PAN India'],
      address: {
        ...formData.address,
        pincode: cleanPin,
      },
      legal: {
        ...formData.legal,
        gstin: cleanGstin,
        pan: cleanPan,
      },
    };
    delete payload.serviceAreasText;

    await updateProfile(payload);

    useAuthStore.setState((state) => ({
      user: state.user
        ? {
            ...state.user,
            name: payload.fullName || state.user.name,
            fullName: payload.fullName || state.user.fullName,
            companyName: payload.companyName || state.user.companyName,
            email: payload.companyEmail || state.user.email,
            phone: payload.businessPhone || state.user.phone,
          }
        : state.user,
    }));
  };

  if (isLoadingProfile && !profile) {
    return (
      <div className="space-y-6 max-w-4xl mx-auto py-8">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <Link to="/seller/company/profile">
            <Button variant="secondary" size="sm" leftIcon={ArrowLeft}>
              Profile
            </Button>
          </Link>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              Edit Business Entity & Legal Information
            </h1>
            <p className="text-xs text-slate-500">
              Update trade credentials, statutory tax numbers, and operating addresses
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="primary"
          size="md"
          onClick={handleSave}
          isLoading={isUpdating}
          leftIcon={Save}
        >
          Save Details
        </Button>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Seller Admin / Primary Contact */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider pb-2 border-b border-slate-100 flex items-center gap-2">
            <User className="w-4 h-4 text-emerald-600" />
            Seller Admin & Authorized Contact
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Authorized Person / Admin Name"
              value={formData.fullName}
              onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
              placeholder="e.g. Rajesh Kumar Reddy"
              required
            />

            <Input
              label="Designation / Role"
              value={formData.designation}
              onChange={(e) => setFormData({ ...formData, designation: e.target.value })}
              placeholder="e.g. Managing Director, Proprietor"
            />
          </div>
        </div>

        {/* Company Info */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider pb-2 border-b border-slate-100">
            Company Trade Profile
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Company Name"
              value={formData.companyName}
              onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
              required
            />

            <Select
              label="Business Type"
              options={BUSINESS_TYPES}
              value={formData.businessType}
              onChange={(e) => setFormData({ ...formData, businessType: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Year Established"
              type="number"
              value={formData.establishedYear}
              onChange={(e) =>
                setFormData({ ...formData, establishedYear: Number(e.target.value) })
              }
              required
            />

            <Select
              label="Number of Employees"
              options={employeeOptions}
              value={formData.employees}
              onChange={(e) => setFormData({ ...formData, employees: e.target.value })}
              required
            />

            <Input
              label="Minimum Order Value (₹)"
              type="number"
              prefix="₹"
              value={formData.minOrderValue}
              onChange={(e) =>
                setFormData({ ...formData, minOrderValue: Number(e.target.value) })
              }
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Official Website"
              value={formData.website}
              onChange={(e) => setFormData({ ...formData, website: e.target.value })}
            />

            <Input
              label="Company Email"
              value={formData.companyEmail}
              onChange={(e) => setFormData({ ...formData, companyEmail: e.target.value })}
              required
            />

            <Input
              label="Business Phone"
              value={formData.businessPhone}
              onChange={(e) => setFormData({ ...formData, businessPhone: e.target.value })}
              required
            />
          </div>

          <Textarea
            label="Company Description"
            rows={3}
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            required
          />

          <Input
            label="Service & Supply Coverage (comma-separated states or regions)"
            value={formData.serviceAreasText}
            onChange={(e) => setFormData({ ...formData, serviceAreasText: e.target.value })}
            placeholder="e.g. PAN India, Maharashtra, Telangana, Karnataka"
          />
        </div>

        {/* Legal Identifiers */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider pb-2 border-b border-slate-100">
            Legal & Tax Identifiers
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="GSTIN (15-character GST Number)"
              value={formData.legal.gstin}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  legal: { ...formData.legal, gstin: e.target.value.toUpperCase() },
                })
              }
              required
            />

            <Input
              label="Company PAN"
              value={formData.legal.pan}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  legal: { ...formData.legal, pan: e.target.value.toUpperCase() },
                })
              }
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="CIN / Registration Number"
              value={formData.legal.cin}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  legal: { ...formData.legal, cin: e.target.value },
                })
              }
            />

            <Input
              label="Trade License Number"
              value={formData.legal.tradeLicense}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  legal: { ...formData.legal, tradeLicense: e.target.value },
                })
              }
            />

            <Input
              label="MSME / Udyam Number"
              value={formData.legal.msme}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  legal: { ...formData.legal, msme: e.target.value },
                })
              }
            />
          </div>
        </div>

        {/* Operating Address */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider pb-2 border-b border-slate-100">
            Operating Headquarters Address
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Input
              label="Country"
              value={formData.address.country}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  address: { ...formData.address, country: e.target.value },
                })
              }
              required
            />

            <Select
              label="State"
              options={INDIAN_STATES}
              value={formData.address.state}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  address: { ...formData.address, state: e.target.value },
                })
              }
              required
            />

            <Input
              label="District"
              value={formData.address.district}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  address: { ...formData.address, district: e.target.value },
                })
              }
              required
            />

            <Input
              label="City"
              value={formData.address.city}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  address: { ...formData.address, city: e.target.value },
                })
              }
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Area / Industrial Sector"
              value={formData.address.area}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  address: { ...formData.address, area: e.target.value },
                })
              }
              required
            />

            <Input
              label="PIN Code"
              value={formData.address.pincode}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  address: { ...formData.address, pincode: e.target.value },
                })
              }
              required
            />
          </div>

          <Textarea
            label="Complete Building & Street Address"
            rows={2}
            value={formData.address.completeAddress}
            onChange={(e) =>
              setFormData({
                ...formData,
                address: { ...formData.address, completeAddress: e.target.value },
              })
            }
            required
          />
        </div>

        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="lg" isLoading={isUpdating} leftIcon={Save}>
            Save All Changes
          </Button>
        </div>
      </form>
    </div>
  );
}

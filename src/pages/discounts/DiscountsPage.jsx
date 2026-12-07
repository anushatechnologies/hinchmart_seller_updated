import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Percent, Plus, Edit2, Send } from 'lucide-react';
import { discountService, buildDiscountPayload } from '../../services/discount.service';
import { useUIStore } from '../../store/uiStore';
import { Button } from '../../components/common/Button';
import { Input } from '../../components/common/Input';
import { Modal } from '../../components/common/Modal';

const today = () => new Date().toISOString().split('T')[0];

const EMPTY_FORM = {
  code: '',
  discountType: 'PERCENTAGE',
  discountValue: '',
  startDate: '',
  endDate: '',
  minimumOrderAmount: '0',
  maxDiscountAmount: '',
  description: '',
  active: true,
};

const STATUS_STYLES = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
};

const idOf = (d) => d.discountId ?? d.id;

function formatValue(d) {
  const type = String(d.discountType || '').toUpperCase();
  const value = Number(d.discountValue || 0);
  return type === 'PERCENTAGE' ? `${value}%` : `₹${value.toLocaleString('en-IN')}`;
}

export function DiscountsPage() {
  const queryClient = useQueryClient();
  const addToast = useUIStore((state) => state.addToast);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');

  const discountsQuery = useQuery({
    queryKey: ['seller-discounts'],
    queryFn: () => discountService.getDiscounts(),
  });
  const discounts = discountsQuery.data || [];

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['seller-discounts'] });

  const saveMutation = useMutation({
    mutationFn: (data) =>
      editing ? discountService.updateDiscount(idOf(editing), data) : discountService.createDiscount(data),
    onSuccess: () => {
      addToast({
        title: editing ? 'Discount Updated' : 'Discount Created',
        message: 'Submit it for review so the admin can approve it.',
        type: 'success',
      });
      setModalOpen(false);
      refresh();
    },
    onError: (err) => setFormError(err.message),
  });

  const submitMutation = useMutation({
    mutationFn: (id) => discountService.submitDiscountForReview(id),
    onSuccess: () => {
      addToast({ title: 'Submitted for Review', message: 'The admin will review this discount.', type: 'success' });
      refresh();
    },
    onError: (err) => addToast({ title: 'Submission Failed', message: err.message, type: 'error' }),
  });

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, startDate: today() });
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (d) => {
    setEditing(d);
    setForm({
      code: d.code || '',
      discountType: String(d.discountType || 'PERCENTAGE').toUpperCase(),
      discountValue: d.discountValue ?? '',
      startDate: String(d.startDate || '').split('T')[0],
      endDate: String(d.endDate || '').split('T')[0],
      minimumOrderAmount: d.minimumOrderAmount ?? '0',
      maxDiscountAmount: d.maxDiscountAmount ?? '',
      description: d.description || '',
      active: d.active !== false,
    });
    setFormError('');
    setModalOpen(true);
  };

  const setField = (field) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = () => {
    try {
      buildDiscountPayload(form); // validate before sending
    } catch (err) {
      setFormError(err.message);
      return;
    }
    setFormError('');
    saveMutation.mutate(form);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Percent className="w-6 h-6 text-amber-600" /> Discounts &amp; Coupons
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Create coupon codes for your products. Each discount must be approved by the admin before buyers can use it.
          </p>
        </div>
        <Button leftIcon={Plus} onClick={openCreate}>
          New Discount
        </Button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {discountsQuery.isLoading ? (
          <p className="p-6 text-sm text-slate-500">Loading discounts…</p>
        ) : discounts.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No discounts yet. Click <span className="font-semibold">New Discount</span> to create one.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Code</th>
                <th className="px-4 py-3 font-semibold">Discount</th>
                <th className="px-4 py-3 font-semibold">Min. Order</th>
                <th className="px-4 py-3 font-semibold">Valid</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {discounts.map((d) => {
                const status = String(d.status || 'PENDING').toUpperCase();
                return (
                  <tr key={idOf(d)} className="align-top">
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-slate-900">{d.code}</div>
                      {d.description && <div className="text-xs text-slate-500 mt-0.5">{d.description}</div>}
                      {d.active === false && <div className="text-xs text-slate-400 mt-0.5">Inactive</div>}
                    </td>
                    <td className="px-4 py-3">
                      {formatValue(d)}
                      {d.maxDiscountAmount != null && d.maxDiscountAmount !== '' && (
                        <div className="text-xs text-slate-500">
                          up to ₹{Number(d.maxDiscountAmount).toLocaleString('en-IN')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">₹{Number(d.minimumOrderAmount || 0).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {String(d.startDate || '').split('T')[0]} → {String(d.endDate || '').split('T')[0]}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-xs font-semibold ${
                          STATUS_STYLES[status] || 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {status}
                      </span>
                      {status === 'REJECTED' && d.rejectionReason && (
                        <div className="text-xs text-red-600 mt-1 max-w-[220px]">{d.rejectionReason}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        {status !== 'APPROVED' && (
                          <Button size="sm" variant="secondary" leftIcon={Edit2} onClick={() => openEdit(d)}>
                            Edit
                          </Button>
                        )}
                        {status !== 'APPROVED' && (
                          <Button
                            size="sm"
                            leftIcon={Send}
                            isLoading={submitMutation.isPending && submitMutation.variables === idOf(d)}
                            onClick={() => submitMutation.mutate(idOf(d))}
                          >
                            Submit for Review
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Discount' : 'New Discount'}
        subtitle="Saved discounts stay pending until the admin approves them."
        maxWidth="max-w-xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} isLoading={saveMutation.isPending}>
              {editing ? 'Save Changes' : 'Create Discount'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {formError && (
            <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">{formError}</div>
          )}
          <Input
            label="Coupon Code"
            required
            value={form.code}
            onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
            placeholder="e.g. BULK10"
            helperText="3–30 characters: letters, numbers, - or _"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Discount Type <span className="text-red-500">*</span>
              </label>
              <select
                value={form.discountType}
                onChange={setField('discountType')}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/40"
              >
                <option value="PERCENTAGE">Percentage (%)</option>
                <option value="FIXED_AMOUNT">Fixed Amount (₹)</option>
              </select>
            </div>
            <Input
              label={form.discountType === 'PERCENTAGE' ? 'Discount (%)' : 'Discount (₹)'}
              required
              type="number"
              min="0.01"
              step="0.01"
              value={form.discountValue}
              onChange={setField('discountValue')}
            />
            <Input label="Start Date" required type="date" value={form.startDate} onChange={setField('startDate')} />
            <Input
              label="End Date"
              required
              type="date"
              min={form.startDate || undefined}
              value={form.endDate}
              onChange={setField('endDate')}
            />
            <Input
              label="Minimum Order Amount (₹)"
              type="number"
              min="0"
              step="0.01"
              value={form.minimumOrderAmount}
              onChange={setField('minimumOrderAmount')}
            />
            <Input
              label="Max Discount (₹)"
              type="number"
              min="0"
              step="0.01"
              value={form.maxDiscountAmount}
              onChange={setField('maxDiscountAmount')}
              helperText="Optional cap, useful for percentage discounts"
            />
          </div>
          <Input
            label="Description"
            value={form.description}
            onChange={setField('description')}
            placeholder="Optional note shown to buyers"
          />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={form.active} onChange={setField('active')} />
            Active (buyers can use it once approved)
          </label>
        </div>
      </Modal>
    </div>
  );
}

export default DiscountsPage;

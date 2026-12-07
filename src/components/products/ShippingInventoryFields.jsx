import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Truck } from 'lucide-react';
import { inventoryService } from '../../services/inventory.service';

const inputClass =
  'w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-amber-500 shadow-2xs';

/**
 * Packed (shipping) dimensions, low-stock threshold and source warehouse for a seller product.
 * Packed dimensions drive the delivery vehicle and charge (SellerProductCreateRequest.packed*).
 *
 * value: { packedLengthMm, packedWidthMm, packedHeightMm, packedWeightKg, lowStockThreshold, warehouseId }
 * onChange: (field, value) => void
 */
export function ShippingInventoryFields({ value, onChange }) {
  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => inventoryService.getWarehouses(),
  });

  const numberField = (field, label, placeholder, hint, step) => (
    <div>
      <label className="block text-xs font-bold text-slate-800 mb-1">{label}</label>
      <input
        type="number"
        min="0"
        step={step}
        placeholder={placeholder}
        value={value[field] ?? ''}
        onChange={(e) => onChange(field, e.target.value)}
        className={inputClass}
      />
      {hint && <p className="text-[10px] text-slate-400 mt-0.5">{hint}</p>}
    </div>
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-3.5">
      <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-700">
        <Truck className="w-4 h-4 text-amber-500" />
        <span>
          Shipping Size & Stock Settings <span className="text-slate-400 font-normal normal-case">(recommended)</span>
        </span>
      </div>
      <p className="text-[11px] text-slate-500">
        Packed size is the size of one unit as it is loaded for delivery. It decides the delivery vehicle and charge.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {numberField('packedLengthMm', 'Packed Length (mm)', 'e.g. 12000')}
        {numberField('packedWidthMm', 'Packed Width (mm)', 'e.g. 100')}
        {numberField('packedHeightMm', 'Packed Height (mm)', 'e.g. 100')}
        {numberField('packedWeightKg', 'Packed Weight (kg)', 'e.g. 10.7', null, '0.01')}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {numberField('lowStockThreshold', 'Low Stock Alert At', 'e.g. 500', 'Warn when stock falls to this level')}
        <div>
          <label className="block text-xs font-bold text-slate-800 mb-1">Ships From Warehouse</label>
          <select
            value={value.warehouseId ?? ''}
            onChange={(e) => onChange('warehouseId', e.target.value)}
            className={`${inputClass} font-sans cursor-pointer`}
          >
            <option value="">{warehouses.length ? 'Default warehouse' : 'No warehouses added yet'}</option>
            {warehouses.map((wh) => {
              const id = wh.warehouseId ?? wh.id;
              return (
                <option key={id} value={id}>
                  {wh.name || `Warehouse ${id}`}
                  {wh.city ? ` — ${wh.city}` : ''}
                </option>
              );
            })}
          </select>
        </div>
      </div>
    </div>
  );
}

export default ShippingInventoryFields;

import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Package,
  Save,
  ArrowLeft,
  Sliders,
  Tag,
  Image as ImageIcon,
  CheckCircle2,
  AlertTriangle,
  Send,
  XCircle,
} from 'lucide-react';
import { useProduct } from '../../hooks/useProducts';
import { useCategories, useSubcategories, useBrands } from '../../hooks/useCategories';
import { useInventory } from '../../hooks/useInventory';
import { UNITS, GST_RATES } from '../../constants/units';
import { Input } from '../../components/common/Input';
import { Select } from '../../components/common/Select';
import { Textarea } from '../../components/common/Textarea';
import { Button } from '../../components/common/Button';
import { DynamicSpecRenderer } from '../../components/products/DynamicSpecRenderer';
import { ImageUploader } from '../../components/products/ImageUploader';
import { PricingTierEditor } from '../../components/pricing/PricingTierEditor';
import { ShippingInventoryFields } from '../../components/products/ShippingInventoryFields';
import { Skeleton } from '../../components/common/Skeleton';

export function EditProductPage() {
  const { id } = useParams();
  const navigate = useNavigate();

  const { product, isLoading, isError, updateProduct, isUpdating } = useProduct(id);
  const { categories = [] } = useCategories();
  // Warehouse inventory is optional - only stock is required

  const [formData, setFormData] = useState(null);
  const [saveError, setSaveError] = useState('');
  const initializedProductKeyRef = useRef(null);
  const descEditedRef = useRef({ short: false, full: false });

  useEffect(() => {
    if (product && initializedProductKeyRef.current !== String(id)) {
      initializedProductKeyRef.current = String(id);
      descEditedRef.current = { short: false, full: false };
      let initialSpecs = product.specifications || product.specs || {};
      if (typeof initialSpecs === 'string') {
        try {
          initialSpecs = JSON.parse(initialSpecs);
        } catch (_) {
          initialSpecs = {};
        }
      }
      const matchedUnit =
        UNITS.find((u) => u.value.toLowerCase() === String(product.unit || '').toLowerCase())?.value ||
        product.unit ||
        'Piece';

      setFormData({
        ...product,
        name: product.name || product.title || '',
        title: product.title || product.name || '',
        sku: product.sku || '',
        hsnCode: product.hsnCode || product.hsn || '',
        shortDescription: product.shortDescription || product.description || '',
        fullDescription: product.fullDescription || product.description || '',
        description: product.description || '',
        mrp: product.mrp !== undefined ? product.mrp : (product.price || 0),
        sellingPrice: product.sellingPrice !== undefined ? product.sellingPrice : (product.price || 0),
        price: product.sellingPrice !== undefined ? product.sellingPrice : (product.price || 0),
        unit: matchedUnit,
        category: product.categoryId || product.category || '',
        categoryId: product.categoryId || '',
        categoryName: product.categoryName || product.category || '',
        subcategory: product.subcategoryId || product.subcategory || '',
        subcategoryId: product.subcategoryId || '',
        subcategoryName: product.subcategoryName || product.subcategory || '',
        brand: product.brandName || product.brand || '',
        brandName: product.brandName || product.brand || '',
        brandId: product.brandId || '',
        stock: product.stockQty ?? product.stock ?? 0,
        stockQty: product.stockQty ?? product.stock ?? 0,
        moq: product.moq ?? 1,
        gstRate: product.gstRate ?? 18,
        specifications: typeof initialSpecs === 'object' && initialSpecs !== null ? initialSpecs : {},
        pricingTiers: product.pricingTiers || product.bulkPricingTiers || [],
        images: Array.isArray(product.images) && product.images.length > 0 ? product.images : (product.imageUrl ? [product.imageUrl] : []),
      });
    }
  }, [product, id]);

  const categoryId = formData?.categoryId || formData?.category;
  const subcategoryId = formData?.subcategoryId || formData?.subcategory;

  const { subcategories = [] } = useSubcategories(categoryId);
  const { brands = [] } = useBrands(subcategoryId, { categoryId });

  // Backfill numeric categoryId / subcategoryId / brandId when taxonomy lists load
  useEffect(() => {
    if (!formData) return;
    let patch = null;
    if (!formData.categoryId && formData.categoryName && categories.length > 0) {
      const catMatch = categories.find(
        (c) =>
          String(c.id || c.categoryId) === String(formData.category) ||
          (c.name || '').toLowerCase() === String(formData.categoryName).toLowerCase()
      );
      if (catMatch) {
        patch = { ...(patch || {}), categoryId: catMatch.id || catMatch.categoryId, category: catMatch.id || catMatch.categoryId };
      }
    }
    if (!formData.subcategoryId && (formData.subcategoryName || formData.subcategory) && subcategories.length > 0) {
      const targetSub = String(formData.subcategoryName || formData.subcategory).toLowerCase();
      const subMatch = subcategories.find(
        (s) =>
          String(s.id || s.subcategoryId) === String(formData.subcategory) ||
          (s.name || '').toLowerCase() === targetSub
      );
      if (subMatch) {
        patch = {
          ...(patch || {}),
          subcategoryId: subMatch.id || subMatch.subcategoryId,
          subcategory: subMatch.id || subMatch.subcategoryId,
          subcategoryName: subMatch.name || formData.subcategoryName,
        };
      }
    }
    if (!formData.brandId && (formData.brandName || formData.brand) && brands.length > 0) {
      const targetBrand = String(formData.brandName || formData.brand).toLowerCase();
      const brandMatch = brands.find((b) => (b.name || b.brandName || '').toLowerCase() === targetBrand);
      if (brandMatch) {
        patch = { ...(patch || {}), brandId: brandMatch.id || brandMatch.brandId };
      }
    }
    if (patch) {
      setFormData((prev) => (prev ? { ...prev, ...patch } : prev));
    }
  }, [categories, subcategories, brands, formData]);

  if (isLoading) {
    return (
      <div className="space-y-4 w-full py-8">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!formData && (isError || !product)) {
    return (
      <div className="space-y-4 max-w-xl mx-auto py-12 text-center bg-white rounded-2xl border border-slate-200 p-8">
        <Package className="w-10 h-10 text-slate-300 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Unable to Load Product</h2>
        <p className="text-xs text-slate-500">
          Product <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">{id}</code> could not be loaded. Please check your connection or return to your products list.
        </p>
        <div className="pt-2">
          <Button variant="primary" size="sm" onClick={() => navigate('/seller/products')} leftIcon={ArrowLeft}>
            Back to Products
          </Button>
        </div>
      </div>
    );
  }

  if (!formData) {
    return (
      <div className="space-y-4 w-full py-8">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const handleFieldChange = (field, value) => {
    setFormData((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'sellingPrice') {
        next.price = value;
      } else if (field === 'price') {
        next.sellingPrice = value;
      }
      return next;
    });
  };

  const handleCategoryChange = (newCat) => {
    const selectedCat = categories.find(
      (c) => String(c.id || c.categoryId) === String(newCat)
    );
    setFormData((prev) => ({
      ...prev,
      category: newCat,
      categoryId: newCat,
      categoryName: selectedCat?.name || '',
      subcategory: '',
      subcategoryId: '',
      subcategoryName: '',
      brand: '',
      brandId: '',
      brandName: '',
    }));
  };

  const handleSubcategoryChange = (newSub) => {
    const selectedSub = subcategories.find(
      (s) => String(s.id || s.subcategoryId || s.name) === String(newSub)
    );
    const resolvedSubId = selectedSub?.id || selectedSub?.subcategoryId || newSub;
    setFormData((prev) => ({
      ...prev,
      subcategory: resolvedSubId,
      subcategoryId: resolvedSubId,
      subcategoryName: selectedSub?.name || newSub,
      brand: '',
      brandId: '',
      brandName: '',
    }));
  };

  const handleSpecChange = (field, value) => {
    setFormData((prev) => {
      const nextSpecs = { ...(prev.specifications || {}) };
      if (value === undefined || value === null) {
        delete nextSpecs[field];
      } else {
        nextSpecs[field] = value;
      }
      return {
        ...prev,
        specifications: nextSpecs,
      };
    });
  };

  const isRejected =
    product?.status === 'REJECTED' ||
    product?.approvalStatus === 'REJECTED' ||
    formData?.status === 'REJECTED' ||
    formData?.approvalStatus === 'REJECTED';

  const isDeletedByAdmin =
    !isRejected && (
      formData?.status === 'DELETED_BY_ADMIN' ||
      formData?.status === 'DELETED' ||
      formData?.deletedByAdmin
    );

  const handleSave = async (e) => {
    e?.preventDefault?.();
    setSaveError('');
    const resolvedTitle = String(formData.name || formData.title || '').trim();
    if (!resolvedTitle) {
      setSaveError('Product title is required.');
      return;
    }

    const numericSellingPrice = Number(formData.sellingPrice);
    const numericMrp = formData.mrp !== '' && formData.mrp !== undefined ? Number(formData.mrp) : numericSellingPrice;
    if (isNaN(numericSellingPrice) || numericSellingPrice <= 0) {
      setSaveError('Base B2B Selling Price must be greater than 0.');
      return;
    }

    const resolvedDescription = descEditedRef.current.full
      ? formData.fullDescription
      : descEditedRef.current.short
      ? formData.shortDescription
      : formData.fullDescription || formData.shortDescription || formData.description || '';

    try {
      const updates = {
        ...formData,
        name: resolvedTitle,
        title: resolvedTitle,
        price: numericSellingPrice,
        sellingPrice: numericSellingPrice,
        mrp: isNaN(numericMrp) ? numericSellingPrice : numericMrp,
        wholesalePrice: formData.wholesalePrice !== '' && formData.wholesalePrice !== undefined ? Number(formData.wholesalePrice) : undefined,
        dealerPrice: formData.dealerPrice !== '' && formData.dealerPrice !== undefined ? Number(formData.dealerPrice) : undefined,
        moq: Math.max(1, Number(formData.moq) || 1),
        stock: Math.max(0, Number(formData.stock ?? formData.stockQty ?? 0) || 0),
        stockQty: Math.max(0, Number(formData.stockQty ?? formData.stock ?? 0) || 0),
        description: resolvedDescription,
        fullDescription: resolvedDescription,
        // When seller re-submits a rejected product, it resets to PENDING for Admin review!
        status: isRejected ? 'PENDING' : (formData.status || product?.status || 'PENDING'),
        approvalStatus: isRejected ? 'PENDING' : (formData.approvalStatus || product?.approvalStatus || 'PENDING'),
        active: isRejected ? false : Boolean(formData.active !== undefined ? formData.active : (product?.active ?? true)),
        deletedByAdmin: false,
        rejectionReason: isRejected ? null : formData.rejectionReason,
        reSubmittedAt: isRejected ? new Date().toISOString() : formData.reSubmittedAt,
        updatedAt: new Date().toISOString(),
      };

      await updateProduct(updates);
      navigate(`/seller/products/${id}`);
    } catch (err) {
      setSaveError(err?.message || 'Failed to update product in database.');
      console.warn('Product save notice:', err);
    }
  };

  return (
    <div className="space-y-6 w-full">
      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <Link to={`/seller/products/${id}`}>
            <Button variant="secondary" size="sm" leftIcon={ArrowLeft}>
              Back
            </Button>
          </Link>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">
              Edit Product: {formData.name || formData.title}
            </h1>
            <p className="text-xs text-slate-500 font-mono">SKU: {formData.sku}</p>
          </div>
        </div>

        <Button
          type="button"
          variant="primary"
          size="md"
          onClick={handleSave}
          isLoading={isUpdating}
          leftIcon={isRejected ? Send : Save}
          className={isRejected ? "bg-amber-500 hover:bg-amber-600 text-slate-950 font-black shadow-md" : ""}
        >
          {isRejected ? 'Re-submit for Approval' : 'Save Changes'}
        </Button>
      </div>

      {isRejected && (
        <div className="p-4 rounded-xl bg-amber-50 border-2 border-amber-300 text-amber-950 flex items-start gap-3 shadow-xs">
          <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-600 text-white uppercase tracking-wider">
                Rejected by Admin
              </span>
              <h4 className="font-extrabold text-sm text-slate-900">
                Action Required: Update Details & Re-submit
              </h4>
            </div>
            <p className="text-xs text-rose-950 font-semibold mt-1">
              Feedback from Compliance Team: <span className="font-normal text-rose-800">{product?.rejectionReason || formData?.rejectionReason || 'Please review your technical specifications, pricing, and product images.'}</span>
            </p>
            <p className="text-[11px] text-amber-800 mt-1">
              Correct the fields below and click <strong>"Re-submit for Approval"</strong>. This listing will return to <strong>PENDING</strong> review on the Admin compliance dashboard.
            </p>
          </div>
        </div>
      )}

      {isDeletedByAdmin && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-3 shadow-xs">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <h4 className="font-bold text-sm text-rose-950">This Product Was Deleted by Admin</h4>
            <p className="text-xs text-rose-700 mt-0.5">
              The administrator removed this listing from the marketplace. Saving updates will submit it as a newly updated listing for review.
            </p>
          </div>
        </div>
      )}

      {saveError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      <form noValidate onSubmit={handleSave} className="space-y-6">
        {/* Section 1: Basic Info */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Package className="w-4 h-4 text-emerald-600" /> Basic Details
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Product Title"
              value={formData.name || formData.title || ''}
              onChange={(e) => {
                handleFieldChange('name', e.target.value);
                handleFieldChange('title', e.target.value);
              }}
              required
            />

            <Input
              label="Product ID"
              value={formData.productId || formData.id || ''}
              onChange={(e) => handleFieldChange('productId', e.target.value)}
              disabled
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="SKU Code"
              value={formData.sku || ''}
              onChange={(e) => handleFieldChange('sku', e.target.value)}
              required
            />

            <Input
              label="HSN / SAC Code (Optional)"
              value={formData.hsnCode || formData.hsn || ''}
              onChange={(e) => {
                handleFieldChange('hsnCode', e.target.value);
                handleFieldChange('hsn', e.target.value);
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Select
              label="Category"
              placeholder="-- Select Category --"
              options={categories.map((c) => ({ value: String(c.id || c.categoryId), label: c.name }))}
              value={String(formData.categoryId || formData.category || '')}
              onChange={(e) => handleCategoryChange(e.target.value)}
              required
            />

            <Select
              label="Subcategory"
              placeholder="-- Select Subcategory --"
              options={[
                ...(formData.subcategoryId &&
                !subcategories.some(
                  (s) => String(s.id || s.subcategoryId || s.name) === String(formData.subcategoryId)
                )
                  ? [
                      {
                        value: String(formData.subcategoryId),
                        label: formData.subcategoryName || `Subcategory #${formData.subcategoryId}`,
                      },
                    ]
                  : []),
                ...subcategories.map((s) => ({
                  value: String(s.id || s.subcategoryId || s.name),
                  label: s.name,
                })),
              ]}
              value={String(formData.subcategoryId || formData.subcategory || '')}
              onChange={(e) => handleSubcategoryChange(e.target.value)}
              disabled={!categoryId}
              required
            />

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Brand <span className="text-rose-500">*</span>
              </label>
              <select
                value={formData.brand || formData.brandName || ''}
                onChange={(e) => {
                  const bName = e.target.value;
                  const bObj = brands.find(b => b.name === bName || String(b.id) === bName || String(b.brandId) === bName);
                  setFormData((prev) => ({
                    ...prev,
                    brand: bName,
                    brandName: bName,
                    brandId: bObj?.id || bObj?.brandId || prev.brandId,
                  }));
                }}
                disabled={!subcategoryId && !formData.brand}
                className="w-full py-2.5 px-3 bg-slate-50 border border-slate-300 focus:border-emerald-600 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none disabled:opacity-50 transition-all"
              >
                <option value="">
                  {!subcategoryId
                    ? 'Select subcategory first'
                    : brands.length === 0
                    ? 'No eligible brands available'
                    : '-- Select Brand --'}
                </option>
                {formData.brand && !brands.some(b => b.name === formData.brand) && (
                  <option value={formData.brand}>{formData.brand} (Current)</option>
                )}
                {brands.map((b) => (
                  <option key={b.id || b.brandId} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Textarea
            label="Short Description (Optional)"
            rows={2}
            value={formData.shortDescription || ''}
            onChange={(e) => {
              descEditedRef.current.short = true;
              handleFieldChange('shortDescription', e.target.value);
            }}
          />

          <Textarea
            label="Full Technical Description (Optional)"
            rows={4}
            value={formData.fullDescription || ''}
            onChange={(e) => {
              descEditedRef.current.full = true;
              handleFieldChange('fullDescription', e.target.value);
            }}
          />
        </div>

        {/* Section 2: Media */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ImageIcon className="w-4 h-4 text-emerald-600" /> Product Media & Brochures
          </h3>
          <ImageUploader
            images={formData.images || []}
            onChange={(imgs) => handleFieldChange('images', imgs)}
          />

          <Input
            label="Video URL (Optional)"
            placeholder="https://youtube.com/watch?v=..."
            value={formData.videoUrl || ''}
            onChange={(e) => handleFieldChange('videoUrl', e.target.value)}
          />

          <Input
            label="Brochure / Technical Datasheet URL (Optional)"
            placeholder="https://..."
            value={formData.brochureUrl || ''}
            onChange={(e) => handleFieldChange('brochureUrl', e.target.value)}
          />
        </div>

        {/* Section 3: Technical Specifications */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-600" /> Dynamic Technical Specifications
          </h3>
          <DynamicSpecRenderer
            categoryId={formData.category}
            values={formData.specifications}
            onChange={handleSpecChange}
          />
        </div>

        {/* Section 4: Pricing & Tiers */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald-600" /> Commercial Pricing & Quantity Tiers
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Maximum Retail Price (MRP)"
              type="number"
              prefix="₹"
              value={formData.mrp}
              onChange={(e) => handleFieldChange('mrp', e.target.value === '' ? '' : Number(e.target.value))}
              required
            />

            <Input
              label="Base B2B Selling Price"
              type="number"
              prefix="₹"
              value={formData.sellingPrice}
              onChange={(e) => handleFieldChange('sellingPrice', e.target.value === '' ? '' : Number(e.target.value))}
              required
            />

            <Select
              label="Unit of Measure"
              options={
                formData.unit && !UNITS.some((u) => u.value === formData.unit)
                  ? [{ value: formData.unit, label: formData.unit }, ...UNITS]
                  : UNITS
              }
              value={formData.unit}
              onChange={(e) => handleFieldChange('unit', e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Input
              label="Wholesale Rate"
              type="number"
              prefix="₹"
              value={formData.wholesalePrice}
              onChange={(e) => handleFieldChange('wholesalePrice', Number(e.target.value))}
            />

            <Input
              label="Dealer Rate"
              type="number"
              prefix="₹"
              value={formData.dealerPrice}
              onChange={(e) => handleFieldChange('dealerPrice', Number(e.target.value))}
            />

            <Input
              label="Minimum Order Qty (MOQ)"
              type="number"
              value={formData.moq}
              onChange={(e) => handleFieldChange('moq', Number(e.target.value))}
              required
            />

            <Select
              label="GST Tax Rate"
              options={GST_RATES}
              value={formData.gstRate}
              onChange={(e) => handleFieldChange('gstRate', Number(e.target.value))}
              required
            />
          </div>

          <PricingTierEditor
            tiers={formData.pricingTiers}
            onChange={(tiers) => handleFieldChange('pricingTiers', tiers)}
            unit={formData.unit}
            basePrice={formData.sellingPrice}
          />
        </div>

        {/* Section: Physical Dimensions & Freight */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Package className="w-4 h-4 text-amber-600" /> Physical Dimensions & Freight (Optional)
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
            <Input
              label="Thickness (mm)"
              type="number"
              placeholder="e.g. 18"
              value={formData.thicknessMm ?? ''}
              onChange={(e) => handleFieldChange('thicknessMm', e.target.value ? Number(e.target.value) : null)}
              helperText="For sheet goods / tiles"
            />

            <Input
              label="Length (mm)"
              type="number"
              placeholder="e.g. 2440"
              value={formData.lengthMm ?? ''}
              onChange={(e) => handleFieldChange('lengthMm', e.target.value ? Number(e.target.value) : null)}
              helperText="Total length"
            />

            <Input
              label="Width (mm)"
              type="number"
              placeholder="e.g. 1220"
              value={formData.widthMm ?? ''}
              onChange={(e) => handleFieldChange('widthMm', e.target.value ? Number(e.target.value) : null)}
              helperText="Total width"
            />

            <Input
              label="Height (mm)"
              type="number"
              placeholder="e.g. 100"
              value={formData.heightMm ?? ''}
              onChange={(e) => handleFieldChange('heightMm', e.target.value ? Number(e.target.value) : null)}
              helperText="Total height"
            />

            <Input
              label="Weight (kg)"
              type="number"
              step="0.01"
              placeholder="e.g. 32.5"
              value={formData.weightKg ?? ''}
              onChange={(e) => handleFieldChange('weightKg', e.target.value ? Number(e.target.value) : null)}
              helperText="Gross weight"
            />
          </div>
        </div>

        {/* Section 5: Inventory & Stock */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Package className="w-4 h-4 text-emerald-600" /> Stock & Inventory
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label={`Current Stock (${formData.unit || 'Piece'})`}
              type="number"
              value={formData.stock ?? formData.stockQty ?? 0}
              onChange={(e) => {
                const val = Number(e.target.value);
                handleFieldChange('stock', val);
                handleFieldChange('stockQty', val);
              }}
              required
            />

            <Input
              label="Low Stock Threshold (Optional)"
              type="number"
              value={formData.lowStockThreshold ?? ''}
              onChange={(e) => handleFieldChange('lowStockThreshold', e.target.value ? Number(e.target.value) : null)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <Input
              label="Batch Number (Optional)"
              placeholder="e.g. B-2026/LOT-8841"
              value={formData.batchNumber || ''}
              onChange={(e) => handleFieldChange('batchNumber', e.target.value)}
            />

            <Input
              label="Heat / Melt Number (Optional)"
              placeholder="e.g. TATA/HEAT-9042"
              value={formData.heatNumber || ''}
              onChange={(e) => handleFieldChange('heatNumber', e.target.value)}
              helperText="Optional for steel and metals (not required for cement, PVC, etc.)"
            />
          </div>
        </div>

        <ShippingInventoryFields value={formData} onChange={handleFieldChange} />

        <div className="flex justify-end gap-3 pt-4">
          <Button variant="secondary" onClick={() => navigate('/seller/products')}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isUpdating}
            leftIcon={isRejected ? Send : Save}
            className={isRejected ? "bg-amber-500 hover:bg-amber-600 text-slate-950 font-black shadow-md" : ""}
          >
            {isRejected ? 'Re-submit for Approval' : 'Save All Updates'}
          </Button>
        </div>
      </form>
    </div>
  );
}

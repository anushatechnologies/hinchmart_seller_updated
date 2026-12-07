import { apiClient, delay, USE_MOCK_API, canAccessSellerApi, markSellerApiForbidden } from './apiClient.js';
import { db } from '../mock/db.js';
import { getCleanProductImages } from '../utils/productImages.js';
import { categoryService } from './category.service.js';
import { INITIAL_PRODUCTS } from '../mock/seedData.js';
import { uploadService } from './upload.service.js';

/**
 * Intelligently extracts or parses physical dimensions and weight from specifications
 * or explicit dimension inputs. Supports formats like:
 * - "18 × 18 × 6 cm", "2440 x 1220 x 18 mm", "2.4 x 1.2 m", "18mm"
 * - "1.3 kg", "500 g", "1.22", "32.5 kg"
 */
export function normalizeBackendUnit(rawUnit = 'PIECE') {
  const validUnit = String(rawUnit || 'PIECE').trim().toUpperCase();
  if (validUnit === 'PIECES' || validUnit === 'PIECE' || validUnit === 'PCS' || validUnit === 'UNIT') return 'PIECE';
  if (validUnit === 'SHEETS' || validUnit === 'SHEET') return 'SHEET';
  if (validUnit === 'METERS' || validUnit === 'METER' || validUnit === 'M' || validUnit.includes('METER')) return 'METER';
  if (validUnit === 'KGS' || validUnit === 'KG') return 'KG';
  if (validUnit.includes('BOX')) return 'BOX';
  if (validUnit.includes('BAG')) return 'BAG';
  return validUnit || 'PIECE';
}

export function extractDimensionsFromSpecs(specs = {}, explicitDims = {}) {
  let length = explicitDims.lengthMm ?? explicitDims.length_mm ?? explicitDims.length ?? explicitDims.packedLengthMm ?? explicitDims.packed_length_mm;
  let width = explicitDims.widthMm ?? explicitDims.width_mm ?? explicitDims.width ?? explicitDims.packedWidthMm ?? explicitDims.packed_width_mm;
  let height = explicitDims.heightMm ?? explicitDims.height_mm ?? explicitDims.height ?? explicitDims.packedHeightMm ?? explicitDims.packed_height_mm;
  let thickness = explicitDims.thicknessMm ?? explicitDims.thickness_mm ?? explicitDims.thickness;
  let weight = explicitDims.weightKg ?? explicitDims.weight_kg ?? explicitDims.weight ?? explicitDims.packedWeightKg ?? explicitDims.packed_weight_kg;

  const s = specs || {};

  // Extract weight if not explicitly provided
  if (weight === undefined || weight === null || weight === '') {
    const rawWeight = s['Weight'] || s['weight'] || s['Gross Weight'] || s['gross_weight'] || s['GrossWeight'] || s['Net Weight'] || s['net_weight'];
    if (rawWeight !== undefined && rawWeight !== null) {
      const match = String(rawWeight).match(/([\d.]+)\s*(kg|g|gm|grams)?/i);
      if (match) {
        let val = parseFloat(match[1]);
        const unit = (match[2] || '').toLowerCase();
        if (unit === 'g' || unit === 'gm' || unit === 'grams') {
          val = val / 1000;
        }
        if (!isNaN(val) && val > 0) weight = val;
      }
    }
  }

  // Extract thickness if not explicitly provided
  if (thickness === undefined || thickness === null || thickness === '') {
    const rawThick = s['Thickness'] || s['thickness'] || s['Thickness (mm)'] || s['thickness_mm'];
    if (rawThick !== undefined && rawThick !== null) {
      const match = String(rawThick).match(/([\d.]+)\s*(mm|cm)?/i);
      if (match) {
        let val = parseFloat(match[1]);
        const unit = (match[2] || '').toLowerCase();
        if (unit === 'cm') val = val * 10;
        if (!isNaN(val) && val > 0) thickness = Math.round(val);
      }
    }
  }

  // Extract dimensions (length, width, height) if not explicitly provided
  if (
    (length === undefined || length === null || length === '') &&
    (width === undefined || width === null || width === '')
  ) {
    const rawDim = s['Dimensions'] || s['dimensions'] || s['Size'] || s['size'] || s['Dimension'] || s['dimension'];
    if (rawDim !== undefined && rawDim !== null) {
      const dimStr = String(rawDim);
      const isCm = /cm/i.test(dimStr);
      const isM = /\bm\b|meter/i.test(dimStr) && !/mm/i.test(dimStr);
      const multiplier = isCm ? 10 : (isM ? 1000 : 1);

      const parts = dimStr.split(/[×xX*]/).map((p) => p.replace(/[^\d.]/g, '').trim()).filter(Boolean);
      if (parts.length >= 2) {
        const l = parseFloat(parts[0]);
        const w = parseFloat(parts[1]);
        const h = parts[2] ? parseFloat(parts[2]) : undefined;
        if (!isNaN(l) && l > 0) length = Math.round(l * multiplier);
        if (!isNaN(w) && w > 0) width = Math.round(w * multiplier);
        if (h !== undefined && !isNaN(h) && h > 0) height = Math.round(h * multiplier);
      }
    }
  }

  return {
    length: length !== undefined && length !== '' && length !== null && !isNaN(Number(length)) ? Number(length) : null,
    width: width !== undefined && width !== '' && width !== null && !isNaN(Number(width)) ? Number(width) : null,
    height: height !== undefined && height !== '' && height !== null && !isNaN(Number(height)) ? Number(height) : null,
    thickness: thickness !== undefined && thickness !== '' && thickness !== null && !isNaN(Number(thickness)) ? Number(thickness) : null,
    weight: weight !== undefined && weight !== '' && weight !== null && !isNaN(Number(weight)) ? Number(weight) : null,
  };
}

/**
 * Normalizes a seller-owned product item
 */
export function normalizeSellerProduct(p) {
  if (!p) return null;
  const rawId = p.productId ?? p.id;
  let productId = rawId;
  if (typeof rawId === 'string' && rawId.startsWith('sp_')) {
    const parsed = parseInt(rawId.replace('sp_', ''), 10);
    productId = !isNaN(parsed) ? parsed : rawId;
  } else if (typeof rawId === 'string' && !isNaN(parseInt(rawId, 10))) {
    productId = parseInt(rawId, 10);
  } else if (typeof rawId === 'number') {
    productId = rawId;
  }
  const title = p.title || p.name || '';
  const price = Number(p.price ?? p.sellingPrice ?? 0);
  const mrp = Number(p.mrp ?? (price ? Math.round(price * 1.12) : 0));
  const stockQty = Number(p.stockQty ?? p.stock ?? 0);
  const slug = p.slug || (title ? title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : `prod-${productId}`);
  const hsn = String(p.hsn || p.hsnCode || '');
  const gstRate = Number(p.gstRate ?? p.gst ?? 18);
  
  const images = getCleanProductImages(p);

  const approval = String(p.approvalStatus || '').toUpperCase();
  const rawStatus = String(p.status || '').toUpperCase();
  const isActive = Boolean(p.active);

  const isDeletedByAdmin =
    approval === 'DELETED_BY_ADMIN' ||
    rawStatus === 'DELETED_BY_ADMIN' ||
    Boolean(p.deletedByAdmin);

  const isApproved =
    approval === 'APPROVED' ||
    rawStatus === 'APPROVED' ||
    rawStatus === 'ACTIVE' ||
    rawStatus === 'LIVE' ||
    isActive;

  let status = 'PENDING';
  if (approval === 'REJECTED' || rawStatus === 'REJECTED') {
    status = 'REJECTED';
  } else if (isDeletedByAdmin) {
    status = 'DELETED_BY_ADMIN';
  } else if (isApproved) {
    status = 'APPROVED';
  } else if (approval === 'INACTIVE' || rawStatus === 'INACTIVE') {
    status = 'INACTIVE';
  } else {
    // Strictly PENDING unless explicitly approved by admin
    status = 'PENDING';
  }

  const bulkPricingTiers = (Array.isArray(p.bulkPricingTiers) ? p.bulkPricingTiers : (p.pricingTiers || [])).map((t, idx) => ({
    tierId: t.tierId || idx + 1,
    minQty: Number(t.minQty || 1),
    maxQty: t.maxQty !== null && t.maxQty !== undefined ? Number(t.maxQty) : null,
    price: Number(t.price ?? t.pricePerUnit ?? 0),
    discountPercentage: Number(t.discountPercentage ?? t.discount ?? 0),
    discount: Number(t.discount ?? t.discountPercentage ?? 0),
  }));

  const categoryId = Number(p.categoryId) || null;
  const subcategoryId = Number(p.subcategoryId) || null;
  const brandId = Number(p.brandId) || null;

  // Robust parsing for specifications in all possible formats (object, JSON string, array, specs/attributes)
  let rawSpecs = p.specifications ?? p.specs ?? p.technicalSpecifications ?? p.attributes ?? {};
  if (typeof rawSpecs === 'string') {
    try {
      rawSpecs = JSON.parse(rawSpecs);
    } catch (_) {
      const parsedMap = {};
      rawSpecs.split(',').forEach((part) => {
        const [k, ...v] = part.split(':');
        if (k && v.length) parsedMap[k.trim()] = v.join(':').trim();
      });
      rawSpecs = Object.keys(parsedMap).length > 0 ? parsedMap : {};
    }
  }
  if (Array.isArray(rawSpecs)) {
    const converted = {};
    rawSpecs.forEach((item) => {
      const k = item?.key || item?.name || item?.attributeName || item?.label;
      if (k) converted[k] = item?.value ?? item?.val ?? '';
    });
    rawSpecs = converted;
  }
  const specifications = typeof rawSpecs === 'object' && rawSpecs !== null ? rawSpecs : {};

  const rawThickness = p.thicknessMm ?? p.thickness_mm ?? p.thickness ?? null;
  const rawLength = p.lengthMm ?? p.length_mm ?? p.length ?? null;
  const rawWidth = p.widthMm ?? p.width_mm ?? p.width ?? null;
  const rawHeight = p.heightMm ?? p.height_mm ?? p.height ?? null;
  const rawWeight = p.weightKg ?? p.weight_kg ?? p.weight ?? null;

  const resolvedDims = extractDimensionsFromSpecs(specifications, {
    lengthMm: rawLength,
    widthMm: rawWidth,
    heightMm: rawHeight,
    thicknessMm: rawThickness,
    weightKg: rawWeight,
  });

  const finalLengthMm = resolvedDims.length;
  const finalWidthMm = resolvedDims.width;
  const finalHeightMm = resolvedDims.height;
  const finalThicknessMm = resolvedDims.thickness;
  const finalWeightKg = resolvedDims.weight;
  const finalWeightGrams = p.weightGrams ?? p.weight_grams ?? (finalWeightKg ? Math.round(finalWeightKg * 1000) : null);

  return {
    ...p,
    id: productId,
    productId,
    sellerId: p.sellerId || p.vendorId || null,
    vendorId: p.vendorId || p.sellerId || null,
    name: title,
    title,
    slug,
    sku: p.sku || `SKU-${productId}`,
    hsn,
    hsnCode: hsn,
    gstRate,
    gst: gstRate,
    description: p.description || '',
    price,
    sellingPrice: price,
    mrp,
    unit: p.unit || 'Pieces',
    moq: Number(p.moq || 1),
    stock: stockQty,
    stockQty,
    is24HourDelivery: Boolean(p.is24HourDelivery),
    thicknessMm: finalThicknessMm,
    thickness_mm: finalThicknessMm,
    thickness: finalThicknessMm,
    lengthMm: finalLengthMm,
    length_mm: finalLengthMm,
    length: finalLengthMm,
    widthMm: finalWidthMm,
    width_mm: finalWidthMm,
    width: finalWidthMm,
    heightMm: finalHeightMm,
    height_mm: finalHeightMm,
    height: finalHeightMm,
    weightKg: finalWeightKg,
    weight_kg: finalWeightKg,
    weight: finalWeightKg,
    weightGrams: finalWeightGrams,
    weight_grams: finalWeightGrams,
    // Packed (shipping) size is its own data; never copy the product size into it
    packedLengthMm: p.packedLengthMm ?? p.packed_length_mm ?? null,
    packedWidthMm: p.packedWidthMm ?? p.packed_width_mm ?? null,
    packedHeightMm: p.packedHeightMm ?? p.packed_height_mm ?? null,
    packedWeightKg: p.packedWeightKg ?? p.packed_weight_kg ??
      (p.packedWeightGrams ?? p.packed_weight_grams ? Number(p.packedWeightGrams ?? p.packed_weight_grams) / 1000 : null),
    packedDimensionsVerified: Boolean(p.packedDimensionsVerified ?? p.packed_dimensions_verified),
    lowStockThreshold: p.lowStockThreshold ?? p.low_stock_threshold ?? null,
    warehouseId: p.warehouseId ?? p.warehouse_id ?? null,
    active: p.active !== undefined ? Boolean(p.active) : status === 'APPROVED',
    status, // PENDING | APPROVED | REJECTED | INACTIVE | DELETED_BY_ADMIN
    approvalStatus: status === 'APPROVED' ? 'APPROVED' : (status === 'REJECTED' ? 'REJECTED' : (status === 'INACTIVE' ? 'INACTIVE' : (status === 'DELETED_BY_ADMIN' ? 'DELETED_BY_ADMIN' : 'PENDING'))),
    deletedByAdmin: Boolean(p.deletedByAdmin || status === 'DELETED_BY_ADMIN'),
    rejectionReason: p.rejectionReason || null,
    brand: p.brandName || p.brand || 'Brand',
    brandName: p.brandName || p.brand || 'Brand',
    brandId,
    category: p.categoryName || p.category || 'Category',
    categoryName: p.categoryName || p.category || 'Category',
    categoryId,
    subcategory: p.subcategoryName || p.subcategory || 'Subcategory',
    subcategoryName: p.subcategoryName || p.subcategory || 'Subcategory',
    subcategoryId,
    images,
    image: images[0] || null,
    imageUrl: images[0] || null,
    bulkPricingTiers,
    pricingTiers: bulkPricingTiers,
    specifications,
    specs: specifications,
    createdAt: p.createdAt || new Date().toISOString(),
    updatedAt: p.updatedAt || new Date().toISOString(),
  };
}

/**
 * Picks the shipping-size and stock-setting fields of SellerProductCreateRequest that are present:
 * packedLengthMm, packedWidthMm, packedHeightMm, packedWeightKg / packedWeightGrams, lowStockThreshold, warehouseId.
 * Empty values are omitted so a partial update never wipes them.
 */
export function pickShippingAndStockFields(src = {}) {
  const out = {};
  const num = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? undefined : Number(v));
  const fields = {
    packedLengthMm: src.packedLengthMm ?? src.packed_length_mm,
    packedWidthMm: src.packedWidthMm ?? src.packed_width_mm,
    packedHeightMm: src.packedHeightMm ?? src.packed_height_mm,
    packedWeightKg: src.packedWeightKg ?? src.packed_weight_kg,
    packedWeightGrams: src.packedWeightGrams ?? src.packed_weight_grams,
    lowStockThreshold: src.lowStockThreshold ?? src.low_stock_threshold,
    warehouseId: src.warehouseId ?? src.warehouse_id,
  };
  Object.entries(fields).forEach(([k, v]) => {
    const n = num(String(v ?? '').replace(/^wh_/, ''));
    if (n !== undefined && n >= 0) out[k] = k === 'warehouseId' || k === 'lowStockThreshold' ? Math.round(n) : n;
  });
  if (out.packedWeightKg !== undefined && out.packedWeightGrams === undefined) {
    out.packedWeightGrams = Math.round(out.packedWeightKg * 1000);
  }
  if (out.warehouseId === 0) delete out.warehouseId;
  return out;
}

export function resolveNumericSellerId(rawId) {
  const sanitize = (id) => {
    if (typeof id === 'number' && id > 0 && id <= 2147483647) return id;
    if (typeof id === 'string') {
      const clean = id.replace(/^seller_/, '').trim();
      const parsed = parseInt(clean, 10);
      if (!isNaN(parsed) && parsed > 0 && parsed <= 2147483647) return parsed;
    }
    return null;
  };

  const fromRaw = sanitize(rawId);
  if (fromRaw) return fromRaw;

  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
  const fromStored = sanitize(stored);
  if (fromStored) return fromStored;

  const currentSeller = db.getSeller();
  const fromSeller = sanitize(currentSeller?.sellerId) || sanitize(currentSeller?.id);
  if (fromSeller) return fromSeller;

  const localAuth = db.getAuth();
  const fromAuth = sanitize(localAuth?.user?.sellerId) || sanitize(localAuth?.user?.id);
  if (fromAuth) return fromAuth;

  return null;
}

export const sellerProductService = {
  /**
   * 4.1 GET /api/seller/products (List Seller Products)
   * Query Parameters: search, category, brand, status, stockStatus, sortBy, page, limit
   */
  async getSellerProducts(filters = {}) {
    const currentSeller = db.getSeller();
    const storedSellerId = typeof localStorage !== 'undefined'
      ? (localStorage.getItem('sellerId') || localStorage.getItem('hinchmart_active_seller_id') || localStorage.getItem('hinchmart_seller_id'))
      : null;
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id;
    if (!rawSellerId) {
      return [];
    }
    const cleanId = String(rawSellerId).replace(/^seller_/, '').trim();
    const sellerId = `seller_${cleanId}`;
    const numCleanId = Number(cleanId) || 0;
    const numericSellerId = resolveNumericSellerId(rawSellerId) || 0;

    const isOwner = (p) => {
      if (!p) return false;
      // Never include mock dummy seed products (prod_1 to prod_12)
      if (typeof p.id === 'string' && /^prod_\d+$/i.test(p.id)) return false;
      if (p.id === 735 || p.id === 736 || p.productId === 735 || p.productId === 736) return false;

      const pSellerId = String(p.sellerId || p.seller_id || p.vendorId || p.vendor_id || '').replace(/^seller_/, '').trim().toLowerCase();
      // STRICT: Must have sellerId and it must NOT be admin
      if (!pSellerId || pSellerId === 'admin') return false;

      const currentClean = cleanId.toLowerCase();
      const numPSeller = Number(pSellerId);
      return (
        pSellerId === currentClean ||
        (numCleanId > 0 && numPSeller === numCleanId) ||
        (numericSellerId > 0 && numPSeller === numericSellerId)
      );
    };

    // 1. In mock mode, load local store. In live mode, backend database is authoritative.
    const localList = USE_MOCK_API
      ? (db.getSellerProducts(cleanId) || []).map((p) => normalizeSellerProduct({ ...p, sellerId }))
      : [];

    // 2. Fetch live products from backend without redundant parallel requests
    let liveSellerProducts = [];
    let livePublicProducts = [];
    if (!USE_MOCK_API) {
      try {
        let sellerFetchSucceeded = false;
        if (canAccessSellerApi('/api/seller/products')) {
          try {
            // GET /api/seller/products?page=&limit= -> { success, total, page, limit, data: [...] }
            // Walk every page so sellers with more than one page of products see all of them.
            const PAGE_SIZE = 100;
            const MAX_PAGES = 50;
            let page = 1;
            let total = Infinity;
            do {
              const sellerRes = await apiClient.get('/api/seller/products', {
                params: { page, limit: PAGE_SIZE },
                timeout: 15000,
              });
              const rawSeller = sellerRes?.data?.data || sellerRes?.data;
              const batch = Array.isArray(rawSeller)
                ? rawSeller
                : (rawSeller?.products || rawSeller?.items || []);
              liveSellerProducts.push(...batch);
              const reportedTotal = Number(sellerRes?.data?.total);
              total = Number.isFinite(reportedTotal) && reportedTotal >= 0
                ? reportedTotal
                : (batch.length === PAGE_SIZE ? Infinity : liveSellerProducts.length);
              if (batch.length === 0) break;
              page += 1;
            } while (liveSellerProducts.length < total && page <= MAX_PAGES);
            sellerFetchSucceeded = true;
          } catch (sellerErr) {
            // Keep the pages that already loaded if a later page fails
            if (liveSellerProducts.length > 0) sellerFetchSucceeded = true;
            if (sellerErr?.response?.status === 403) {
              markSellerApiForbidden('/api/seller/products');
            }
          }
        }

        // Only fall back to public catalog query if seller endpoint failed/forbidden
        if (!sellerFetchSucceeded) {
          const pubRes = await apiClient.get('/api/products', { params: { limit: 100 }, timeout: 5000 });
          const rawPub = pubRes?.data?.data || pubRes?.data;
          livePublicProducts = Array.isArray(rawPub) ? rawPub : (rawPub?.products || rawPub?.items || []);
        }
      } catch (err) {
        console.warn('Live catalog fetch notice:', err?.message);
      }
    }

    // Index live products for O(1) matching by ID, SKU, and normalized Title
    const liveById = new Map();
    const liveBySku = new Map();
    const liveByTitle = new Map();

    const registerLive = (lp) => {
      if (!lp) return;
      const pid = String(lp.productId ?? lp.id ?? '').trim();
      const sku = String(lp.sku ?? '').trim().toLowerCase();
      const title = String(lp.title ?? lp.name ?? '').trim().toLowerCase();
      if (pid) liveById.set(pid, lp);
      if (sku) liveBySku.set(sku, lp);
      if (title) liveByTitle.set(title, lp);
    };

    liveSellerProducts.forEach(registerLive);
    livePublicProducts.forEach(registerLive);

    const deletedIds = db.getDeletedProductIds();
    const activeLocalList = [];

    // 3. Synchronously check each local product against live backend catalog
    await Promise.all(
      localList.map(async (p) => {
        const pIdStr = String(p.id ?? p.productId ?? '').trim();
        const pSku = String(p.sku ?? '').trim().toLowerCase();
        const pTitle = String(p.title ?? p.name ?? '').trim().toLowerCase();
        const numericId = Number(p.productId || (Number.isInteger(Number(p.id)) ? p.id : 0));

        if (deletedIds.has(pIdStr) || (p.productId && deletedIds.has(String(p.productId)))) {
          return;
        }

        let match = liveById.get(pIdStr);
        if (!match) {
          match = (pSku ? liveBySku.get(pSku) : null) || (pTitle ? liveByTitle.get(pTitle) : null);
        }

        // If product is REJECTED, preserve its REJECTED status so seller can edit and re-upload!
        const curStatus = String(p.status || p.approvalStatus || '').toUpperCase();
        if (curStatus === 'REJECTED') {
          p.status = 'REJECTED';
          p.approvalStatus = 'REJECTED';
          p.deletedByAdmin = false;
          p.active = false;
          p.rejectionReason = p.rejectionReason || 'Product specifications and details require revision. Please edit details and re-submit for admin approval.';
          activeLocalList.push(p);
          return;
        }

        // If product was previously approved but missing from the live batch:
        // Check if still accessible on backend or if admin updated status to REJECTED
        if (!match && !USE_MOCK_API && numericId > 0 && numericId <= 2147483647 && (p.status === 'APPROVED' || p.approvalStatus === 'APPROVED')) {
          try {
            const singleRes = await apiClient.get(`/api/products/${numericId}`, { timeout: 5000 });
            const singleData = singleRes?.data?.data || singleRes?.data;
            if (singleData && (singleData.id || singleData.productId)) {
              match = singleData;
            } else {
              // Missing from public catalog -> mark as REJECTED so seller can review and re-submit
              p.status = 'REJECTED';
              p.approvalStatus = 'REJECTED';
              p.deletedByAdmin = false;
              p.active = false;
              p.rejectionReason = p.rejectionReason || 'Product is not active in the live catalog. Please review and re-submit.';
              db.updateSellerProduct(cleanId, p.id, {
                status: 'REJECTED',
                approvalStatus: 'REJECTED',
                deletedByAdmin: false,
                active: false,
                rejectionReason: p.rejectionReason,
              });
              activeLocalList.push(p);
              return;
            }
          } catch (checkErr) {
            // 404 from public endpoint means product was rejected or unapproved on backend!
            // NEVER mark as DELETED_BY_ADMIN; keep as REJECTED so seller can edit and re-upload!
            p.status = 'REJECTED';
            p.approvalStatus = 'REJECTED';
            p.deletedByAdmin = false;
            p.active = false;
            p.rejectionReason = p.rejectionReason || 'Product details require revision. Please edit details and re-submit for admin approval.';
            db.updateSellerProduct(cleanId, p.id, {
              status: 'REJECTED',
              approvalStatus: 'REJECTED',
              deletedByAdmin: false,
              active: false,
              rejectionReason: p.rejectionReason,
            });
            activeLocalList.push(p);
            return;
          }
        }

        if (match) {
          const matchApproval = String(match.approvalStatus || '').toUpperCase();
          const matchRawStatus = String(match.status || '').toUpperCase();
          const isMatchApproved =
            matchApproval === 'APPROVED' ||
            matchRawStatus === 'APPROVED' ||
            matchRawStatus === 'ACTIVE' ||
            matchRawStatus === 'LIVE' ||
            Boolean(match.active);

          if (isMatchApproved) {
            p.status = 'APPROVED';
            p.approvalStatus = 'APPROVED';
            p.active = true;
          } else if (matchApproval === 'REJECTED' || matchRawStatus === 'REJECTED') {
            p.status = 'REJECTED';
            p.approvalStatus = 'REJECTED';
            p.active = false;
            if (match.rejectionReason) p.rejectionReason = match.rejectionReason;
          } else if (matchApproval === 'INACTIVE' || matchRawStatus === 'INACTIVE') {
            p.status = 'INACTIVE';
            p.approvalStatus = 'INACTIVE';
            p.active = false;
          } else {
            p.status = 'PENDING';
            p.approvalStatus = 'PENDING';
            p.active = false;
          }

          if (match.productId || match.id) {
            const realId = Number(match.productId || match.id);
            if (realId) {
              p.productId = realId;
              p.id = realId;
            }
          }
          if (match.sellerId) {
            p.sellerId = match.sellerId;
          }
          if (USE_MOCK_API) {
            db.updateSellerProduct(cleanId, p.id, {
              status: p.status,
              approvalStatus: p.approvalStatus,
              active: p.active,
              id: p.id,
              productId: p.productId,
            });
          }
        }

        activeLocalList.push(p);
      })
    );

    // 4. Collect live products that explicitly belong to this seller ID
    const backendSellerList = [];

    // From dedicated seller endpoint (ensure seller ownership)
    liveSellerProducts.forEach((lp) => {
      const lpSellerId = String(lp.sellerId || lp.vendorId || '').replace(/^seller_/, '').trim();
      const numLpSeller = Number(lpSellerId);
      const isDifferentSeller = lpSellerId && (lpSellerId !== cleanId && (!numCleanId || numLpSeller !== numCleanId) && (!numericSellerId || numLpSeller !== numericSellerId));
      if (!isDifferentSeller) {
        backendSellerList.push(normalizeSellerProduct({ ...lp, sellerId: cleanId }));
      }
    });

    // From public catalog
    livePublicProducts.forEach((lp) => {
      const lpSellerId = String(lp.sellerId || lp.vendorId || '').replace(/^seller_/, '').trim();
      const numLpSeller = Number(lpSellerId);
      const isOwnerSeller =
        (lpSellerId && lpSellerId === cleanId) ||
        (numCleanId > 0 && numLpSeller === numCleanId) ||
        (numericSellerId > 0 && numLpSeller === numericSellerId);

      if (isOwnerSeller) {
        const lpApproval = String(lp.approvalStatus || '').toUpperCase();
        const lpRawStatus = String(lp.status || '').toUpperCase();
        const isLpApproved =
          lpApproval === 'APPROVED' ||
          lpRawStatus === 'APPROVED' ||
          lpRawStatus === 'ACTIVE' ||
          lpRawStatus === 'LIVE' ||
          Boolean(lp.active);

        const finalStatus = isLpApproved
          ? 'APPROVED'
          : (lpApproval === 'REJECTED' || lpRawStatus === 'REJECTED'
            ? 'REJECTED'
            : (lpApproval === 'INACTIVE' || lpRawStatus === 'INACTIVE' ? 'INACTIVE' : 'PENDING'));

        backendSellerList.push(normalizeSellerProduct({
          ...lp,
          status: finalStatus,
          approvalStatus: finalStatus,
          active: finalStatus === 'APPROVED',
          sellerId: cleanId,
        }));
      }
    });

    const mergedMap = new Map();

    // Helper to find existing matching key in mergedMap
    const findExistingKey = (p) => {
      const idKey = String(p.id ?? p.productId ?? '').trim().toLowerCase();
      if (idKey && mergedMap.has(idKey)) return idKey;
      const skuKey = String(p.sku || '').trim().toLowerCase();
      if (skuKey && skuKey !== '—' && mergedMap.has(skuKey)) return skuKey;
      const titleKey = String(p.title || p.name || '').trim().toLowerCase();
      if (titleKey && mergedMap.has(titleKey)) return titleKey;
      return null;
    };

    // Add authoritative live backend products first
    backendSellerList.forEach((p) => {
      const pIdStr = String(p.id ?? p.productId ?? '');
      if (deletedIds.has(pIdStr)) return;
      const key = String(p.id || p.productId || p.sku || p.title).trim().toLowerCase();
      mergedMap.set(key, p);
      if (p.sku && p.sku !== '—') mergedMap.set(String(p.sku).trim().toLowerCase(), p);
      if (p.title) mergedMap.set(String(p.title).trim().toLowerCase(), p);
    });

    // Add active local items, retaining deleted-by-admin notice with seller dismiss option
    activeLocalList.forEach((p) => {
      const pIdStr = String(p.id ?? p.productId ?? '');
      if (deletedIds.has(pIdStr)) return;

      const matchedKey = findExistingKey(p);
      if (matchedKey) {
        const existing = mergedMap.get(matchedKey);
        if (p.status === 'DELETED_BY_ADMIN' || p.deletedByAdmin) {
          mergedMap.set(matchedKey, {
            ...existing,
            ...p,
            status: 'DELETED_BY_ADMIN',
            approvalStatus: 'DELETED_BY_ADMIN',
            deletedByAdmin: true,
            active: false,
          });
        } else {
          // Live backend status takes priority (e.g. PENDING over old local REJECTED)
          const userImgs = getCleanProductImages(p);
          const backendImgs = getCleanProductImages(existing);
          const finalImgs = userImgs.length > 0 ? userImgs : backendImgs;
          mergedMap.set(matchedKey, {
            ...p,
            ...existing,
            images: finalImgs,
            imageUrl: finalImgs[0] || null,
            image: finalImgs[0] || null,
          });
        }
      } else {
        if (p.status === 'DELETED_BY_ADMIN' || p.approvalStatus === 'DELETED_BY_ADMIN' || p.deletedByAdmin) {
          const key = String(p.id || p.productId || p.sku || p.title).trim().toLowerCase();
          mergedMap.set(key, {
            ...p,
            status: 'DELETED_BY_ADMIN',
            approvalStatus: 'DELETED_BY_ADMIN',
            deletedByAdmin: true,
            active: false,
          });
          return;
        }

        const isBackendId = Number.isInteger(Number(p.id)) && Number(p.id) > 0;
        const isProdBackendId = Number.isInteger(Number(p.productId)) && Number(p.productId) > 0;
        const wasApproved = p.status === 'APPROVED' || p.approvalStatus === 'APPROVED';

        if ((isBackendId || isProdBackendId) && wasApproved) {
          // If a previously approved product is not in the live public catalog, mark as REJECTED so seller can review and re-submit
          const flagged = {
            ...p,
            status: 'REJECTED',
            approvalStatus: 'REJECTED',
            deletedByAdmin: false,
            active: false,
            rejectionReason: p.rejectionReason || 'Product is pending review or requires revision from admin. Click "Edit & Re-submit" to update.',
          };
          if (USE_MOCK_API) {
            db.updateSellerProduct(cleanId, p.id, flagged);
          }
          const key = String(p.id || p.productId || p.sku || p.title).trim().toLowerCase();
          mergedMap.set(key, flagged);
          return;
        }

        const key = String(p.id || p.productId || p.sku || p.title).trim().toLowerCase();
        mergedMap.set(key, p);
      }
    });

    // Deduplicate merged products by unique product ID / SKU
    const seenIds = new Set();
    const rawProducts = [];
    Array.from(mergedMap.values()).forEach((prod) => {
      const uKey = String(prod.id ?? prod.productId ?? prod.sku ?? prod.title).toLowerCase();
      if (!seenIds.has(uKey)) {
        seenIds.add(uKey);
        rawProducts.push(prod);
      }
    });
    let products = rawProducts;

    // Filter out any deleted products with comprehensive prefix matching (NEVER filter out REJECTED or PENDING products)
    const freshDeletedIds = db.getDeletedProductIds();
    products = products.filter((p) => {
      const curStatus = String(p.status || p.approvalStatus || '').toUpperCase();
      if (curStatus === 'REJECTED' || curStatus === 'PENDING') return true;

      const isDel = (val) => {
        if (!val) return false;
        const s = String(val).trim();
        const raw = s.replace(/^sp_/, '');
        return freshDeletedIds.has(s) || freshDeletedIds.has(raw) || freshDeletedIds.has(`sp_${raw}`);
      };
      return !isDel(p.id) && !isDel(p.productId);
    });

    // Sort: PENDING products always appear at the top, then newest by ID
    products.sort((a, b) => {
      const aPending = a.status === 'PENDING' || a.approvalStatus === 'PENDING' ? 1 : 0;
      const bPending = b.status === 'PENDING' || b.approvalStatus === 'PENDING' ? 1 : 0;
      if (aPending !== bPending) return bPending - aPending;

      const aId = Number(a.id || a.productId || 0);
      const bId = Number(b.id || b.productId || 0);
      return bId - aId;
    });

    // Auto-sync un-synced local items in the background
    if (USE_MOCK_API) {
      setTimeout(async () => {
        for (const p of localList) {
          if (typeof p.id === 'string' && (p.id.startsWith('sp_') || p.id.startsWith('prod_') || p.id.length > 10)) {
            try {
              await this.syncProductToBackend(p);
            } catch (_) {}
          }
        }
      }, 500);
    }

    if (filters.search) {
      const q = filters.search.toLowerCase().trim();
      products = products.filter(
        (p) =>
          p.title?.toLowerCase().includes(q) ||
          p.name?.toLowerCase().includes(q) ||
          p.sku?.toLowerCase().includes(q) ||
          p.brand?.toLowerCase().includes(q) ||
          p.category?.toLowerCase().includes(q) ||
          p.subcategory?.toLowerCase().includes(q)
      );
    }

    if (filters.category && filters.category !== 'All') {
      products = products.filter(
        (p) =>
          String(p.categoryId) === String(filters.category) ||
          p.category?.toLowerCase() === String(filters.category).toLowerCase() ||
          p.categoryName?.toLowerCase() === String(filters.category).toLowerCase()
      );
    }

    if (filters.brand && filters.brand !== 'All') {
      products = products.filter(
        (p) =>
          String(p.brandId) === String(filters.brand) ||
          p.brand?.toLowerCase() === String(filters.brand).toLowerCase() ||
          p.brandName?.toLowerCase() === String(filters.brand).toLowerCase()
      );
    }

    if (filters.status && filters.status !== 'All') {
      const targetStatus = filters.status.toUpperCase();
      products = products.filter((p) => {
        const curStatus = String(p.status || p.approvalStatus || '').toUpperCase();
        if (targetStatus === 'DELETED_BY_ADMIN' || targetStatus === 'DELETED') {
          return curStatus === 'DELETED_BY_ADMIN' || curStatus === 'DELETED' || Boolean(p.deletedByAdmin);
        }
        if (targetStatus === 'ARCHIVED' || targetStatus === 'INACTIVE') {
          return curStatus === 'ARCHIVED' || curStatus === 'INACTIVE' || p.active === false;
        }
        return curStatus === targetStatus;
      });
    }

    if (filters.stockStatus && filters.stockStatus !== 'All') {
      if (filters.stockStatus === 'In Stock') {
        products = products.filter((p) => p.stock > 10);
      } else if (filters.stockStatus === 'Low Stock') {
        products = products.filter((p) => p.stock > 0 && p.stock <= 10);
      } else if (filters.stockStatus === 'Out of Stock') {
        products = products.filter((p) => p.stock === 0);
      }
    }

    if (filters.minPrice !== undefined && filters.minPrice !== '') {
      products = products.filter((p) => p.sellingPrice >= Number(filters.minPrice));
    }
    if (filters.maxPrice !== undefined && filters.maxPrice !== '') {
      products = products.filter((p) => p.sellingPrice <= Number(filters.maxPrice));
    }

    if (filters.sortBy) {
      switch (filters.sortBy) {
        case 'name-asc':
          products.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
          break;
        case 'name-desc':
          products.sort((a, b) => (b.title || '').localeCompare(a.title || ''));
          break;
        case 'price-low':
          products.sort((a, b) => (a.sellingPrice || 0) - (b.sellingPrice || 0));
          break;
        case 'price-high':
          products.sort((a, b) => (b.sellingPrice || 0) - (a.sellingPrice || 0));
          break;
        case 'stock-low':
          products.sort((a, b) => (a.stock || 0) - (b.stock || 0));
          break;
        case 'stock-high':
          products.sort((a, b) => (b.stock || 0) - (a.stock || 0));
          break;
        default:
          products.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      }
    }

    return products;
  },

  /**
   * Helper: Guarantee that Category, Subcategory, and Brand exist on backend with real 32-bit Integer IDs
   */
  async resolveRealBackendTaxonomy(rawCatId, rawCatName, rawSubId, rawSubName, rawBrandId, rawBrandName) {
    let catId = Number(rawCatId);
    let catName = rawCatName || 'Category';
    let subId = Number(rawSubId);
    let subName = rawSubName || 'Subcategory';
    let brandId = Number(rawBrandId);
    let brandName = rawBrandName || 'Brand';

    // Resolution is by exact name/slug only. Never fall back to "first search result" (that silently files
    // products under the wrong taxonomy) and never create catalog entries from the product form
    // (sellers request new categories via /api/seller/category-requests).
    const slugOf = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const exactMatch = (list, name, nameKeys) =>
      list.find((e) =>
        nameKeys.some((k) => String(e[k] || '').toLowerCase() === String(name).toLowerCase()) ||
        (e.slug && String(e.slug).toLowerCase() === slugOf(name))
      );
    const listOf = (res, key) => (Array.isArray(res.data) ? res.data : (res.data?.data || res.data?.[key] || []));

    // 1. Resolve Category
    if (!Number.isInteger(catId) || catId <= 0 || catId > 2147483647) {
      catId = null;
      if (rawCatName) {
        try {
          const catRes = await apiClient.get('/api/categories', { params: { search: catName, limit: 50 } });
          const matchedCat = exactMatch(listOf(catRes, 'categories'), catName, ['name', 'title']);
          if (matchedCat) {
            catId = Number(matchedCat.id || matchedCat.categoryId);
            catName = matchedCat.name || matchedCat.title || catName;
          }
        } catch (_) {}
      }
    }

    // 2. Resolve Subcategory
    if (!Number.isInteger(subId) || subId <= 0 || subId > 2147483647) {
      subId = null;
      if (rawSubName) {
        try {
          const subRes = await apiClient.get('/api/subcategories', { params: { search: subName, limit: 50 } });
          const subs = listOf(subRes, 'subcategories').filter((s) => !catId || String(s.categoryId) === String(catId));
          const matchedSub = exactMatch(subs, subName, ['name', 'title']);
          if (matchedSub) {
            subId = Number(matchedSub.id || matchedSub.subcategoryId);
            subName = matchedSub.name || matchedSub.title || subName;
          }
        } catch (_) {}
      }
    }

    // 3. Resolve Brand
    if (!Number.isInteger(brandId) || brandId <= 0 || brandId > 2147483647) {
      brandId = null;
      if (rawBrandName) {
        try {
          const brandRes = await apiClient.get('/api/brands', { params: { search: brandName, limit: 50 } });
          const matchedBrand = exactMatch(listOf(brandRes, 'brands'), brandName, ['name', 'brandName']);
          if (matchedBrand) {
            brandId = Number(matchedBrand.id || matchedBrand.brandId);
            brandName = matchedBrand.name || matchedBrand.brandName || brandName;
          }
        } catch (_) {}
      }
    }

    return {
      catId: Number.isInteger(catId) && catId > 0 && catId <= 2147483647 ? catId : null,
      catName,
      subId: Number.isInteger(subId) && subId > 0 && subId <= 2147483647 ? subId : null,
      subName,
      brandId: Number.isInteger(brandId) && brandId > 0 && brandId <= 2147483647 ? brandId : null,
      brandName,
    };
  },

  /**
   * Helper: Synchronize any offline / client-created product to backend with full taxonomy guarantee
   */
  async syncProductToBackend(productData) {
    const currentSeller = db.getSeller();
    const sellerId = String(currentSeller?.sellerId || currentSeller?.id || '');

    // No hardcoded taxonomy defaults: never file a product under a category/brand the seller did not pick.
    const rawCatName = productData.categoryName || productData.category || '';
    const rawSubName = productData.subcategoryName || productData.subcategory || '';
    const rawBrandName = productData.brandName || productData.brand || '';

    const { catId, catName, subId, subName, brandId, brandName } = await this.resolveRealBackendTaxonomy(
      productData.categoryId,
      rawCatName,
      productData.subcategoryId,
      rawSubName,
      productData.brandId,
      rawBrandName
    );
  },

  /**
   * Helper: Synchronizes a single product into the shared backend catalog
   */
  async updateProductCatalog(productData) {
    const currentSeller = db.getSeller();
    const rawSellerId = currentSeller?.sellerId || currentSeller?.id || '';
    const numericSellerId = resolveNumericSellerId(rawSellerId);
    const sellerId = String(rawSellerId);

    const title = productData.title || productData.name;
    const price = Number(productData.price ?? productData.sellingPrice ?? 0);
    const mrp = Number(productData.mrp ?? (price ? Math.round(price * 1.15) : 0));
    const slug = productData.slug || (title ? title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : `prod-${Date.now()}`);

    // No hardcoded taxonomy defaults: never file a product under a category/brand the seller did not pick.
    const rawCatName = productData.categoryName || productData.category || '';
    const rawSubName = productData.subcategoryName || productData.subcategory || '';
    const rawBrandName = productData.brandName || productData.brand || '';

    const { catId, catName, subId, subName, brandId, brandName } = await this.resolveRealBackendTaxonomy(
      productData.categoryId,
      rawCatName,
      productData.subcategoryId,
      rawSubName,
      productData.brandId,
      rawBrandName
    );

    const payload = {
      name: title,
      title,
      slug,
      sku: productData.sku || `SKU-${Math.floor(100000 + Math.random() * 900000)}`,
      description: productData.description || '',
      categoryId: catId || undefined,
      categoryName: catName,
      subcategoryId: subId || undefined,
      subcategoryName: subName,
      brandId: brandId || undefined,
      brandName: brandName,
      brand: brandName,
      price,
      sellingPrice: price,
      mrp,
      images: Array.isArray(productData.images) && productData.images.length > 0 ? productData.images : (productData.imageUrl ? [productData.imageUrl] : []),
      imageUrl: productData.imageUrl || (Array.isArray(productData.images) ? productData.images[0] : null),
      active: productData.active !== undefined ? Boolean(productData.active) : true,
      status: productData.status || 'PENDING',
      approvalStatus: productData.approvalStatus || 'PENDING',
      sellerId: numericSellerId,
      vendorId: numericSellerId,
    };

    try {
      const response = await apiClient.post('/api/products', payload);
      const createdItem = response.data?.data || response.data;
      if (createdItem) {
        const realId = Number(createdItem.id || createdItem.productId);
        db.updateSellerProduct(sellerId, productData.id, {
          ...payload,
          id: realId,
          productId: realId,
          categoryId: catId,
          subcategoryId: subId,
          brandId: brandId,
        });
        return createdItem;
      }
    } catch (err) {
      if (err.response?.status === 409) {
        console.log(`Product "${payload.title}" is already registered on backend.`);
      } else {
        console.warn('Backend sync notice:', err?.response?.data || err.message);
      }
    }
    return null;
  },

  /**
   * 4.2 GET /api/seller/products/{id}
   * Accepts numeric productId (e.g. 790) or string id (e.g. sp_790)
   */
  async getSellerProductById(id) {
    if (!id) return null;
    const cleanIdStr = String(id).trim();
    const currentSeller = db.getSeller();
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id || '';
    const cleanId = String(rawSellerId).replace(/^seller_/, '').trim();
    const sellerId = cleanId ? `seller_${cleanId}` : '';

    // 1. Check local database store first (using seller key, findProductById, and central products)
    let localProduct = db.getSellerProductById(sellerId, id) || db.findProductById(id) || db.getProductById(id);
    const isRejectedOrPending = localProduct && (
      String(localProduct.status || '').toUpperCase() === 'REJECTED' ||
      String(localProduct.approvalStatus || '').toUpperCase() === 'REJECTED' ||
      String(localProduct.status || '').toUpperCase() === 'PENDING' ||
      String(localProduct.approvalStatus || '').toUpperCase() === 'PENDING'
    );

    if (!isRejectedOrPending && db.getDeletedProductIds().has(cleanIdStr)) {
      return null;
    }

    // 2. Query live backend API for this product to guarantee fresh approval & live catalog status
    if (!USE_MOCK_API) {
      try {
        const lookupId = cleanIdStr.replace(/^sp_/, '').trim();
        let response = null;
        try {
          // 1. Try dedicated seller endpoint: GET /api/seller/products/{id}
          if (
            canAccessSellerApi('/api/seller/products') &&
            canAccessSellerApi(`/api/seller/products/${lookupId}`)
          ) {
            response = await apiClient.get(`/api/seller/products/${lookupId}`, { timeout: 8000 });
          }
        } catch (sellerErr) {
          if (sellerErr?.response?.status === 403) {
            markSellerApiForbidden(`/api/seller/products/${lookupId}`);
          }
          response = null;
        }
        if (!response) {
          // 2. Try public catalog endpoint: GET /api/products/{id}
          try {
            response = await apiClient.get(`/api/products/${lookupId}`, { timeout: 8000 });
          } catch (err) {
            const status = err?.response?.status || err?.response?.data?.statusCode;
            const msg = err?.response?.data?.message || err?.message || '';

            // If public endpoint returns 404, the product is NOT public yet (PENDING or REJECTED by admin).
            if (status === 404 || msg.toLowerCase().includes('not found')) {
              if (localProduct) {
                return normalizeSellerProduct(localProduct);
              }
            }
          }
        }

        // 3. Single fallback lookup in seller/public list if individual endpoint failed
        if (!response) {
          try {
            const list = await this.getSellerProducts();
            const foundInList = (list || []).find(
              (p) =>
                String(p.id) === String(id) ||
                String(p.productId) === lookupId ||
                Number(p.id) === Number(lookupId) ||
                Number(p.productId) === Number(lookupId)
            );
            if (foundInList) return foundInList;
          } catch (_) {}
        }

        const rawData = response?.data?.data || response?.data;
        if (rawData && (rawData.id || rawData.productId)) {
          const rawStatus = String(rawData.status || rawData.approvalStatus || '').toUpperCase();
          const isApproved = rawStatus === 'APPROVED' || rawStatus === 'ACTIVE' || Boolean(rawData.active);

          const freshMerged = {
            ...(localProduct || {}),
            ...rawData,
            id: Number(rawData.productId || rawData.id) || id,
            productId: Number(rawData.productId || rawData.id) || id,
            status: isApproved ? 'APPROVED' : (rawData.status || localProduct?.status || 'PENDING'),
            approvalStatus: isApproved ? 'APPROVED' : (rawData.approvalStatus || localProduct?.approvalStatus || 'PENDING'),
            active: isApproved ? true : Boolean(rawData.active ?? localProduct?.active),
            isLiveBackend: true,
          };

          if (cleanId) {
            db.updateSellerProduct(cleanId, id, freshMerged);
          }
          return normalizeSellerProduct(freshMerged);
        }
      } catch (apiError) {
        // Fall through to localProduct
      }

      return localProduct && (isRejectedOrPending || !db.getDeletedProductIds().has(cleanIdStr))
        ? normalizeSellerProduct(localProduct)
        : null;
    }

    await delay(30);
    if (localProduct && (isRejectedOrPending || !db.getDeletedProductIds().has(cleanIdStr))) {
      return normalizeSellerProduct(localProduct);
    }
    const allProds = db.getProducts();
    const fallback = allProds.find(
      (p) => String(p.id) === String(id) || String(p.productId) === String(id) || Number(p.id) === Number(id) || Number(p.productId) === Number(id)
    );
    return fallback ? normalizeSellerProduct(fallback) : null;
  },

  /**
   * 2b. Header autocomplete suggestions (used by useProductSearchSuggestions)
   */
  async getSearchSuggestions(query) {
    if (!query || !String(query).trim()) return [];
    const cleanQuery = String(query).trim();
    const q = cleanQuery.toLowerCase();

    let list = [];
    if (!USE_MOCK_API) {
      try {
        const sellerList = await this.getSellerProducts();
        if (Array.isArray(sellerList) && sellerList.length > 0) {
          list = sellerList;
        } else {
          const response = await apiClient.get('/api/products', {
            params: { search: cleanQuery, limit: 8 },
            timeout: 5000,
          });
          const raw = response.data?.data ?? response.data;
          list = Array.isArray(raw)
            ? raw
            : Array.isArray(raw?.content)
            ? raw.content
            : Array.isArray(raw?.products)
            ? raw.products
            : [];
        }
      } catch (_) {
        list = [];
      }
    } else {
      list = db.getSellerProducts() || [];
    }

    const normalized = (list || []).map((p) => normalizeSellerProduct(p)).filter(Boolean);
    const suggestions = [];
    normalized
      .filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.sku?.toLowerCase().includes(q) ||
          p.brand?.toLowerCase().includes(q) ||
          p.category?.toLowerCase().includes(q)
      )
      .slice(0, 5)
      .forEach((p) => {
        suggestions.push({
          type: 'PRODUCT',
          id: p.id,
          title: p.name,
          subtitle: `₹${Number(p.sellingPrice || p.price || 0).toLocaleString('en-IN')} / ${p.unit || 'Unit'}`,
          link: `/seller/products/${p.id}`,
        });
      });

    [...new Set(normalized.map((p) => p.brand).filter(Boolean))]
      .filter((b) => b.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((b, idx) => {
        suggestions.push({
          type: 'BRAND',
          id: `brand_${idx}`,
          title: b,
          subtitle: 'Matching Brand',
          link: `/seller/products?brand=${encodeURIComponent(b)}`,
        });
      });

    return suggestions;
  },

  /**
   * 3. POST /api/products
   * Creates a product owned by the authenticated seller with guaranteed backend category/brand synchronization.
   */
  async createSellerProduct(productData) {
    const currentSeller = db.getSeller();
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id || '';
    const cleanSellerId = String(rawSellerId || '').replace(/^seller_/, '').trim();
    const cleanId = cleanSellerId || '';
    const numericSellerId = resolveNumericSellerId(rawSellerId) || Number(cleanId) || 0;
    const sellerId = cleanId ? `seller_${cleanId}` : '';

    const title = productData.title || productData.name;
    const price = Number(productData.price ?? productData.sellingPrice ?? 0);
    const mrp = Number(productData.mrp ?? (price ? Math.round(price * 1.15) : 0));
    const slug = productData.slug || (title ? title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : `prod-${Date.now()}`);
    const images = Array.isArray(productData.images) && productData.images.length > 0
      ? productData.images
      : (productData.imageUrl ? [productData.imageUrl] : []);

    // No hardcoded taxonomy defaults: never file a product under a category/brand the seller did not pick.
    const rawCatName = productData.categoryName || productData.category || '';
    const rawSubName = productData.subcategoryName || productData.subcategory || '';
    const rawBrandName = productData.brandName || productData.brand || '';

    const { catId, catName, subId, subName, brandId, brandName } = await this.resolveRealBackendTaxonomy(
      productData.categoryId,
      rawCatName,
      productData.subcategoryId,
      rawSubName,
      productData.brandId,
      rawBrandName
    );

    const validUnit = normalizeBackendUnit(productData.unit);

    const parsedGst = Math.max(0, Math.min(100, parseInt(productData.gstRate ?? productData.gst ?? 18, 10) || 18));
    const parsedMoq = Math.max(1, parseInt(productData.moq || 1, 10) || 1);
    const parsedStock = Math.max(0, parseInt(productData.stockQty ?? productData.stock ?? 0, 10) || 0);

    let finalBrandId = Number.isInteger(Number(brandId)) && Number(brandId) > 0
      ? Number(brandId)
      : (Number.isInteger(Number(productData.brandId)) && Number(productData.brandId) > 0 ? Number(productData.brandId) : null);

    if (!finalBrandId && !USE_MOCK_API) {
      // brandId is required by the backend; never substitute a random or hardcoded brand.
      throw new Error('Please select a brand from the HinchMart catalog before submitting the product.');
    }

    // Product (item) dimensions only; packed/shipping dimensions are sent separately below.
    const resolvedDims = extractDimensionsFromSpecs(productData.specifications, {
      lengthMm: productData.lengthMm ?? productData.length_mm ?? productData.length,
      widthMm: productData.widthMm ?? productData.width_mm ?? productData.width,
      heightMm: productData.heightMm ?? productData.height_mm ?? productData.height,
      thicknessMm: productData.thicknessMm ?? productData.thickness_mm ?? productData.thickness,
      weightKg: productData.weightKg ?? productData.weight_kg ?? productData.weight,
    });

    const parsedLength = resolvedDims.length !== null ? resolvedDims.length : undefined;
    const parsedWidth = resolvedDims.width !== null ? resolvedDims.width : undefined;
    const parsedHeight = resolvedDims.height !== null ? resolvedDims.height : undefined;
    const parsedThickness = resolvedDims.thickness !== null ? resolvedDims.thickness : undefined;
    const parsedWeightKg = resolvedDims.weight !== null ? resolvedDims.weight : undefined;
    const parsedWeightGrams = parsedWeightKg ? Math.round(parsedWeightKg * 1000) : (productData.weightGrams ? Number(productData.weightGrams) : undefined);

    const cleanSpecs = { ...(productData.specifications || {}) };
    if (parsedLength && parsedWidth && !cleanSpecs['Dimensions'] && !cleanSpecs['dimensions']) {
      cleanSpecs['Dimensions'] = `${parsedLength} × ${parsedWidth}${parsedHeight ? ` × ${parsedHeight}` : ''} mm`;
    }
    if (parsedWeightKg && !cleanSpecs['Weight'] && !cleanSpecs['weight']) {
      cleanSpecs['Weight'] = `${parsedWeightKg} kg`;
    }

    // Ensure all images are valid URLs (uploading to S3 if permitted, keeping safe fallbacks)
    const rawImgs = Array.isArray(images) ? images : (productData.imageUrl ? [productData.imageUrl] : []);
    const cleanImages = [];
    let failedImageUploads = 0;
    for (const img of rawImgs) {
      let url = null;
      if (typeof img === 'string' && (img.startsWith('http://') || img.startsWith('https://'))) {
        url = img;
      } else if (img instanceof File || img instanceof Blob) {
        try {
          const res = await uploadService.uploadProductImage(img);
          url = res?.url || null;
        } catch (_) {}
      } else if (typeof img === 'string' && (img.startsWith('data:image/') || img.startsWith('blob:'))) {
        try {
          const res = await uploadService.uploadBase64Image(img);
          url = res?.url || null;
        } catch (_) {}
      }
      // Only real hosted URLs go to the backend (never base64 previews or another product's image)
      if (url && /^https?:\/\//.test(url)) cleanImages.push(url);
      else failedImageUploads += 1;
    }
    if (failedImageUploads > 0 && !USE_MOCK_API) {
      throw new Error(
        `${failedImageUploads} product image(s) could not be uploaded. Please remove and re-add them, then submit again.`
      );
    }

    // Strictly match com.hinchmart.dto.SellerProductCreateRequest schema
    const cleanApiPayload = {
      title: title.trim(),
      brandId: finalBrandId,
      unit: validUnit,
      price: price,
      sellingPrice: productData.sellingPrice !== undefined ? Number(productData.sellingPrice) : price,
      mrp: productData.mrp !== undefined ? Number(productData.mrp) : (mrp || price),
      sku: productData.sku ? String(productData.sku).trim() : undefined,
      description: productData.description ? String(productData.description).trim() : '',
      categoryId: catId ? Number(catId) : undefined,
      subcategoryId: subId ? Number(subId) : undefined,
      stockQty: parsedStock,
      moq: parsedMoq,
      is24HourDelivery: Boolean(productData.is24HourDelivery),
      images: cleanImages,
      specifications: cleanSpecs,
      bulkPricingTiers: (productData.bulkPricingTiers || []).map((t) => ({
        minQty: Math.max(1, parseInt(t.minQty || 1, 10) || 1),
        maxQty: t.maxQty !== null && t.maxQty !== undefined && t.maxQty !== '' ? Math.max(1, parseInt(t.maxQty, 10)) : null,
        price: Number(t.price ?? t.pricePerUnit ?? 0),
        discountPercentage: Number(t.discountPercentage ?? t.discount ?? 0),
      })),
    };

    if (parsedThickness !== undefined && parsedThickness !== null) cleanApiPayload.thicknessMm = parsedThickness;
    if (parsedLength !== undefined && parsedLength !== null) cleanApiPayload.lengthMm = parsedLength;
    if (parsedWidth !== undefined && parsedWidth !== null) cleanApiPayload.widthMm = parsedWidth;
    if (parsedHeight !== undefined && parsedHeight !== null) cleanApiPayload.heightMm = parsedHeight;
    if (parsedWeightKg !== undefined && parsedWeightKg !== null) cleanApiPayload.weightKg = parsedWeightKg;
    if (parsedWeightGrams !== undefined && parsedWeightGrams !== null) cleanApiPayload.weightGrams = parsedWeightGrams;
    Object.assign(cleanApiPayload, pickShippingAndStockFields(productData));

    const payload = {
      ...cleanApiPayload,
      name: title,
      slug,
      categoryName: catName,
      subcategoryName: subName,
      brandName: brandName,
      brand: brandName,
      imageUrl: cleanImages[0] || null,
      active: false,
      status: 'PENDING',
      approvalStatus: 'PENDING',
    };

    let realProdId = null;
    let createdItem = null;

    if (!USE_MOCK_API) {
      try {
        const response = await apiClient.post('/api/seller/products', cleanApiPayload);
        createdItem = response?.data?.data || response?.data?.product || response?.data;
        if (createdItem) {
          const rawId = createdItem.productId ?? createdItem.id;
          if (typeof rawId === 'string' && rawId.startsWith('sp_')) {
            realProdId = parseInt(rawId.replace('sp_', ''), 10) || rawId;
          } else if (typeof rawId === 'number') {
            realProdId = rawId;
          } else if (typeof rawId === 'string' && !isNaN(parseInt(rawId, 10))) {
            realProdId = parseInt(rawId, 10);
          }

          // Authoritative return directly from backend database (MySQL) - zero localStorage usage!
          return normalizeSellerProduct({
            ...payload,
            ...createdItem,
            id: realProdId || payload.id,
            productId: realProdId || payload.productId,
            status: createdItem.status || 'PENDING',
            approvalStatus: createdItem.approvalStatus || createdItem.status || 'PENDING',
            active: Boolean(createdItem.active),
            isLiveBackend: true,
          });
        }
      } catch (sellerErr) {
        const errData = sellerErr.response?.data;
        let msg = errData?.message || errData?.error;
        if (errData?.errors && Array.isArray(errData.errors)) {
          msg = errData.errors.map((e) => e.defaultMessage || e.message || e).join(', ');
        }
        if (!msg && typeof errData === 'string') msg = errData;
        if (!msg) msg = sellerErr.message || `HTTP ${sellerErr.response?.status || 'Error'}`;
        console.error('Backend POST /api/seller/products error details:', errData || sellerErr.message);
        throw new Error(msg);
      }
    }

    const finalId = realProdId || (Math.floor(Date.now() % 1000000) + 7000);
    // Auto-register Category in seller local catalog if not already present
    if (catName && catName !== 'Category') {
      const existingCats = db.getSellerCategories(cleanId);
      const exists = existingCats.find(c => (c.name || '').toLowerCase() === catName.toLowerCase());
      if (!exists) {
        db.createSellerCategory(cleanId, {
          id: catId || `cat_${Date.now()}`,
          categoryId: catId || Date.now(),
          name: catName,
          title: catName,
          active: true,
          status: 'Active',
        });
      }
    }

    // Auto-register Subcategory in seller local catalog if not already present
    if (subName && subName !== 'Subcategory') {
      const existingSubs = db.getSellerSubcategories(cleanId);
      const exists = existingSubs.find(s => (s.name || '').toLowerCase() === subName.toLowerCase());
      if (!exists) {
        db.createSellerSubcategory(cleanId, {
          id: subId || `sub_${Date.now()}`,
          subcategoryId: subId || Date.now(),
          categoryId: catId || null,
          categoryName: catName,
          name: subName,
          title: subName,
          active: true,
          status: 'Active',
        });
      }
    }

    // Auto-register Brand in seller local catalog if not already present
    if (brandName && brandName !== 'Brand') {
      const existingBrands = db.getSellerBrands(cleanId);
      const exists = existingBrands.find(b => (b.name || '').toLowerCase() === brandName.toLowerCase());
      if (!exists) {
        db.createSellerBrand(cleanId, {
          id: brandId || `brand_${Date.now()}`,
          brandId: brandId || Date.now(),
          name: brandName,
          brandName: brandName,
          categoryId: catId || null,
          categoryName: catName,
          subcategoryId: subId || null,
          subcategoryName: subName,
          active: true,
          status: 'Active',
        });
      }
    }

    const created = db.createSellerProduct(sellerId, {
      ...payload,
      id: finalId,
      productId: finalId,
      categoryId: catId,
      subcategoryId: subId,
      brandId: brandId,
      status: 'PENDING',
      approvalStatus: 'PENDING',
      active: false,
      backendSyncNotice: null,
      isLiveBackend: Boolean(realProdId),
    });
    return normalizeSellerProduct({ ...created, backendSyncNotice: null, isLiveBackend: Boolean(realProdId) });
  },

  /**
   * 4. PUT /api/seller/products/{id} (or /api/products/{id})
   */
  async updateSellerProduct(id, updates) {
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentSeller = db.getSeller();
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id || '';
    const cleanSellerId = String(rawSellerId || '').replace(/^seller_/, '').trim();
    const cleanId = cleanSellerId || '';
    const numericSellerId = resolveNumericSellerId(rawSellerId) || Number(cleanId) || 0;
    const sellerId = cleanId ? `seller_${cleanId}` : '';

    const localProd = db.findProductById(id) || {};
    const isResubmission =
      updates.status === 'PENDING' ||
      updates.approvalStatus === 'PENDING' ||
      localProd.status === 'REJECTED' ||
      localProd.approvalStatus === 'REJECTED';

    const title = updates.title || updates.name || localProd.title || localProd.name || 'Product';
    const rawCatName = updates.categoryName || updates.category || localProd.categoryName || localProd.category || 'Electrical';
    const rawSubName = updates.subcategoryName || updates.subcategory || localProd.subcategoryName || localProd.subcategory || 'Wires & Cables';
    const rawBrandName = updates.brandName || updates.brand || localProd.brandName || localProd.brand || 'GVD';

    const { catId, catName, subId, subName, brandId, brandName } = await this.resolveRealBackendTaxonomy(
      updates.categoryId || localProd.categoryId,
      rawCatName,
      updates.subcategoryId || localProd.subcategoryId,
      rawSubName,
      updates.brandId || localProd.brandId,
      rawBrandName
    );

    const price = Number(updates.sellingPrice ?? updates.price ?? localProd.sellingPrice ?? localProd.price ?? 0);
    const mrp = Number(updates.mrp ?? localProd.mrp ?? (price ? Math.round(price * 1.15) : 0));
    const slug = updates.slug || localProd.slug || (title ? title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : `prod-${Date.now()}`);
    const images = Array.isArray(updates.images) && updates.images.length > 0
      ? updates.images
      : (updates.imageUrl ? [updates.imageUrl] : (Array.isArray(localProd.images) && localProd.images.length > 0 ? localProd.images : (localProd.imageUrl ? [localProd.imageUrl] : [])));
    const validUnit = normalizeBackendUnit(updates.unit || localProd.unit);
    const parsedGst = Math.max(0, Math.min(100, parseInt(updates.gstRate ?? updates.gst ?? localProd.gstRate ?? localProd.gst ?? 18, 10) || 18));
    const parsedMoq = Math.max(1, parseInt(updates.moq || localProd.moq || 1, 10) || 1);
    const parsedStock = Math.max(0, parseInt(updates.stockQty ?? updates.stock ?? localProd.stockQty ?? localProd.stock ?? 0, 10) || 0);

    const finalStatus = isResubmission ? 'PENDING' : (updates.status || localProd.status || 'PENDING');
    const finalApprovalStatus = isResubmission ? 'PENDING' : (updates.approvalStatus || localProd.approvalStatus || 'PENDING');

    const resolvedDims = extractDimensionsFromSpecs(updates.specifications || localProd.specifications, {
      lengthMm: updates.lengthMm ?? updates.length_mm ?? updates.length ?? updates.packedLengthMm ?? updates.packed_length_mm ?? localProd.lengthMm ?? localProd.length_mm ?? localProd.packed_length_mm,
      widthMm: updates.widthMm ?? updates.width_mm ?? updates.width ?? updates.packedWidthMm ?? updates.packed_width_mm ?? localProd.widthMm ?? localProd.width_mm ?? localProd.packed_width_mm,
      heightMm: updates.heightMm ?? updates.height_mm ?? updates.height ?? updates.packedHeightMm ?? updates.packed_height_mm ?? localProd.heightMm ?? localProd.height_mm ?? localProd.packed_height_mm,
      thicknessMm: updates.thicknessMm ?? updates.thickness_mm ?? updates.thickness ?? localProd.thicknessMm ?? localProd.thickness_mm,
      weightKg: updates.weightKg ?? updates.weight_kg ?? updates.weight ?? updates.packedWeightKg ?? updates.packed_weight_kg ?? localProd.weightKg ?? localProd.weight_kg ?? localProd.packed_weight_kg,
    });

    const parsedLength = resolvedDims.length !== null ? resolvedDims.length : undefined;
    const parsedWidth = resolvedDims.width !== null ? resolvedDims.width : undefined;
    const parsedHeight = resolvedDims.height !== null ? resolvedDims.height : undefined;
    const parsedThickness = resolvedDims.thickness !== null ? resolvedDims.thickness : undefined;
    const parsedWeightKg = resolvedDims.weight !== null ? resolvedDims.weight : undefined;
    const parsedWeightGrams = parsedWeightKg ? Math.round(parsedWeightKg * 1000) : (updates.weightGrams ? Number(updates.weightGrams) : (localProd.weightGrams ?? undefined));

    const cleanIdStr = String(id).replace(/^sp_/, '').trim();
    const cleanNumericId = parseInt(cleanIdStr, 10);
    const targetId = !isNaN(cleanNumericId) ? cleanNumericId : id;

    const rawUpdateImgs = Array.isArray(images) ? images : (updates.imageUrl ? [updates.imageUrl] : []);
    const cleanImages = [];
    let failedUpdateImages = 0;
    for (const img of rawUpdateImgs) {
      let url = null;
      if (typeof img === 'string' && (img.startsWith('http://') || img.startsWith('https://'))) {
        url = img;
      } else if (img instanceof File || img instanceof Blob) {
        try {
          url = (await uploadService.uploadProductImage(img))?.url || null;
        } catch (_) {}
      } else if (typeof img === 'string' && (img.startsWith('data:image/') || img.startsWith('blob:'))) {
        try {
          url = (await uploadService.uploadBase64Image(img))?.url || null;
        } catch (_) {}
      }
      if (url && /^https?:\/\//.test(url)) cleanImages.push(url);
      else failedUpdateImages += 1;
    }
    if (failedUpdateImages > 0 && !USE_MOCK_API) {
      throw new Error(
        `${failedUpdateImages} product image(s) could not be uploaded. Please remove and re-add them, then save again.`
      );
    }
    if (cleanImages.length === 0 && localProd.imageUrl && (localProd.imageUrl.startsWith('http://') || localProd.imageUrl.startsWith('https://'))) {
      cleanImages.push(localProd.imageUrl);
    }

    const cleanSpecs = { ...(localProd.specifications || {}), ...(updates.specifications || {}) };
    if (parsedLength && parsedWidth && !cleanSpecs['Dimensions'] && !cleanSpecs['dimensions']) {
      cleanSpecs['Dimensions'] = `${parsedLength} × ${parsedWidth}${parsedHeight ? ` × ${parsedHeight}` : ''} mm`;
    }
    if (parsedWeightKg && !cleanSpecs['Weight'] && !cleanSpecs['weight']) {
      cleanSpecs['Weight'] = `${parsedWeightKg} kg`;
    }

    const tiersInput = updates.bulkPricingTiers || updates.pricingTiers || localProd.bulkPricingTiers || localProd.pricingTiers || [];
    const formattedTiers = Array.isArray(tiersInput) ? tiersInput.map((t) => ({
      minQty: Math.max(1, parseInt(t.minQty || 1, 10) || 1),
      maxQty: t.maxQty !== null && t.maxQty !== undefined && t.maxQty !== '' ? Math.max(1, parseInt(t.maxQty, 10)) : null,
      price: Number(t.price ?? t.pricePerUnit ?? 0),
      discountPercentage: Number(t.discountPercentage ?? t.discount ?? 0),
    })) : [];

    const finalActive = isResubmission ? false : Boolean(updates.active !== undefined ? updates.active : (localProd.active ?? true));

    const payload = {
      ...localProd,
      ...updates,
      id: targetId,
      productId: targetId,
      name: title,
      title,
      slug,
      sku: updates.sku || localProd.sku || `SKU-${Math.floor(100000 + Math.random() * 900000)}`,
      description: updates.fullDescription || updates.shortDescription || (updates.description !== undefined ? updates.description : (localProd.description || '')),
      categoryId: catId || undefined,
      categoryName: catName,
      subcategoryId: subId || undefined,
      subcategoryName: subName,
      brandId: Number.isInteger(Number(brandId)) && Number(brandId) > 0 ? Number(brandId) : undefined,
      brandName,
      price,
      sellingPrice: updates.sellingPrice !== undefined ? Number(updates.sellingPrice) : price,
      mrp,
      unit: validUnit,
      moq: parsedMoq,
      stock: parsedStock,
      stockQty: parsedStock,
      hsn: String(updates.hsn || updates.hsnCode || localProd.hsn || localProd.hsnCode || '').trim(),
      hsnCode: String(updates.hsnCode || updates.hsn || localProd.hsnCode || localProd.hsn || '').trim(),
      gstRate: parsedGst,
      gst: parsedGst,
      is24HourDelivery: Boolean(updates.is24HourDelivery ?? localProd.is24HourDelivery),
      is_24hour_delivery: Boolean(updates.is24HourDelivery ?? localProd.is24HourDelivery),
      is_24_hour_delivery: Boolean(updates.is24HourDelivery ?? localProd.is24HourDelivery),
      // Physical dimensions & measurements in mm & kg (both camelCase and snake_case for 100% MySQL/Spring compatibility)
      thicknessMm: parsedThickness,
      thickness_mm: parsedThickness,
      thickness: parsedThickness,
      lengthMm: parsedLength,
      length_mm: parsedLength,
      length: parsedLength,
      widthMm: parsedWidth,
      width_mm: parsedWidth,
      width: parsedWidth,
      heightMm: parsedHeight,
      height_mm: parsedHeight,
      height: parsedHeight,
      weightKg: parsedWeightKg,
      weight_kg: parsedWeightKg,
      weight: parsedWeightKg,
      weightGrams: parsedWeightGrams,
      weight_grams: parsedWeightGrams,
      // Packed (shipping) dimensions come from their own fields, never copied from the product size
      ...pickShippingAndStockFields({ ...localProd, ...updates }),
      imageUrl: cleanImages[0] || localProd.imageUrl || null,
      images: cleanImages,
      specifications: cleanSpecs,
      bulkPricingTiers: formattedTiers,
      active: finalActive,
      status: finalStatus,
      approvalStatus: finalApprovalStatus,
      deletedByAdmin: false,
      rejectionReason: isResubmission ? null : (updates.rejectionReason ?? localProd.rejectionReason),
      reSubmittedAt: isResubmission ? new Date().toISOString() : (updates.reSubmittedAt || localProd.reSubmittedAt),
    };

    // Strictly match com.hinchmart.dto schema on updates
    const cleanUpdatePayload = {
      title: title ? title.trim() : undefined,
      brandId: Number.isInteger(Number(brandId)) && Number(brandId) > 0 ? Number(brandId) : undefined,
      unit: validUnit,
      price: price,
      sellingPrice: updates.sellingPrice !== undefined ? Number(updates.sellingPrice) : price,
      mrp: updates.mrp !== undefined ? Number(updates.mrp) : mrp,
      sku: updates.sku ? String(updates.sku).trim() : undefined,
      description: updates.fullDescription || updates.shortDescription || (updates.description !== undefined ? String(updates.description).trim() : undefined),
      categoryId: catId ? Number(catId) : undefined,
      subcategoryId: subId ? Number(subId) : undefined,
      stockQty: parsedStock,
      moq: parsedMoq,
      hsnCode: (updates.hsnCode || updates.hsn || localProd.hsnCode || localProd.hsn || '').trim() || undefined,
      gstRate: parsedGst,
      is24HourDelivery: updates.is24HourDelivery !== undefined ? Boolean(updates.is24HourDelivery) : undefined,
      images: cleanImages,
      specifications: cleanSpecs,
      bulkPricingTiers: formattedTiers,
    };

    if (parsedThickness !== undefined && parsedThickness !== null) cleanUpdatePayload.thicknessMm = parsedThickness;
    if (parsedLength !== undefined && parsedLength !== null) cleanUpdatePayload.lengthMm = parsedLength;
    if (parsedWidth !== undefined && parsedWidth !== null) cleanUpdatePayload.widthMm = parsedWidth;
    if (parsedHeight !== undefined && parsedHeight !== null) cleanUpdatePayload.heightMm = parsedHeight;
    if (parsedWeightKg !== undefined && parsedWeightKg !== null) cleanUpdatePayload.weightKg = parsedWeightKg;
    if (parsedWeightGrams !== undefined && parsedWeightGrams !== null) cleanUpdatePayload.weightGrams = parsedWeightGrams;
    // PUT changes only the fields sent: send packed/stock settings only if this update includes them
    Object.assign(cleanUpdatePayload, pickShippingAndStockFields(updates));

    let createdItem = null;
    let backendSaved = false;
    let syncError = null;

    if (!USE_MOCK_API) {
      try {
        let response = null;
        try {
          response = await apiClient.put(`/api/seller/products/${targetId}`, cleanUpdatePayload);
        } catch (sellerErr) {
          const sStatus = sellerErr?.response?.status;
          if (sStatus === 403 || sStatus === 404 || sStatus === 405) {
            try {
              response = await apiClient.put(`/api/products/${targetId}`, cleanUpdatePayload);
            } catch (fallbackErr) {
              throw sellerErr;
            }
          } else {
            throw sellerErr;
          }
        }

        if (response && (response.status === 200 || response.status === 201 || response.data?.success)) {
          backendSaved = true;
          createdItem = response?.data?.data || response?.data?.product || response?.data;
        }
      } catch (putErr) {
        const errData = putErr.response?.data;
        let msg = errData?.message || errData?.error;
        if (errData?.errors && Array.isArray(errData.errors)) {
          msg = errData.errors.map((e) => e.defaultMessage || e.message || e).join(', ');
        }
        if (!msg) msg = putErr.message || `HTTP ${putErr.response?.status || 'Error'}`;
        console.error('Backend PUT /api/seller/products/{id} error details:', errData || putErr.message);
        syncError = msg;
      }
    }

    if (syncError && !backendSaved && !USE_MOCK_API) {
      throw new Error(syncError);
    }

    const finalSaved = {
      ...payload,
      ...(typeof createdItem === 'object' && createdItem !== null ? createdItem : {}),
      id: targetId,
      productId: targetId,
      status: finalStatus,
      approvalStatus: finalApprovalStatus,
      active: finalActive,
      deletedByAdmin: false,
      isLiveBackend: true,
    };

    if (cleanId) {
      db.updateSellerProduct(cleanId, id, finalSaved);
    }
    // Authoritative return directly from backend database (MySQL) - zero localStorage usage!
    return normalizeSellerProduct(finalSaved);
  },

  /**
   * 4b. PUT /api/products/{id} (toggle-active)
   */
  async toggleProductActive(id, active) {
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentSeller = db.getSeller();
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id;
    const sellerId = String(rawSellerId || '');
    const targetId = String(id).replace(/^sp_/, '').trim();

    if (!USE_MOCK_API) {
      try {
        let response;
        try {
          response = await apiClient.put(`/api/seller/products/${targetId}`, { active });
        } catch (e) {
          response = await apiClient.put(`/api/products/${targetId}`, { active });
        }
        const rawData = response.data?.data || response.data;
        if (rawData) {
          const normalized = normalizeSellerProduct(rawData);
          try { db.updateSellerProduct(sellerId, id, { active, status: active ? 'APPROVED' : 'INACTIVE' }); } catch (_) {}
          return normalized;
        }
      } catch (apiError) {
        throw new Error(
          apiError?.response?.data?.message ||
            apiError?.message ||
            'Failed to update product visibility on backend.'
        );
      }
    }

    await delay(100);
    const status = active ? 'APPROVED' : 'INACTIVE';
    const updated = db.updateSellerProduct(sellerId, id, { active, status });
    return updated ? normalizeSellerProduct(updated) : null;
  },

  /**
   * 4.1 PATCH /api/seller/products/{id}/stock
   * Body: { stockQty }
   */
  async updateStock(id, stockQty) {
    return this.updateSellerStock(id, stockQty, 'Stock update');
  },

  /**
   * 5. DELETE /api/seller/products/{id}
   */
  async deleteSellerProduct(id) {
    if (!id) return false;
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentSeller = db.getSeller();
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id;
    const sellerId = String(rawSellerId || '');
    const cleanId = String(id).replace(/^sp_/, '').trim();

    if (!USE_MOCK_API) {
      try {
        try {
          await apiClient.delete(`/api/seller/products/${cleanId}`);
        } catch (e) {
          if (e?.response?.status === 404) {
            await apiClient.delete(`/api/products/${cleanId}`);
          } else {
            throw e;
          }
        }
      } catch (apiError) {
        if (apiError?.response?.status !== 404) {
          throw new Error(apiError?.response?.data?.message || apiError?.message || 'Failed to delete product.');
        }
      }
    }

    db.recordDeletedProduct(String(id));
    await delay(50);
    if (USE_MOCK_API) {
      db.deleteProduct(String(id));
      db.deleteSellerProduct(sellerId, String(id));
    }
    return true;
  },

  /**
   * 6. PATCH /api/seller/products/{id}/stock (Quick Stock Update)
   */
  async updateSellerStock(id, stockQty, reason = 'Quick stock update') {
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentSeller = db.getSeller();
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id;
    const sellerId = String(rawSellerId || '');
    const targetId = String(id).replace(/^sp_/, '').trim();

    if (!USE_MOCK_API) {
      // PATCH /api/seller/products/{id}/stock -> { success, message, data: { id: "sp_812", stockQty } }
      let response;
      try {
        response = await apiClient.patch(`/api/seller/products/${targetId}/stock`, { stockQty: Number(stockQty) });
      } catch (apiError) {
        throw new Error(apiError?.response?.data?.message || apiError?.message || 'Failed to update stock.');
      }
      const newQty = Number(response.data?.data?.stockQty ?? stockQty);
      try { db.updateSellerStock(sellerId, id, newQty); } catch (_) {}
      return { id: targetId, productId: targetId, stockQty: newQty, stock: newQty };
    }

    await delay(100);
    const updated = db.updateSellerStock(sellerId, id, stockQty);
    return updated ? normalizeSellerProduct(updated) : null;
  },

  /**
   * 7. PATCH /api/seller/products/{id}/pricing (Quick Pricing Update)
   */
  async updateSellerPrice(id, priceData) {
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const currentSeller = db.getSeller();
    const currentAuth = db.getAuth();
    const rawSellerId = storedSellerId || currentAuth?.user?.sellerId || currentAuth?.user?.id || currentSeller?.sellerId || currentSeller?.id;
    const sellerId = String(rawSellerId || '');
    const targetId = String(id).replace(/^sp_/, '').trim();

    // Send only the fields the caller actually supplied: a missing MRP or tier list must never be
    // written as 0 / [] (that would wipe the existing values).
    const hasNum = (v) => v !== undefined && v !== null && v !== '' && !isNaN(Number(v));
    const payload = {};
    const sp = priceData.sellingPrice ?? priceData.price;
    if (hasNum(priceData.price ?? sp)) payload.price = Number(priceData.price ?? sp);
    if (hasNum(sp)) payload.sellingPrice = Number(sp);
    if (hasNum(priceData.mrp) && Number(priceData.mrp) > 0) payload.mrp = Number(priceData.mrp);
    if (Array.isArray(priceData.bulkPricingTiers)) payload.bulkPricingTiers = priceData.bulkPricingTiers;
    if (payload.mrp !== undefined && payload.sellingPrice !== undefined && payload.sellingPrice > payload.mrp) {
      throw new Error('Selling price cannot be higher than MRP.');
    }
    if (Object.keys(payload).length === 0) {
      throw new Error('Enter a price to update.');
    }

    if (!USE_MOCK_API) {
      // PATCH /api/seller/products/{id}/pricing -> { success, message } (no product in the response)
      try {
        await apiClient.patch(`/api/seller/products/${targetId}/pricing`, payload);
      } catch (apiError) {
        throw new Error(apiError?.response?.data?.message || apiError?.message || 'Failed to update product pricing.');
      }
      try { db.updateSellerPrice(sellerId, id, priceData); } catch (_) {}
      return { id: targetId, productId: targetId, ...payload };
    }

    await delay(100);
    const updated = db.updateSellerPrice(sellerId, id, priceData);
    return updated ? normalizeSellerProduct(updated) : null;
  },

  async archiveProduct(id) {
    return this.toggleProductActive(id, false);
  },

  async restoreProduct(id) {
    return this.toggleProductActive(id, true);
  },
};

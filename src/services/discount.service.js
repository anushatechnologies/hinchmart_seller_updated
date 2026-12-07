import { apiClient, delay, USE_MOCK_API, canAccessSellerApi, markSellerApiForbidden } from './apiClient.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Builds and validates the SellerDiscountRequest body:
 * code, discountType (PERCENTAGE | FIXED_AMOUNT), discountValue (>= 0.01), startDate, endDate (yyyy-MM-dd),
 * minimumOrderAmount (>= 0), optional maxDiscountAmount, description, active.
 */
export function buildDiscountPayload(d = {}) {
  const rawType = String(d.discountType || '').toUpperCase();
  const discountType = rawType.startsWith('PERCENT') ? 'PERCENTAGE' : rawType.startsWith('FIXED') ? 'FIXED_AMOUNT' : '';
  const payload = {
    code: String(d.code || '').trim().toUpperCase(),
    discountType,
    discountValue: Number(d.discountValue),
    startDate: String(d.startDate || '').split('T')[0],
    endDate: String(d.endDate || '').split('T')[0],
    minimumOrderAmount: Number(d.minimumOrderAmount ?? 0),
    maxDiscountAmount:
      d.maxDiscountAmount === '' || d.maxDiscountAmount === null || d.maxDiscountAmount === undefined
        ? undefined
        : Number(d.maxDiscountAmount),
    description: String(d.description || '').trim() || undefined,
    active: d.active === undefined ? true : Boolean(d.active),
  };

  const errors = [];
  if (!payload.code) errors.push('Coupon code is required.');
  else if (!/^[A-Z0-9_-]{3,30}$/.test(payload.code)) errors.push('Coupon code must be 3–30 letters, numbers, - or _.');
  if (!payload.discountType) errors.push('Choose Percentage or Fixed Amount.');
  if (!(payload.discountValue >= 0.01)) errors.push('Discount value must be at least 0.01.');
  if (payload.discountType === 'PERCENTAGE' && payload.discountValue > 100) errors.push('A percentage discount cannot exceed 100%.');
  if (!DATE_RE.test(payload.startDate) || !DATE_RE.test(payload.endDate)) errors.push('Start and end dates are required.');
  else if (payload.endDate < payload.startDate) errors.push('End date must be on or after the start date.');
  if (!(payload.minimumOrderAmount >= 0)) errors.push('Minimum order amount cannot be negative.');
  if (payload.maxDiscountAmount !== undefined && !(payload.maxDiscountAmount >= 0)) errors.push('Max discount cannot be negative.');
  if (errors.length) throw new Error(errors.join(' '));

  Object.keys(payload).forEach((k) => payload[k] === undefined && delete payload[k]);
  return payload;
}

/**
 * Journey 9: Discounts & Promos Service
 * Controller: SellerDiscountController.java
 * Base Path: /api/seller/discounts
 */
export const discountService = {
  /**
   * 9.1 Create Seller Discount / Coupon
   * POST /api/seller/discounts
   */
  async createDiscount(discountData) {
    const payload = buildDiscountPayload(discountData);

    if (!USE_MOCK_API) {
      if (!canAccessSellerApi('/api/seller/discounts')) {
        throw new Error('Discount creation is currently restricted for this account.');
      }
      try {
        const response = await apiClient.post('/api/seller/discounts', payload);
        const data = response.data?.data || response.data;
        if (data) return data;
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/discounts');
        }
        throw new Error(err?.response?.data?.message || err?.message || 'Failed to create discount.');
      }
    }

    await delay(150);
    return {
      id: `disc_${Date.now()}`,
      discountId: Date.now() % 10000,
      ...payload,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };
  },

  /**
   * 9.2 Submit Discount for Review
   * PATCH /api/seller/discounts/{discountId}/submit
   */
  async submitDiscountForReview(discountId) {
    if (!USE_MOCK_API) {
      if (!canAccessSellerApi('/api/seller/discounts')) {
        throw new Error('Discount submission is currently restricted for this account.');
      }
      try {
        const response = await apiClient.patch(`/api/seller/discounts/${discountId}/submit`);
        const data = response.data?.data || response.data;
        if (data) return data;
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/discounts');
        }
        throw new Error(err?.response?.data?.message || err?.message || 'Failed to submit discount for review.');
      }
    }

    await delay(150);
    return {
      id: discountId,
      status: 'PENDING',
      message: 'Discount submitted for admin review.',
    };
  },

  /**
   * List Seller Discounts
   * GET /api/seller/discounts
   */
  async getDiscounts() {
    if (!USE_MOCK_API && canAccessSellerApi('/api/seller/discounts')) {
      try {
        const response = await apiClient.get('/api/seller/discounts');
        const list = response.data?.data || response.data;
        if (Array.isArray(list)) return list;
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/discounts');
        } else {
          console.warn('GET /api/seller/discounts notice:', err?.message);
        }
      }
    }

    if (!USE_MOCK_API) return [];

    await delay(100);
    return [];
  },

  /**
   * Get Single Discount Details
   * GET /api/seller/discounts/{id}
   */
  async getDiscountById(id) {
    if (!USE_MOCK_API && canAccessSellerApi('/api/seller/discounts')) {
      try {
        const response = await apiClient.get(`/api/seller/discounts/${id}`);
        const data = response.data?.data || response.data;
        if (data) return data;
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/discounts');
        }
      }
    }

    await delay(100);
    return null;
  },

  /**
   * Update Discount Details
   * PUT /api/seller/discounts/{id}
   */
  async updateDiscount(id, discountData) {
    if (!USE_MOCK_API) {
      if (!canAccessSellerApi('/api/seller/discounts')) {
        throw new Error('Discount update is currently restricted for this account.');
      }
      try {
        const response = await apiClient.put(`/api/seller/discounts/${id}`, buildDiscountPayload(discountData));
        const data = response.data?.data || response.data;
        if (data) return data;
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/discounts');
        }
        throw new Error(err?.response?.data?.message || err?.message || 'Failed to update discount.');
      }
    }

    await delay(150);
    return { id, ...discountData };
  },
};

export default discountService;

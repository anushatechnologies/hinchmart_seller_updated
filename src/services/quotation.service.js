import { apiClient, delay, USE_MOCK_API, canAccessSellerApi, markSellerApiForbidden } from './apiClient.js';
import { db } from '../mock/db.js';
import { enquiryService } from './enquiry.service.js';

function normalizeQuotationItem(q) {
  return {
    ...q,
    id: q.quotationId ? `quot_${q.quotationId}` : q.id || `quot_${Date.now()}`,
    quotationId: Number(q.quotationId || String(q.id || '').replace(/^quot_/, '')) || q.quotationId,
    quotationNumber: q.quotationNumber || `QTN-${q.quotationId || q.id || '101'}`,
    buyer: {
      name: q.buyerName || q.buyer?.name || 'Buyer',
      company: q.buyerCompany || q.buyer?.company || q.buyerName || 'Client Ltd',
      email: q.buyerEmail || q.buyer?.email || '',
      phone: q.buyerPhone || q.buyer?.phone || '',
    },
    total: q.grandTotal ?? q.total ?? 0,
  };
}

export const quotationService = {
  /**
   * 6.3 GET /api/seller/quotations
   */
  async getQuotations(filters = {}) {
    if (!USE_MOCK_API && canAccessSellerApi('/api/seller/quotations')) {
      try {
        const response = await apiClient.get('/api/seller/quotations');
        const rawList = response.data?.data || response.data;
        if (Array.isArray(rawList)) {
          let mapped = rawList.map(normalizeQuotationItem);
          if (filters.status && filters.status !== 'All') {
            mapped = mapped.filter((q) => String(q.status || '').toLowerCase() === filters.status.toLowerCase());
          }
          if (filters.search) {
            const q = filters.search.toLowerCase();
            mapped = mapped.filter(
              (item) =>
                (item.quotationNumber || '').toLowerCase().includes(q) ||
                (item.buyer?.company || '').toLowerCase().includes(q) ||
                (item.buyer?.name || '').toLowerCase().includes(q)
            );
          }
          return mapped;
        }
      } catch (apiErr) {
        if (apiErr?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/quotations');
        }
      }
    }

    if (!USE_MOCK_API) return [];

    await delay(100);
    let quotations = db.getQuotations();

    if (filters.status && filters.status !== 'All') {
      quotations = quotations.filter((q) => q.status.toLowerCase() === filters.status.toLowerCase());
    }

    if (filters.search) {
      const q = filters.search.toLowerCase();
      quotations = quotations.filter(
        (item) =>
          (item.quotationNumber || '').toLowerCase().includes(q) ||
          (item.buyer?.company || '').toLowerCase().includes(q) ||
          (item.buyer?.name || '').toLowerCase().includes(q)
      );
    }

    return quotations;
  },

  async getQuotationById(id) {
    const cleanId = String(id).replace(/^quot_/, '').trim();
    if (!USE_MOCK_API) {
      if (canAccessSellerApi('/api/seller/quotations')) {
        try {
          const response = await apiClient.get(`/api/seller/quotations/${cleanId}`);
          const data = response.data?.data || response.data;
          if (data && typeof data === 'object') return normalizeQuotationItem(data);
        } catch (err) {
          if (err?.response?.status === 403) {
            markSellerApiForbidden('/api/seller/quotations');
          }
        }
      }

      const list = await this.getQuotations();
      const matched = (list || []).find(
        (q) =>
          String(q.id) === String(id) ||
          String(q.quotationId) === cleanId ||
          String(q.quotationNumber) === String(id)
      );
      if (matched) return matched;
      throw new Error('Quotation not found');
    }

    await delay(100);
    const quotation = db.getQuotationById(id);
    if (!quotation) throw new Error('Quotation not found');
    return quotation;
  },

  /**
   * 5.2 POST /api/seller/quotations (Submit Quotation Proposal to Buyer)
   * Request Body: { enquiryId, quotedPricePerUnit, validUntil, notes }
   */
  async createQuotation(quotationData) {
    // Body of POST /api/seller/quotations:
    // { enquiryId, buyerName, buyerEmail, validUntil, items: [{ productId, productName, quantity, unit, quotedRate, gstRate }],
    //   freightCharges, paymentTerms, deliveryTimeline }
    // No invented defaults: a quotation goes to a real buyer, so missing data is an error, not a placeholder.
    const enquiryId = Number(String(quotationData.enquiryId || '').replace(/^enq_/, '')) || null;
    const rawValidUntil =
      quotationData.validUntil ||
      (quotationData.validityDays
        ? new Date(Date.now() + Number(quotationData.validityDays) * 86400000).toISOString()
        : '');
    const validUntil = String(rawValidUntil).split('T')[0];
    const buyerName = String(quotationData.buyerName || quotationData.buyer?.name || '').trim();
    const buyerEmail = String(quotationData.buyerEmail || quotationData.buyer?.email || '').trim();

    const items = (quotationData.items || []).map((i) => {
      const quantity = Number(i.quantity);
      const listRate = Number(i.quotedRate ?? i.unitPrice ?? i.price);
      const discount = Number(i.discountPercent || 0);
      // Quoted rate is the per-unit price after the line discount (before GST)
      const quotedRate =
        i.netTaxable !== undefined && quantity > 0
          ? Number(i.netTaxable) / quantity
          : listRate * (1 - Math.min(Math.max(discount, 0), 100) / 100);
      const productId = Number(String(i.productId ?? '').replace(/^sp_/, ''));
      return {
        productId: productId > 0 ? productId : undefined,
        productName: String(i.productName || i.productTitle || i.name || '').trim(),
        quantity,
        unit: i.unit || undefined,
        quotedRate: Math.round(quotedRate * 100) / 100,
        gstRate: Number(i.gstRate ?? 18),
      };
    });

    const missing = [];
    if (!buyerName) missing.push('buyer name');
    if (!validUntil) missing.push('validity date');
    if (items.length === 0) missing.push('at least one item');
    items.forEach((it, idx) => {
      if (!it.productName) missing.push(`item ${idx + 1} name`);
      if (!(it.quantity > 0)) missing.push(`item ${idx + 1} quantity`);
      if (!(it.quotedRate > 0)) missing.push(`item ${idx + 1} rate`);
    });
    if (missing.length) {
      throw new Error(`Please fill in: ${missing.join(', ')}.`);
    }

    const payload = {
      enquiryId: enquiryId || undefined,
      buyerName,
      buyerEmail: buyerEmail || undefined,
      validUntil,
      items,
      freightCharges: Number(quotationData.freightCharges ?? quotationData.freightCharge ?? 0),
      paymentTerms: quotationData.paymentTerms || undefined,
      deliveryTimeline: quotationData.deliveryTimeline || quotationData.deliveryTerms || undefined,
    };

    if (!USE_MOCK_API) {
      try {
        const response = await apiClient.post('/api/seller/quotations', payload);
        const data = response.data?.data || response.data;
        if (data) return normalizeQuotationItem(data);
      } catch (apiErr) {
        if (apiErr?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/quotations');
        }
        throw new Error(apiErr?.response?.data?.message || apiErr?.message || 'Failed to create quotation.');
      }
    }

    await delay(300);
    return db.createQuotation(quotationData);
  },

  // The Seller API offers only POST and GET /api/seller/quotations: a sent quotation cannot be edited or deleted.
  async updateQuotation(id, updates) {
    if (!USE_MOCK_API) {
      throw new Error('A quotation cannot be changed after it is sent. Create a new quotation with the revised terms.');
    }
    await delay(250);
    return db.updateQuotation(id, updates);
  },

  async deleteQuotation(id) {
    if (!USE_MOCK_API) {
      throw new Error('A sent quotation cannot be deleted.');
    }
    await delay(200);
    return db.deleteQuotation(id);
  },

  /**
   * 5.1 GET /api/seller/enquiries (View Buyer RFQ Enquiries - /quotations/enquiries was 404)
   */
  async getEnquiries() {
    return enquiryService.getEnquiries();
  },
};

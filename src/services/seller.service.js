import {
  apiClient,
  delay,
  USE_MOCK_API,
  hasValidLiveAuth,
  canAccessSellerApi,
  markSellerApiForbidden,
  onSellerPermissionsReset,
} from './apiClient.js';
import { db } from '../mock/db.js';
import { sellerOnboardingService, toBackendDocumentType } from './sellerOnboarding.service.js';

/** Maps backend VerificationStatus to the label the Documents page shows. */
function toDocumentStatusLabel(rawStatus) {
  const s = String(rawStatus || '').toUpperCase();
  if (s.includes('VERIF') || s.includes('APPROV')) return 'Verified';
  if (s.includes('REJECT')) return 'Rejected';
  if (s.includes('EXPIRE')) return 'Expired';
  if (s === 'NOT_UPLOADED') return 'Not Uploaded';
  return 'Pending';
}
import { inventoryService } from './inventory.service.js';

let cachedStoreProfile = null;
let cachedStoreSellerId = null;
let lastStoreCheckTime = 0;

onSellerPermissionsReset(() => {
  cachedStoreProfile = null;
  cachedStoreSellerId = null;
  lastStoreCheckTime = 0;
});

export const sellerService = {
  async getProfile(sellerId) {
    if (sellerId) {
      try {
        return await sellerOnboardingService.getSellerProfile(sellerId);
      } catch (err) {
        // Fallback
      }
    }
    await delay(100);
    return sellerOnboardingService.getSellerProfile(null);
  },

  async updateProfile(updates, explicitSellerId = null) {
    const current = db.getSeller() || {};
    const resolvedId =
      explicitSellerId ||
      current.sellerId ||
      current.id ||
      (typeof localStorage !== 'undefined'
        ? localStorage.getItem('sellerId') || localStorage.getItem('hinchmart_seller_id')
        : null);

    if (!USE_MOCK_API && hasValidLiveAuth() && resolvedId) {
      const hasBankUpdate = Boolean(updates.bankDetails);
      const hasBusinessUpdate = Boolean(
        updates.companyName ||
          updates.companyEmail ||
          updates.businessPhone ||
          updates.businessType ||
          updates.employees ||
          updates.legal ||
          updates.address ||
          updates.description ||
          updates.website ||
          updates.minOrderValue !== undefined
      );

      if (hasBusinessUpdate) {
        await sellerOnboardingService.submitBusinessDetails(resolvedId, {
          ...current,
          ...updates,
          ...(updates.legal || {}),
          ...(updates.address || {}),
        });
      }

      if (hasBankUpdate) {
        const bank = updates.bankDetails;
        const rawAccount = String(bank.accountNumber || '');
        if (/[x•*]/i.test(rawAccount)) {
          // The profile only ever holds the masked number; the backend needs the full one to change bank details
          throw new Error('Please enter the full bank account number (the saved one is masked) to update bank details.');
        }
        await sellerOnboardingService.submitBankDetails(resolvedId, {
          accountHolderName: bank.accountName || bank.accountHolderName || current.name || '',
          bankName: bank.bankName || '',
          accountNumber: rawAccount,
          confirmAccountNumber: bank.confirmAccountNumber || rawAccount,
          ifscCode: bank.ifsc || bank.ifscCode || '',
          // Keep the existing account type instead of silently switching SAVINGS accounts to CURRENT
          accountType: bank.accountType || current.bankDetails?.accountType || current.accountType || '',
          branch: bank.branch || '',
        });
      }
    } else {
      await delay(150);
    }

    const mergedUpdates = {
      ...updates,
      ...(updates.legal ? { legal: { ...(current.legal || {}), ...updates.legal } } : {}),
      ...(updates.address ? { address: { ...(current.address || {}), ...updates.address } } : {}),
      ...(updates.bankDetails ? { bankDetails: { ...(current.bankDetails || {}), ...updates.bankDetails } } : {}),
    };
    return db.updateSeller(mergedUpdates);
  },

  async getDocumentVault(sellerId) {
    return sellerOnboardingService.getDocumentVault(sellerId);
  },

  /**
   * 5.1 GET /api/seller/documents
   */
  async getDocuments(sellerId) {
    const localDocs = (db.getDocuments ? db.getDocuments() : []) || [];
    let storedPhotos = {};
    if (typeof localStorage !== 'undefined') {
      try {
        storedPhotos = JSON.parse(localStorage.getItem('hinchmart_kyc_photos') || '{}');
      } catch (_) {}
    }

    const baseTemplates = [
      { documentType: 'PAN', label: 'PAN Card', name: 'PAN Card', fileName: null, fileUrl: null, photoUrl: null, status: 'Not Uploaded' },
      { documentType: 'AADHAAR', label: 'Aadhaar Card', name: 'Aadhaar Card', fileName: null, fileUrl: null, photoUrl: null, status: 'Not Uploaded' },
      { documentType: 'GSTIN', label: 'GSTIN Certificate', name: 'GSTIN Certificate', fileName: null, fileUrl: null, photoUrl: null, status: 'Not Uploaded' },
      { documentType: 'INCORPORATION', label: 'Certificate of Incorporation', name: 'Certificate of Incorporation', fileName: null, fileUrl: null, photoUrl: null, status: 'Not Uploaded' },
      { documentType: 'MSME', label: 'MSME/Udyam Registration', name: 'MSME Registration', fileName: null, fileUrl: null, photoUrl: null, status: 'Not Uploaded' },
      { documentType: 'TRADE_LICENSE', label: 'Trade License', name: 'Trade License', fileName: null, fileUrl: null, photoUrl: null, status: 'Not Uploaded' },
    ];

    let backendList = [];
    if (!USE_MOCK_API && canAccessSellerApi('/api/seller/documents')) {
      try {
        const response = await apiClient.get('/api/seller/documents');
        const rawList = response.data?.data || response.data;
        if (Array.isArray(rawList)) {
          backendList = rawList;
        }
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/documents');
        }
      }
    }

    // Merge: Base Templates + Live Backend + Local DB Documents + Stored KYC Photos
    return baseTemplates.map((tpl) => {
      const merged = { ...tpl };

      // 1. Backend Match
      const bMatch = backendList.find(
        (m) => toBackendDocumentType(m.documentType || m.type) === toBackendDocumentType(tpl.documentType)
      );
      if (bMatch && bMatch.status && bMatch.status !== 'Not Uploaded') {
        Object.assign(merged, bMatch);
        merged.status = toDocumentStatusLabel(bMatch.status);
      }

      // 2. Local DB Compliance Document Match
      const lMatch = localDocs.find((d) => {
        const t = (d.type || d.documentType || d.name || '').toUpperCase();
        if (tpl.documentType === 'PAN' && t.includes('PAN')) return true;
        if (tpl.documentType === 'AADHAAR' && (t.includes('AADHAAR') || t.includes('AADHAR'))) return true;
        if (tpl.documentType === 'GSTIN' && t.includes('GST')) return true;
        return t === tpl.documentType;
      });

      if (lMatch && (lMatch.fileName || lMatch.fileUrl || lMatch.photoUrl)) {
        merged.fileName = lMatch.fileName || merged.fileName;
        merged.fileUrl = lMatch.fileUrl || lMatch.photoUrl || merged.fileUrl;
        merged.photoUrl = lMatch.photoUrl || lMatch.fileUrl || merged.photoUrl;
        merged.fileSize = lMatch.fileSize || merged.fileSize;
        merged.documentNumber = lMatch.documentNumber || merged.documentNumber;
        // The backend review status (Verified / Rejected / Expired) always wins over the local copy
        if (!bMatch || merged.status === 'Not Uploaded') {
          merged.status = lMatch.status || 'Pending';
        }
        merged.notes = lMatch.notes || merged.notes;
      }

      // 3. Stored KYC Photos Match (exact uploaded photo)
      const pMatch = storedPhotos[tpl.documentType];
      if (pMatch && pMatch.dataUrl) {
        merged.photoUrl = pMatch.dataUrl;
        merged.fileUrl = pMatch.dataUrl;
        merged.fileName = pMatch.fileName || merged.fileName || `${tpl.label.toLowerCase().replace(/\s+/g, '_')}.jpg`;
        merged.fileSize = pMatch.fileSize || merged.fileSize || '1.1 MB';
        if (merged.status === 'Not Uploaded') {
          merged.status = 'Pending';
        }
      }

      return merged;
    });
  },

  /**
   * 5.2 POST /api/seller/documents
   * Body: { documentType: "PAN", fileName: "...", fileUrl: "..." }
   */
  async uploadDocument(docData) {
    if (!USE_MOCK_API) {
      // POST /api/seller/documents (multipart: documentType, file). A real file is required and errors are shown.
      if (!(docData.file instanceof File || docData.file instanceof Blob)) {
        throw new Error('Please choose a document file (JPG, PNG or PDF) to upload.');
      }
      const docType = toBackendDocumentType(docData.documentType || docData.type);
      const formData = new FormData();
      formData.append('documentType', docType);
      formData.append('file', docData.file, docData.fileName || docData.name || docData.file.name || `${docType.toLowerCase()}.pdf`);
      try {
        const response = await apiClient.post('/api/seller/documents', formData);
        return response.data?.data || response.data;
      } catch (apiErr) {
        throw new Error(apiErr?.response?.data?.message || apiErr?.message || 'Failed to upload document.');
      }
    }

    await delay(200);
    return db.uploadDocument(docData);
  },

  async uploadMandatoryDocument(sellerId, documentType, file, fileUrl = null) {
    return sellerOnboardingService.uploadMandatoryDocument(sellerId, documentType, file, fileUrl);
  },

  async updateDocument(id, updates) {
    await delay(300);
    return db.updateDocument(id, updates);
  },

  async saveComplianceDocument(docType, docData) {
    await delay(350);
    return db.saveComplianceDocument(docType, docData);
  },

  async deleteDocument(id) {
    await delay(250);
    return db.deleteDocument(id);
  },

  async approveDocument(id, notes) {
    await delay(300);
    return db.approveDocument(id, notes);
  },

  async rejectDocument(id, reason) {
    await delay(300);
    return db.rejectDocument(id, reason);
  },

  async approveAllDocuments() {
    await delay(450);
    return db.approveAllDocuments();
  },

  async resetDocuments() {
    await delay(300);
    return db.resetDocuments();
  },

  async submitForVerification(sellerId) {
    if (!USE_MOCK_API) {
      if (!sellerId) {
        throw new Error('Seller ID missing. Please complete seller onboarding first.');
      }
      // Never fake a local "Under Review" state in live mode: the admin must actually receive the submission.
      return sellerOnboardingService.finalSubmit(sellerId);
    }
    await delay(400);
    return db.updateSeller({
      verificationStatus: 'Under Review',
      verificationProgress: {
        mobileVerified: true,
        emailVerified: true,
        businessDetails: true,
        gstVerified: true,
        documentsApproved: false,
      },
    });
  },

  /**
   * 1.1 GET /api/seller/store (Get Own Store Profile)
   */
  async getStoreProfile() {
    const seller = db.getSeller();
    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const activeCacheKey = String(storedSellerId || seller?.sellerId || seller?.id || '');
    const now = Date.now();
    if (cachedStoreProfile && cachedStoreSellerId === activeCacheKey && now - lastStoreCheckTime < 60000) {
      return cachedStoreProfile;
    }

    const storedLogo = typeof localStorage !== 'undefined' ? localStorage.getItem('hinchmart_seller_logo') : null;
    const storedBanner = typeof localStorage !== 'undefined' ? localStorage.getItem('hinchmart_seller_banner') : null;

    // Query backend /api/seller/store if authenticated and not forbidden
    if (!USE_MOCK_API && hasValidLiveAuth() && canAccessSellerApi('/api/seller/store')) {
      try {
        const response = await apiClient.get('/api/seller/store');
        const data = response.data?.data || response.data;
        if (data) {
          cachedStoreProfile = {
            ...data,
            logoUrl: data.logoUrl || data.logo || storedLogo || seller?.logo || null,
            bannerUrl: data.bannerUrl || data.banner || storedBanner || seller?.banner || null,
          };
          cachedStoreSellerId = activeCacheKey;
          lastStoreCheckTime = now;
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('hinchmart_store_active', 'true');
            if (cachedStoreProfile.logoUrl) localStorage.setItem('hinchmart_seller_logo', cachedStoreProfile.logoUrl);
            if (cachedStoreProfile.bannerUrl) localStorage.setItem('hinchmart_seller_banner', cachedStoreProfile.bannerUrl);
          }
          return cachedStoreProfile;
        }
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/store');
        }
        lastStoreCheckTime = now;
        cachedStoreSellerId = activeCacheKey;
      }
    }

    await delay(50);
    const resolvedId = storedSellerId || seller?.storeId || seller?.sellerId || seller?.id || (USE_MOCK_API ? 16 : null);
    const resolvedName = seller?.companyName || seller?.businessName || seller?.name || 'Seller Store';

    cachedStoreProfile = {
      storeId: resolvedId ? Number(resolvedId) || resolvedId : null,
      sellerId: resolvedId ? Number(resolvedId) || resolvedId : null,
      sellerName: resolvedName,
      name: seller?.storeName || resolvedName,
      slug: (seller?.storeName || resolvedName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
      logoUrl: storedLogo || seller?.logo || seller?.logoUrl || null,
      bannerUrl: storedBanner || seller?.banner || seller?.bannerUrl || null,
      description: seller?.description || '',
      status: USE_MOCK_API ? (seller?.status || 'ACTIVE') : (seller?.status || 'PENDING'),
      minOrderValue: Number(seller?.minOrderValue || 0),
      serviceRadiusKm: Number(seller?.serviceRadiusKm || 25),
      rating: Number(seller?.rating || 0),
      reviewCount: Number(seller?.reviewCount || 0),
    };
    cachedStoreSellerId = activeCacheKey;
    lastStoreCheckTime = now;

    return cachedStoreProfile;
  },

  /**
   * 1.2 PUT /api/seller/store (Update Own Store Profile)
   * Request Body: { name, logoUrl, bannerUrl, description, minOrderValue, serviceRadiusKm }
   */
  async updateStoreProfile(storeData) {
    // StoreUpdateRequest: name (required) + optional logo/banner/description/minOrderValue/serviceRadiusKm,
    // address (addressLine1/2, landmark, city, state, pincode, country, latitude, longitude) and pickup contact.
    // Fields not supplied by the caller keep their current server value, so a logo-only save never wipes the
    // pickup address that delivery uses.
    let current = {};
    if (!USE_MOCK_API && hasValidLiveAuth()) {
      try {
        current = (await this.getStoreProfile()) || {};
      } catch (_) {}
    }
    const pick = (key, ...aliases) => {
      for (const k of [key, ...aliases]) {
        if (storeData[k] !== undefined) return storeData[k];
      }
      return current[key];
    };
    const text = (v) => (v === undefined || v === null || String(v).trim() === '' ? undefined : String(v).trim());
    const num = (v) => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? undefined : Number(v));

    const payload = {
      name: String(pick('name', 'storeName', 'businessName') || '').trim(),
      logoUrl: text(pick('logoUrl', 'logo')),
      bannerUrl: text(pick('bannerUrl', 'banner')),
      description: text(pick('description')),
      minOrderValue: num(pick('minOrderValue')),
      serviceRadiusKm: num(pick('serviceRadiusKm')),
      addressLine1: text(pick('addressLine1')),
      addressLine2: text(pick('addressLine2')),
      landmark: text(pick('landmark')),
      city: text(pick('city')),
      state: text(pick('state')),
      pincode: text(pick('pincode')),
      country: text(pick('country')),
      latitude: num(pick('latitude')),
      longitude: num(pick('longitude')),
      pickupContactName: text(pick('pickupContactName')),
      pickupContactPhone: text(pick('pickupContactPhone')),
    };
    Object.keys(payload).forEach((k) => payload[k] === undefined && delete payload[k]);
    if (!payload.name) {
      throw new Error('Store name is required.');
    }

    cachedStoreProfile = null;
    cachedStoreSellerId = null;
    lastStoreCheckTime = 0;

    if (!USE_MOCK_API && hasValidLiveAuth()) {
      if (!canAccessSellerApi('/api/seller/store')) {
        throw new Error('Store updates require verified seller permission (/api/seller/store returned 403).');
      }
      try {
        const response = await apiClient.put('/api/seller/store', payload);
        const data = response.data?.data || response.data;
        if (typeof localStorage !== 'undefined') {
          if (payload.logoUrl) localStorage.setItem('hinchmart_seller_logo', payload.logoUrl);
          if (payload.bannerUrl) localStorage.setItem('hinchmart_seller_banner', payload.bannerUrl);
        }
        if (data) {
          cachedStoreProfile = data;
          return data;
        }
      } catch (err) {
        if (err?.response?.status === 403) {
          markSellerApiForbidden('/api/seller/store');
        }
        throw new Error(err?.response?.data?.message || err?.message || 'Failed to update store profile on backend.');
      }
    }

    await delay(100);
    if (typeof localStorage !== 'undefined') {
      if (payload.logoUrl) localStorage.setItem('hinchmart_seller_logo', payload.logoUrl);
      if (payload.bannerUrl) localStorage.setItem('hinchmart_seller_banner', payload.bannerUrl);
    }
    return db.updateSeller({
      ...payload,
      logo: payload.logoUrl,
      logoUrl: payload.logoUrl,
      banner: payload.bannerUrl,
      bannerUrl: payload.bannerUrl,
      storeName: payload.name,
      businessName: payload.name,
    });
  },

  /**
   * 6.1 GET /api/seller/warehouses (delegated to inventoryService to prevent duplicate API & mock leaks)
   */
  async getWarehouseAddresses() {
    return inventoryService.getWarehouses();
  },

  /**
   * 6.2 POST /api/seller/warehouses (delegated to inventoryService)
   */
  async saveWarehouseAddress(warehouseData) {
    return inventoryService.createWarehouse(warehouseData);
  },
};

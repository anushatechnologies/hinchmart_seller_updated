import {
  auth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from '../config/firebase.js';
import {
  apiClient,
  delay,
  USE_MOCK_API,
  hasValidLiveAuth,
  resolveLiveBackendToken,
  syncBackendSession,
  clearStoredBackendTokens,
  resetSellerApiPermissions,
  markSellerApiAllowed,
} from './apiClient.js';
import { db } from '../mock/db.js';
import { formatNameFromEmail } from '../utils/formatters.js';

export const authService = {
  /**
   * 1. Register seller with Firebase Email & Password + Backend User Sync
   */
  async registerSellerWithEmail(email, password, fullName, phone) {
    let firebaseUser = null;
    let token = null;

    if (auth) {
      try {
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        firebaseUser = userCredential.user;
        token = await firebaseUser.getIdToken();
      } catch (fbErr) {
        // Handled silently for offline / local-first dev accounts
      }
    }

    // Sync with backend database: POST /api/auth/sync
    let syncData = null;
    if (token && !USE_MOCK_API) {
      try {
        syncData = await this.syncUserWithBackend(fullName, phone);
      } catch (syncErr) {
        // Handled silently
      }
    }

    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    const sellerId = syncData?.sellerId || (cleanPhone ? `seller_${cleanPhone}` : `seller_${Date.now()}`);
    const sellerName = fullName || syncData?.name || (email ? email.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Authorized Seller');
    const companyName = `${sellerName} Enterprise`;

    const authData = {
      isAuthenticated: true,
      user: {
        id: sellerId,
        sellerId: sellerId,
        name: sellerName,
        fullName: sellerName,
        email: email || syncData?.email || '',
        phone: phone || syncData?.phone || (cleanPhone ? `+91 ${cleanPhone}` : '+91 98201 54321'),
        role: syncData?.role || 'CUSTOMER',
        companyName: companyName,
      },
      token: token || 'jwt_seller_' + Math.random().toString(36).substring(2),
    };

    db.setAuth(authData);
    db.updateSeller({
      id: sellerId,
      sellerId: sellerId,
      name: sellerName,
      fullName: sellerName,
      email: email,
      phone: authData.user.phone,
      mobile: cleanPhone,
      companyName: companyName,
      companyEmail: email,
    });

    return {
      success: true,
      user: authData.user,
      sellerId: sellerId,
      token: authData.token,
      syncData,
    };
  },

  /**
   * 2. Login seller with Firebase Email & Password
   */
  async loginSellerWithEmail(email, password) {
    if (!email || !email.trim()) {
      const err = new Error('Business email address is required.');
      err.code = 'auth/invalid-credential';
      throw err;
    }

    if (!password) {
      const err = new Error('Password is required.');
      err.code = 'auth/wrong-password';
      throw err;
    }

    const cleanEmail = email.trim().toLowerCase();
    let firebaseUser = null;
    let token = null;
    let firebaseAuthSuccess = false;

    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('hinchmart_registration_in_progress');
    }

    if (auth) {
      try {
        const userCredential = await signInWithEmailAndPassword(auth, cleanEmail, password);
        firebaseUser = userCredential.user;
        token = await firebaseUser.getIdToken();
        firebaseAuthSuccess = true;

        // Clear stale metadata from any previously signed-in seller account
        if (typeof localStorage !== 'undefined') {
          const prevUid = localStorage.getItem('hinchmart_seller_uid');
          if (prevUid && prevUid !== firebaseUser.uid) {
            clearStoredBackendTokens();
            [
              'hinchmart_seller_id',
              'sellerId',
              'seller_role',
              'seller_onboarding_status',
              'seller_approved',
            ].forEach((k) => localStorage.removeItem(k));
            resetSellerApiPermissions();
          }
          localStorage.setItem('hinchmart_seller_uid', firebaseUser.uid);
        }
      } catch (fbErr) {
        // If Firebase explicitly detects a wrong password, reject with clear password message
        if (fbErr.code === 'auth/wrong-password') {
          const err = new Error('Incorrect password. Please retry or click Forgot Password.');
          err.code = 'auth/wrong-password';
          throw err;
        }

        // If user does not exist in Firebase, verify against local database
        if (fbErr.code === 'auth/user-not-found') {
          const matchedSeller = db.getSellerByEmail(cleanEmail);
          if (matchedSeller && matchedSeller.password && matchedSeller.password !== password) {
            const err = new Error('Incorrect password. Please retry or click Forgot Password.');
            err.code = 'auth/wrong-password';
            throw err;
          }
          if (!matchedSeller) {
            const err = new Error('No registered account found with this email. Please click Register to create a seller account.');
            err.code = 'auth/user-not-found';
            throw err;
          }
        }

        // Modern Firebase returns auth/invalid-credential for wrong passwords (enumeration protection)
        if (
          fbErr.code === 'auth/invalid-credential' ||
          fbErr.code === 'auth/invalid-login-credentials'
        ) {
          const matchedSeller = db.getSellerByEmail(cleanEmail);
          if (matchedSeller && matchedSeller.password && matchedSeller.password === password) {
            // Local password matched
          } else {
            const err = new Error('Incorrect password. Please check your password or click Forgot Password to reset.');
            err.code = 'auth/wrong-password';
            throw err;
          }
        }
      }
    }

    // Lookup seller profile by email
    const matchedSeller = db.getSellerByEmail(cleanEmail);

    if (!firebaseAuthSuccess) {
      if (!matchedSeller) {
        const err = new Error('Incorrect password. Please check your credentials or click Forgot Password to reset.');
        err.code = 'auth/wrong-password';
        throw err;
      }

      // Strict password check for registered account
      if (matchedSeller.password && matchedSeller.password !== password) {
        const err = new Error('Incorrect password. Please retry or click Forgot Password.');
        err.code = 'auth/wrong-password';
        throw err;
      }
    }

    const emailPrefixName = formatNameFromEmail(cleanEmail);
    const isCleanEmailRajesh = cleanEmail.includes('rajesh');

    const sanitizeName = (n) => {
      if (!n || typeof n !== 'string') return null;
      const trimmed = n.trim();
      if (!isCleanEmailRajesh && /rajesh/i.test(trimmed)) return null;
      if (trimmed === 'Seller Admin' || trimmed === 'Authorized Seller') return null;
      return trimmed;
    };

    let userDetails = null;
    let syncData = null;
    if (token && !USE_MOCK_API) {
      try {
        const candidateSyncName =
          sanitizeName(firebaseUser?.displayName) ||
          sanitizeName(matchedSeller?.fullName) ||
          sanitizeName(matchedSeller?.name) ||
          emailPrefixName;

        syncData = await this.syncUserWithBackend(
          candidateSyncName,
          matchedSeller?.phone || matchedSeller?.mobile
        );
      } catch (syncErr) {
        // Handled silently
      }

      try {
        userDetails = await this.fetchCurrentUserDetails();
      } catch (meErr) {
        // Handled silently
      }
    }

    const sellerName =
      sanitizeName(firebaseUser?.displayName) ||
      sanitizeName(userDetails?.name) ||
      sanitizeName(syncData?.name) ||
      sanitizeName(matchedSeller?.fullName) ||
      sanitizeName(matchedSeller?.name) ||
      emailPrefixName;

    const companyName =
      (userDetails?.companyName && (isCleanEmailRajesh || !/rajesh/i.test(userDetails.companyName)) ? userDetails.companyName : null) ||
      (matchedSeller?.companyName && (isCleanEmailRajesh || !/rajesh/i.test(matchedSeller.companyName)) && matchedSeller.companyName !== 'Registered Enterprise' ? matchedSeller.companyName : null) ||
      `${sellerName} Enterprise`;

    const sellerPhone =
      syncData?.phone ||
      userDetails?.phone ||
      matchedSeller?.phone ||
      matchedSeller?.mobile ||
      '+91 98201 54321';

    const cleanMobile = String(sellerPhone).replace(/\D/g, '').slice(-10);
    const resolvedRawId =
      syncData?.sellerId ||
      userDetails?.sellerId ||
      matchedSeller?.sellerId ||
      matchedSeller?.id ||
      (USE_MOCK_API
        ? (cleanMobile ? `seller_${cleanMobile}` : (firebaseUser?.uid ? `seller_${firebaseUser.uid.substring(0, 10)}` : `seller_${Date.now()}`))
        : null);

    const cleanSellerId = resolvedRawId ? String(resolvedRawId).replace(/^seller_/, '') : null;
    const sellerId = cleanSellerId || null;

    const resolvedRole = String(
      syncData?.role || userDetails?.role || (USE_MOCK_API ? matchedSeller?.role || 'SELLER' : 'CUSTOMER')
    ).toUpperCase();
    const backendStatus = String(
      syncData?.onboardingStatus ||
      syncData?.verificationStatus ||
      syncData?.status ||
      userDetails?.onboardingStatus ||
      userDetails?.verificationStatus ||
      userDetails?.status ||
      ''
    ).toUpperCase();
    const isRoleSellerOrAdmin =
      resolvedRole === 'SELLER' ||
      resolvedRole === 'ROLE_SELLER' ||
      resolvedRole === 'ADMIN' ||
      resolvedRole === 'ROLE_ADMIN' ||
      resolvedRole === 'SUPER_ADMIN';
    const isRoleCustomer = resolvedRole === 'CUSTOMER' || resolvedRole === 'ROLE_CUSTOMER';
    const isBackendApproved =
      isRoleSellerOrAdmin ||
      (!isRoleCustomer && ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(backendStatus)) ||
      (USE_MOCK_API && ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(matchedSeller?.status || '').toUpperCase()));

    const resolvedOnboardingStatus = isBackendApproved ? 'VERIFIED' : (backendStatus || 'PENDING');
    const resolvedVerificationStatus = isBackendApproved ? 'VERIFIED' : 'PENDING';
    const resolvedStatus = isBackendApproved ? 'ACTIVE' : 'PENDING';

    if (typeof localStorage !== 'undefined') {
      if (sellerId) {
        localStorage.setItem('hinchmart_seller_id', String(sellerId));
        localStorage.setItem('sellerId', String(sellerId));
      } else {
        localStorage.removeItem('hinchmart_seller_id');
        localStorage.removeItem('sellerId');
      }
      localStorage.setItem('seller_role', resolvedRole);
      localStorage.setItem('seller_onboarding_status', resolvedOnboardingStatus);
      if (isBackendApproved) {
        localStorage.setItem('seller_approved', 'true');
        markSellerApiAllowed();
      } else {
        localStorage.setItem('seller_approved', 'false');
      }
    }

    const authData = {
      isAuthenticated: true,
      user: {
        id: sellerId || syncData?.userId || userDetails?.userId || firebaseUser?.uid || null,
        sellerId: sellerId,
        name: sellerName,
        fullName: sellerName,
        email: cleanEmail,
        phone: sellerPhone,
        role: resolvedRole,
        companyName: companyName,
        verified: isBackendApproved,
        verificationStatus: resolvedVerificationStatus,
        onboardingStatus: resolvedOnboardingStatus,
        status: resolvedStatus,
      },
      token:
        syncData?.accessToken ||
        token ||
        db.getAuth()?.token ||
        'jwt_seller_' + Math.random().toString(36).substring(2),
    };

    db.setAuth(authData);

    const updatedSeller = {
      ...(matchedSeller || {}),
      id: sellerId || matchedSeller?.id || null,
      sellerId: sellerId,
      name: sellerName,
      fullName: sellerName,
      companyName: companyName,
      email: cleanEmail,
      phone: sellerPhone,
      mobile: cleanMobile,
      role: resolvedRole,
      verified: isBackendApproved,
      verificationStatus: resolvedVerificationStatus,
      onboardingStatus: resolvedOnboardingStatus,
      status: resolvedStatus,
    };
    db.updateSeller(updatedSeller);

    return {
      success: true,
      user: authData.user,
      seller: updatedSeller,
      sellerId: sellerId,
      token: authData.token,
      data: syncData || userDetails || updatedSeller,
    };
  },

  /**
   * 3. Logout Seller (Endpoint 5: POST /api/auth/logout)
   */
  async logoutSeller() {
    try {
      await apiClient.post('/api/auth/logout');
    } catch (err) {
      // Backend logout is best-effort
    }

    if (auth) {
      try {
        await signOut(auth);
      } catch (err) {
        console.warn('Firebase SignOut notice:', err.message);
      }
    }
    if (typeof db.logout === 'function') {
      db.logout();
    } else if (typeof db.clearAuth === 'function') {
      db.clearAuth();
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('hinchmart_seller_uid');
      localStorage.removeItem('hinchmart_seller_token');
      localStorage.removeItem('hinchmart_seller_id');
      localStorage.removeItem('accessToken');
      localStorage.removeItem('sellerToken');
      localStorage.removeItem('authToken');
      localStorage.removeItem('token');
      localStorage.removeItem('sellerUser');
      localStorage.removeItem('sellerId');
      localStorage.removeItem('hinchmart_auth');
      localStorage.removeItem('hinchmart_seller');
      localStorage.removeItem('seller_approved');
      localStorage.removeItem('seller_role');
      localStorage.removeItem('seller_onboarding_status');
    }
    try {
      resetSellerApiPermissions();
    } catch (_) {}
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('hinchmart_registration_in_progress');
      sessionStorage.removeItem('hinchmart_onboarding_seller_id');
      sessionStorage.removeItem('otp_phone');
      sessionStorage.removeItem('mock_otp');
    }
    return { success: true };
  },

  /**
   * 3b. Forgot Password — send Firebase password reset link
   */
  async forgotPassword(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) {
      throw new Error('Please enter your registered business email address.');
    }
    if (auth && !USE_MOCK_API) {
      await sendPasswordResetEmail(auth, cleanEmail);
    }
    return { success: true };
  },

  /**
   * 4. Get Current Firebase User
   */
  getCurrentFirebaseUser() {
    return auth?.currentUser || null;
  },

  /**
   * 5. Get Firebase ID Token (with optional force refresh)
   */
  async getFirebaseIdToken(forceRefresh = false) {
    const user = auth?.currentUser;
    if (user && typeof user.getIdToken === 'function') {
      return await user.getIdToken(forceRefresh);
    }
    return db.getAuth()?.token || null;
  },

  /**
   * 6. POST /api/auth/sync (Endpoint 2)
   * Synchronizes Firebase user with backend MySQL database and returns Spring Boot JWT accessToken
   */
  async syncUserWithBackend(name, phone) {
    try {
      const user = auth?.currentUser;
      const cleanPhone = phone ? (phone.startsWith('+91') ? phone : `+91${phone.replace(/\D/g, '')}`) : undefined;
      const userEmail = user?.email || db.getAuth()?.user?.email || '';
      const fallbackCleanName = formatNameFromEmail(userEmail);

      const data = await syncBackendSession({
        email: userEmail || undefined,
        name: name || user?.displayName || fallbackCleanName,
        phone: cleanPhone || user?.phoneNumber || undefined,
      });
      if (data) {
        return data;
      }
    } catch (err) {
      console.warn('Backend /api/auth/sync notice:', err?.response?.data?.message || err.message);
    }

    if (!USE_MOCK_API) {
      return null;
    }

    await delay(150);
    const currentUser = auth?.currentUser;
    const currentAuthUser = db.getAuth()?.user;
    const userEmail = currentUser?.email || currentAuthUser?.email || '';
    const resolvedFallbackName = name || currentUser?.displayName || formatNameFromEmail(userEmail);

    return {
      userId: currentAuthUser?.id || 109,
      firebaseUid: currentUser?.uid || 'seller_' + Date.now(),
      email: userEmail,
      name: resolvedFallbackName,
      phone: phone || currentUser?.phoneNumber || currentAuthUser?.phone || '',
      role: 'SELLER',
      sellerId: currentAuthUser?.sellerId || (typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null) || 16,
      claims: { role: 'SELLER' },
    };
  },

  /**
   * 7. GET /api/auth/me (Endpoint 3) - Current Authenticated User Profile
   */
  async fetchCurrentUserDetails() {
    try {
      const response = await apiClient.get('/api/auth/me');
      const data = response.data?.data || response.data;
      if (data && (data.userId || data.sellerId || data.customerId || data.email)) {
        // Never treat customer/user primary key (e.g. userId=1) as sellerId
        const resolvedSellerId = data.sellerId || null;
        if (typeof localStorage !== 'undefined' && resolvedSellerId) {
          localStorage.setItem('sellerId', String(resolvedSellerId));
          localStorage.setItem('hinchmart_seller_id', String(resolvedSellerId));
        }
        const resolvedRole = String(data.role || 'CUSTOMER').toUpperCase();
        return {
          userId: data.userId || data.customerId || null,
          sellerId: resolvedSellerId,
          storeId: resolvedSellerId,
          firebaseUid: data.firebaseUid,
          email: data.email,
          name: data.name,
          fullName: data.name,
          phone: data.phone,
          role: resolvedRole,
          onboardingStatus: data.onboardingStatus,
          verificationStatus: data.verificationStatus,
          status: data.status,
          claims: data.claims || { role: resolvedRole },
          isProfileComplete: data.isProfileComplete ?? true,
        };
      }
    } catch (err) {
      console.warn('Backend /api/auth/me notice:', err?.response?.data?.message || err.message);
    }

    if (!USE_MOCK_API) {
      return null;
    }

    const storedSellerId = typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null;
    const authState = db.getAuth();
    const seller = db.getSeller();
    const rawId = storedSellerId || authState?.user?.sellerId || seller?.sellerId || seller?.id;
    const cleanId = String(rawId || '').replace(/^seller_/, '');
    const resolvedSellerId = Number(cleanId) || 16;

    const currentUser = auth?.currentUser;
    const resolvedEmail = currentUser?.email || authState?.user?.email || seller?.email || 'seller@hinchmart.com';
    const resolvedName =
      currentUser?.displayName ||
      authState?.user?.name ||
      seller?.fullName ||
      seller?.name ||
      (resolvedEmail ? resolvedEmail.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Authorized Seller');
    const resolvedPhone = currentUser?.phoneNumber || seller?.phone || authState?.user?.phone || '+919848054013';

    return {
      userId: resolvedSellerId,
      sellerId: resolvedSellerId,
      storeId: resolvedSellerId,
      firebaseUid: currentUser?.uid || 'seller_uid',
      email: resolvedEmail,
      name: resolvedName,
      fullName: resolvedName,
      companyName: seller?.companyName || `${resolvedName} Enterprise`,
      phone: resolvedPhone,
      role: 'SELLER',
      status: seller?.status || 'ACTIVE',
      claims: { role: 'SELLER' },
      isProfileComplete: true,
    };
  },

  /**
   * 8. POST /api/auth/refresh-token (Endpoint 4) - Session Refresh / Token Re-evaluation
   */
  async refreshSession() {
    try {
      const res = await apiClient.post('/api/auth/refresh-token');
      const data = res.data?.data || res.data;
      if (data) return data;
    } catch (err) {
      console.warn('POST /api/auth/refresh-token notice (re-syncing via Firebase ID token):', err.message);
    }

    // Phase 3 Flow: Retrieve fresh Firebase ID Token silently and call POST /api/auth/sync
    const refreshedToken = await resolveLiveBackendToken(true);
    if (refreshedToken) {
      return await this.fetchCurrentUserDetails();
    }
    return null;
  },

  /**
   * 9. POST /api/auth/claim-admin (Endpoint 6) - Claim Admin Role
   */
  async claimAdminRole() {
    const res = await apiClient.post('/api/auth/claim-admin');
    return res.data?.data || res.data;
  },

  /**
   * 10. Post-Approval Role Verification & Custom Claims Refresh
   */
  async refreshSellerRole() {
    try {
      if (auth?.currentUser && typeof auth.currentUser.getIdToken === 'function') {
        await auth.currentUser.getIdToken(true);
      }
      const syncData = await syncBackendSession({}, { forceRefresh: true });
      const meData = syncData || (await this.fetchCurrentUserDetails());
      const role = String(meData?.role || meData?.claims?.role || 'CUSTOMER').toUpperCase();
      const isSeller = role === 'SELLER' || role === 'ROLE_SELLER' || role === 'ADMIN' || role === 'ROLE_ADMIN';
      return {
        isSeller,
        role,
        sellerId: meData?.sellerId || null,
        data: meData,
      };
    } catch (err) {
      console.warn('refreshSellerRole notice:', err.message);
      return { isSeller: false, role: 'CUSTOMER', sellerId: null };
    }
  },
};

export default authService;

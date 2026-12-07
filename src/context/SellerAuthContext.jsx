import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
  onIdTokenChanged,
} from '../config/firebase.js';
import { isVerificationRequired, resetSyncThrottle } from '../services/apiClient.js';
import apiClient, {
  resetSellerApiPermissions,
  markSellerApiAllowed,
  clearStoredBackendTokens,
  getStoredBackendToken,
  syncBackendSession,
  USE_MOCK_API,
} from '../api/apiClient.js';
import { db } from '../mock/db.js';
import { useAuthStore } from '../store/authStore.js';
import { useUIStore } from '../store/uiStore.js';

const SESSION_METADATA_KEYS = [
  'hinchmart_seller_uid',
  'hinchmart_seller_id',
  'sellerId',
  'seller_role',
  'seller_onboarding_status',
  'seller_approved',
];

function clearLocalSellerSession() {
  clearStoredBackendTokens();
  if (typeof localStorage !== 'undefined') {
    SESSION_METADATA_KEYS.forEach((k) => localStorage.removeItem(k));
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem('hinchmart_registration_in_progress');
  }
  resetSellerApiPermissions();
  db.logout();
  useAuthStore.setState({ isAuthenticated: false, user: null, token: null });
}

const SellerAuthContext = createContext(null);

export const SellerAuthProvider = ({ children }) => {
  const [user, setUser] = useState(null); // Firebase User
  const [sellerProfile, setSellerProfile] = useState(null); // Backend Customer/Seller Data
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // True while the backend refuses /api/auth/sync because the email/phone is not verified yet
  const [needsVerification, setNeedsVerification] = useState(() => isVerificationRequired());
  const activeSyncPromises = React.useRef(new Map());

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onVerificationChange = (e) => setNeedsVerification(Boolean(e.detail?.required));
    window.addEventListener('hinchmart:verification-required', onVerificationChange);
    return () => window.removeEventListener('hinchmart:verification-required', onVerificationChange);
  }, []);

  // Synchronize user with Spring Boot backend (POST /api/auth/sync)
  const syncWithBackend = async (firebaseUser, extraData = {}, forceRefresh = false) => {
    if (!firebaseUser) return null;
    const uid = firebaseUser.uid;
    if (!forceRefresh && activeSyncPromises.current.has(uid)) {
      return activeSyncPromises.current.get(uid);
    }

    const syncPromise = (async () => {
      try {
        const previousUid =
          typeof localStorage !== 'undefined' ? localStorage.getItem('hinchmart_seller_uid') : null;
        const uidChanged = Boolean(previousUid && previousUid !== firebaseUser.uid);
        if (uidChanged && typeof localStorage !== 'undefined') {
          [
            'hinchmart_seller_token',
            'accessToken',
            'sellerToken',
            'authToken',
            'token',
            'hinchmart_seller_id',
            'sellerId',
            'seller_role',
            'seller_onboarding_status',
            'seller_approved',
          ].forEach((k) => localStorage.removeItem(k));
        }

        let profile = null;

        try {
          profile = await syncBackendSession(
            {
              name: extraData.name || firebaseUser.displayName || 'Authorized Seller',
              phone: extraData.phone || firebaseUser.phoneNumber || undefined,
              email: firebaseUser.email,
            },
            { forceRefresh }
          );
        } catch (syncErr) {
          if (
            syncErr.response?.status !== 403 &&
            syncErr.response?.status !== 404 &&
            syncErr.response?.status !== 409 &&
            syncErr.code !== 'ECONNABORTED' &&
            !syncErr.message?.includes('timeout')
          ) {
            console.warn('Backend sync notice:', syncErr.response?.data?.message || syncErr.message);
          }
        }

        const syncedAccessToken = profile?.accessToken || profile?.token;
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('hinchmart_seller_uid', firebaseUser.uid);
          if (syncedAccessToken) {
            localStorage.setItem('hinchmart_seller_token', syncedAccessToken);
            localStorage.setItem('accessToken', syncedAccessToken);
            localStorage.setItem('sellerToken', syncedAccessToken);
            localStorage.setItem('authToken', syncedAccessToken);
          }
        }

        const backendRole = String(profile?.role || '').toUpperCase();
        const backendStatus = String(
          profile?.onboardingStatus || profile?.verificationStatus || profile?.status || ''
        ).toUpperCase();
        const isBackendSellerOrAdmin =
          backendRole === 'SELLER' ||
          backendRole === 'ROLE_SELLER' ||
          backendRole === 'ADMIN' ||
          backendRole === 'ROLE_ADMIN' ||
          backendRole === 'SUPER_ADMIN';
        const isBackendCustomer = backendRole === 'CUSTOMER' || backendRole === 'ROLE_CUSTOMER';
        const isBackendApprovedStatus = ['VERIFIED', 'APPROVED', 'ACTIVE'].includes(backendStatus);

        // If backend responded, use profile; otherwise preserve authenticated seller ID for same UID
        const existingStoredId =
          !uidChanged && typeof localStorage !== 'undefined'
            ? localStorage.getItem('sellerId') || localStorage.getItem('hinchmart_seller_id')
            : null;
        const authUserId = !uidChanged ? db.getAuth()?.user?.sellerId : null;
        const cleanSellerId = profile?.sellerId || existingStoredId || authUserId || null;
        const storedRole =
          !uidChanged && typeof localStorage !== 'undefined' ? localStorage.getItem('seller_role') : null;
        const cleanRole = backendRole || storedRole || 'CUSTOMER';

        const existingStoredStatus =
          !uidChanged && typeof localStorage !== 'undefined'
            ? localStorage.getItem('seller_onboarding_status')
            : null;
        const isApprovedStored =
          !uidChanged && typeof localStorage !== 'undefined' && localStorage.getItem('seller_approved') === 'true';

        let calculatedStatus = 'PENDING';
        if (isBackendSellerOrAdmin || isBackendApprovedStatus) {
          calculatedStatus = isBackendApprovedStatus ? backendStatus : 'VERIFIED';
        } else if (isBackendCustomer) {
          // Backend RBAC still has ROLE_CUSTOMER — seller is pending approval even if sellerId is assigned
          calculatedStatus = backendStatus && !['VERIFIED', 'APPROVED', 'ACTIVE'].includes(backendStatus)
            ? backendStatus
            : 'PENDING';
        } else if (backendStatus) {
          calculatedStatus = backendStatus;
        } else if (isApprovedStored) {
          calculatedStatus = 'VERIFIED';
        } else if (existingStoredStatus) {
          calculatedStatus = existingStoredStatus;
        }

        const resolvedProfile = {
          userId: profile?.userId || profile?.id || null,
          role: cleanRole,
          sellerId: cleanSellerId,
          firebaseUid: firebaseUser.uid,
          email: firebaseUser.email,
          name: extraData.name || firebaseUser.displayName || profile?.name || 'Authorized Seller',
          onboardingStatus: calculatedStatus,
          verified: isBackendSellerOrAdmin || isBackendApprovedStatus || (!isBackendCustomer && isApprovedStored),
        };

        setSellerProfile(resolvedProfile);

        if (typeof localStorage !== 'undefined') {
          if (resolvedProfile.sellerId) {
            localStorage.setItem('hinchmart_seller_id', String(resolvedProfile.sellerId));
            localStorage.setItem('sellerId', String(resolvedProfile.sellerId));
          } else {
            localStorage.removeItem('hinchmart_seller_id');
            localStorage.removeItem('sellerId');
          }
          localStorage.setItem('seller_role', resolvedProfile.role);
          localStorage.setItem('seller_onboarding_status', resolvedProfile.onboardingStatus);

          if (isBackendSellerOrAdmin || isBackendApprovedStatus) {
            localStorage.setItem('seller_approved', 'true');
            markSellerApiAllowed();
          } else if (isBackendCustomer) {
            localStorage.setItem('seller_approved', 'false');
          }
        }

        // Sync local mock DB state for offline support
        db.setAuth({
          isAuthenticated: true,
          user: {
            id: resolvedProfile.sellerId || resolvedProfile.userId,
            sellerId: resolvedProfile.sellerId,
            name: resolvedProfile.name,
            email: resolvedProfile.email,
            role: resolvedProfile.role,
          },
          token: syncedAccessToken || undefined,
        });

        return resolvedProfile;
      } catch (err) {
        console.error('Backend sync failed:', err);
        throw err;
      } finally {
        setTimeout(() => activeSyncPromises.current.delete(uid), 2000);
      }
    })();

    activeSyncPromises.current.set(uid, syncPromise);
    return syncPromise;
  };

  const isInitialAuthRef = React.useRef(true);
  const lastUidRef = React.useRef(null);

  // Listen to Firebase auth state changes
  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      const isSwitchingAccount = firebaseUser && lastUidRef.current && lastUidRef.current !== firebaseUser.uid;
      // Only set blocking loading on initial app boot or when switching accounts
      if (isInitialAuthRef.current || isSwitchingAccount) {
        setLoading(true);
      }

      if (firebaseUser) {
        if (lastUidRef.current && lastUidRef.current !== firebaseUser.uid) {
          resetSellerApiPermissions();
        }
        lastUidRef.current = firebaseUser.uid;
        setUser(firebaseUser);
        try {
          await syncWithBackend(firebaseUser);
        } catch (err) {
          console.warn('Failed to fetch seller profile on auth change:', err.message);
        }
      } else {
        lastUidRef.current = null;
        setUser(null);
        setSellerProfile(null);
        // Only preserve local-only session in mock mode or if a valid unexpired backend JWT exists
        const localAuth = db.getAuth();
        const hasValidToken = Boolean(getStoredBackendToken());
        if (!localAuth?.isAuthenticated || (!USE_MOCK_API && !hasValidToken)) {
          clearLocalSellerSession();
        } else {
          resetSellerApiPermissions();
        }
      }

      isInitialAuthRef.current = false;
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Handle unrecoverable 401 session expiration cleanly instead of looping 401s
  useEffect(() => {
    if (typeof window === 'undefined' || USE_MOCK_API) return;
    let handling = false;

    const handleAuthExpired = async () => {
      if (handling) return;
      handling = true;
      try {
        if (typeof auth?.authStateReady === 'function') {
          await auth.authStateReady();
        }
        // No backend token because the email is unverified is not an expired session: keep the user
        // signed in so they can verify on /verify-email.
        if (getStoredBackendToken() || isVerificationRequired()) {
          return;
        }
        clearLocalSellerSession();
        setUser(null);
        setSellerProfile(null);
        if (auth?.currentUser) {
          await signOut(auth).catch(() => {});
        }
        useUIStore.getState().addToast({
          title: 'Session Expired',
          message: 'Your login session expired. Please sign in again to continue.',
          type: 'warning',
        });
      } finally {
        setTimeout(() => {
          handling = false;
        }, 3000);
      }
    };

    window.addEventListener('hinchmart:auth-expired', handleAuthExpired);
    return () => window.removeEventListener('hinchmart:auth-expired', handleAuthExpired);
  }, []);

  // Email & Password Registration
  const registerWithEmail = async (email, password, fullName, phone) => {
    setError(null);
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      // The backend only syncs verified accounts, so send the verification link straight away.
      await sendEmailVerification(userCredential.user).catch(() => {});
      const profile = await syncWithBackend(userCredential.user, { name: fullName, phone });
      return profile;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  // Email & Password Login
  const loginWithEmail = async (email, password) => {
    setError(null);
    try {
      const userCredential = await signInWithEmailAndPassword(auth, email.trim(), password);
      const profile = await syncWithBackend(userCredential.user);
      return profile;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  // Google Login
  const loginWithGoogle = async () => {
    setError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const profile = await syncWithBackend(result.user);
      return profile;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  // Password Reset
  const forgotPassword = async (email) => {
    setError(null);
    return sendPasswordResetEmail(auth, email.trim());
  };

  // Logout
  const logout = async () => {
    await signOut(auth);
    clearLocalSellerSession();
    setUser(null);
    setSellerProfile(null);
  };

  // Refreshes seller profile and onboarding status
  const refreshProfile = async (forceRefresh = true) => {
    if (auth.currentUser) {
      return syncWithBackend(auth.currentUser, {}, forceRefresh);
    }
  };

  // Sends (or re-sends) the Firebase email verification link to the signed-in user
  const sendVerificationEmail = async () => {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    await sendEmailVerification(auth.currentUser);
  };

  // After the user clicks the link: reload the account, get a token carrying email_verified, and sync again.
  // Returns true when the backend accepted the sync.
  const checkVerification = async () => {
    const current = auth.currentUser;
    if (!current) throw new Error('Please sign in first.');
    await current.reload();
    if (!auth.currentUser?.emailVerified) return false;
    await auth.currentUser.getIdToken(true);
    resetSyncThrottle();
    activeSyncPromises.current.delete(current.uid);
    await syncWithBackend(auth.currentUser, {}, true);
    return !isVerificationRequired();
  };

  return (
    <SellerAuthContext.Provider
      value={{
        user,
        sellerProfile,
        loading,
        error,
        isSeller: ['SELLER', 'ROLE_SELLER', 'ADMIN', 'ROLE_ADMIN', 'SUPER_ADMIN'].includes(
          String(sellerProfile?.role || '').toUpperCase()
        ),
        sellerId: sellerProfile?.sellerId,
        registerWithEmail,
        loginWithEmail,
        loginWithGoogle,
        forgotPassword,
        logout,
        refreshProfile,
        needsVerification,
        sendVerificationEmail,
        checkVerification,
      }}
    >
      {children}
    </SellerAuthContext.Provider>
  );
};

export const useSellerAuth = () => {
  const context = useContext(SellerAuthContext);
  if (!context) {
    throw new Error('useSellerAuth must be used within a SellerAuthProvider');
  }
  return context;
};

export default SellerAuthContext;

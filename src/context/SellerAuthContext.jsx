import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  onIdTokenChanged,
} from '../config/firebase.js';
import apiClient, {
  resetSellerApiPermissions,
  markSellerApiAllowed,
  clearStoredBackendTokens,
  getStoredBackendToken,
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
  const activeSyncPromises = React.useRef(new Map());

  // Synchronize user with Spring Boot backend (POST /api/auth/sync)
  const syncWithBackend = async (firebaseUser, extraData = {}) => {
    if (!firebaseUser) return null;
    const uid = firebaseUser.uid;
    if (activeSyncPromises.current.has(uid)) {
      return activeSyncPromises.current.get(uid);
    }

    const syncPromise = (async () => {
      try {
        const token = await firebaseUser.getIdToken();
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
          const response = await apiClient.post(
            '/api/auth/sync',
            {
              firebaseIdToken: token,
              role: 'SELLER',
              name: extraData.name || firebaseUser.displayName || 'Authorized Seller',
              phone: extraData.phone || firebaseUser.phoneNumber || '',
              email: firebaseUser.email,
            },
            {
              headers: { Authorization: `Bearer ${token}` },
              timeout: 15000,
            }
          );
          profile = response.data?.data || response.data;
        } catch (syncErr) {
          // HTTP 403 Forbidden is normal for new accounts prior to completed seller KYC in Spring Security
          // HTTP 409 Conflict is normal when account is already synced in MySQL
          // Timeout or Network error is handled gracefully by falling back to local session state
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

        // If backend responded, use profile; otherwise preserve authenticated seller ID for same UID
        const existingStoredId =
          !uidChanged && typeof localStorage !== 'undefined'
            ? localStorage.getItem('sellerId') || localStorage.getItem('hinchmart_seller_id')
            : null;
        const authUserId = !uidChanged ? db.getAuth()?.user?.sellerId || db.getAuth()?.user?.id : null;
        const cleanSellerId = profile?.sellerId || existingStoredId || authUserId || null;
        const cleanRole = profile?.role || (cleanSellerId ? 'SELLER' : 'CUSTOMER');

        const existingStoredStatus =
          !uidChanged && typeof localStorage !== 'undefined'
            ? localStorage.getItem('seller_onboarding_status')
            : null;
        const isApprovedStored =
          !uidChanged && typeof localStorage !== 'undefined' && localStorage.getItem('seller_approved') === 'true';
        const isPendingStored =
          !uidChanged &&
          typeof localStorage !== 'undefined' &&
          (localStorage.getItem('seller_approved') === 'false' || existingStoredStatus === 'PENDING');

        let calculatedStatus = 'PENDING';
        if (profile?.onboardingStatus) {
          calculatedStatus = profile.onboardingStatus;
        } else if (cleanRole === 'CUSTOMER' && !profile?.sellerId) {
          calculatedStatus = 'PENDING';
        } else if (isApprovedStored) {
          calculatedStatus = 'VERIFIED';
        } else if (isPendingStored) {
          calculatedStatus = 'PENDING';
        } else if (profile?.sellerId) {
          calculatedStatus = 'VERIFIED';
        }

        const resolvedProfile = {
          userId: profile?.userId || profile?.id || 104,
          role: cleanRole,
          sellerId: cleanSellerId,
          firebaseUid: firebaseUser.uid,
          email: firebaseUser.email,
          name: extraData.name || firebaseUser.displayName || profile?.name || 'Authorized Seller',
          onboardingStatus: calculatedStatus,
        };

        setSellerProfile(resolvedProfile);

        if (resolvedProfile.sellerId) {
          localStorage.setItem('hinchmart_seller_id', String(resolvedProfile.sellerId));
          localStorage.setItem('sellerId', String(resolvedProfile.sellerId));
          localStorage.setItem('seller_role', resolvedProfile.role);
          localStorage.setItem('seller_onboarding_status', resolvedProfile.onboardingStatus);
          if (resolvedProfile.role === 'SELLER' && resolvedProfile.onboardingStatus === 'VERIFIED') {
            markSellerApiAllowed();
          }
        } else {
          localStorage.removeItem('hinchmart_seller_id');
          localStorage.removeItem('sellerId');
          localStorage.setItem('seller_role', resolvedProfile.role);
          localStorage.setItem('seller_onboarding_status', resolvedProfile.onboardingStatus);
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
        if (getStoredBackendToken()) {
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
  const refreshProfile = async () => {
    if (auth.currentUser) {
      return syncWithBackend(auth.currentUser);
    }
  };

  return (
    <SellerAuthContext.Provider
      value={{
        user,
        sellerProfile,
        loading,
        error,
        isSeller: sellerProfile?.role === 'SELLER',
        sellerId: sellerProfile?.sellerId,
        registerWithEmail,
        loginWithEmail,
        loginWithGoogle,
        forgotPassword,
        logout,
        refreshProfile,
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

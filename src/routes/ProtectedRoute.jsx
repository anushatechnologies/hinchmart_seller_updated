import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useSellerAuth } from '../context/SellerAuthContext';
import { useAuthStore } from '../store/authStore';
import { db } from '../mock/db.js';
import { getStoredBackendToken, USE_MOCK_API } from '../services/apiClient.js';

export function ProtectedRoute({ children, requiredRole = 'SELLER' }) {
  const { user, sellerProfile, loading, needsVerification } = useSellerAuth();
  const { isAuthenticated, user: storeUser } = useAuthStore();
  const location = useLocation();

  const [timedOut, setTimedOut] = React.useState(false);

  React.useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  const hasBackendToken = Boolean(getStoredBackendToken());
  const hasKnownApprovalState =
    typeof localStorage !== 'undefined' && localStorage.getItem('seller_approved') !== null;

  // Only skip blocking loading screen if a valid live session with known approval status (or mock session) already exists
  const hasLocalSession = USE_MOCK_API
    ? Boolean(isAuthenticated || storeUser || (typeof localStorage !== 'undefined' && localStorage.getItem('sellerId')))
    : Boolean(hasBackendToken && hasKnownApprovalState);

  if (loading && !timedOut && !hasLocalSession) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-900 text-white">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-500"></div>
        <span className="ml-3 text-lg font-medium">Verifying Seller Authentication...</span>
      </div>
    );
  }

  // 1. Not signed in with Firebase or valid backend JWT -> Go to login
  const hasValidSession = USE_MOCK_API
    ? Boolean(user || isAuthenticated || storeUser || (typeof localStorage !== 'undefined' && localStorage.getItem('sellerId')))
    : Boolean(user || hasBackendToken);

  if (!hasValidSession) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Backend refuses to sync until the email/phone is verified
  if (!USE_MOCK_API && user && needsVerification) {
    return <Navigate to="/verify-email" replace />;
  }

  // 2. Ensure active seller ID is available (never inherit mock demo seller ID in live mode)
  const activeSellerId =
    sellerProfile?.sellerId ||
    storeUser?.sellerId ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('sellerId') : null) ||
    (USE_MOCK_API ? db.getSeller()?.id : null);
  if (activeSellerId && typeof localStorage !== 'undefined' && !localStorage.getItem('sellerId')) {
    localStorage.setItem('sellerId', String(activeSellerId));
  }

  // 3. Strict Admin Approval & Role Check
  const currentRole = String(
    sellerProfile?.role ||
    storeUser?.role ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('seller_role') : '') ||
    ''
  ).toUpperCase();
  const isExplicitCustomer = currentRole === 'CUSTOMER' || currentRole === 'ROLE_CUSTOMER';
  const isSellerOrAdminRole =
    currentRole === 'SELLER' ||
    currentRole === 'ROLE_SELLER' ||
    currentRole === 'ADMIN' ||
    currentRole === 'ROLE_ADMIN' ||
    currentRole === 'SUPER_ADMIN';

  const hasApprovedFlag = typeof localStorage !== 'undefined' && localStorage.getItem('seller_approved') === 'true';
  const hasPendingFlag = typeof localStorage !== 'undefined' && localStorage.getItem('seller_approved') === 'false';

  const isApproved =
    !isExplicitCustomer &&
    !hasPendingFlag && (
      isSellerOrAdminRole ||
      hasApprovedFlag ||
      sellerProfile?.verified === true ||
      storeUser?.verified === true ||
      ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(sellerProfile?.verificationStatus || '').toUpperCase()) ||
      ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(sellerProfile?.onboardingStatus || '').toUpperCase()) ||
      ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(sellerProfile?.status || '').toUpperCase()) ||
      ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(storeUser?.verificationStatus || '').toUpperCase()) ||
      ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(storeUser?.onboardingStatus || '').toUpperCase()) ||
      ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(storeUser?.status || '').toUpperCase()) ||
      (USE_MOCK_API && (
        ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(db.getSeller()?.verificationStatus || '').toUpperCase()) ||
        ['APPROVED', 'VERIFIED', 'ACTIVE'].includes(String(db.getSeller()?.status || '').toUpperCase())
      ))
    );

  if (!isApproved) {
    return <Navigate to="/pending-approval" replace />;
  }

  return children;
}

export default ProtectedRoute;

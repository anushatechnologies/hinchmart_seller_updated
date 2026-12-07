import axios from 'axios';
import { auth } from '../config/firebase.js';
import { db } from '../mock/db.js';
import { formatNameFromEmail } from '../utils/formatters.js';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
export const API_BASE_URL = env.VITE_API_BASE_URL || 'https://api.hinchmart.com';
export const USE_MOCK_API = env.VITE_USE_MOCK_API === 'true';

const TOKEN_STORAGE_KEYS = [
  'hinchmart_seller_token',
  'accessToken',
  'sellerToken',
  'authToken',
  'token',
];

let activeSyncPromise = null;
let activeForceSync = false;
let lastAuthExpiredEventAt = 0;

export function clearStoredBackendTokens() {
  if (typeof localStorage === 'undefined') return;
  TOKEN_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
}

function isJwtExpired(token, bufferMs = 30000) {
  if (!token || typeof token !== 'string') return true;
  const parts = token.split('.');
  if (parts.length !== 3) return true;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded));
    if (typeof payload?.exp === 'number') {
      return Date.now() >= payload.exp * 1000 - bufferMs;
    }
    return false;
  } catch (_) {
    return true;
  }
}

function isPublicCatalogGet(config) {
  if (!config || String(config.method || 'get').toLowerCase() !== 'get') return false;
  const clean = normalizePath(config.url || '');
  if (!clean || clean.includes('/api/seller/')) return false;
  return (
    clean === '/api/products' ||
    clean.startsWith('/api/products/') ||
    clean === '/api/categories' ||
    clean.startsWith('/api/categories/') ||
    clean === '/api/subcategories' ||
    clean.startsWith('/api/subcategories/') ||
    clean === '/api/brands' ||
    clean.startsWith('/api/brands/')
  );
}

function stripAuthHeader(headers) {
  if (!headers) return;
  if (typeof headers.delete === 'function') {
    headers.delete('Authorization');
  }
  delete headers.Authorization;
  delete headers.authorization;
}

function handleUnauthenticatedFallback(originalRequest, reqUrl) {
  clearStoredBackendTokens();
  if (isPublicCatalogGet(originalRequest) && !originalRequest._skipAuth) {
    originalRequest._skipAuth = true;
    stripAuthHeader(originalRequest.headers);
    return apiClient(originalRequest);
  }
  if (!reqUrl.includes('/api/auth/')) {
    notifyAuthExpired(reqUrl);
  }
  return null;
}

function notifyAuthExpired(url = '') {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastAuthExpiredEventAt < 5000) return;
  lastAuthExpiredEventAt = now;
  window.dispatchEvent(new CustomEvent('hinchmart:auth-expired', { detail: { url } }));
}

/**
 * Returns the currently stored Spring Boot backend JWT accessToken if valid and unexpired.
 */
export function getStoredBackendToken() {
  if (typeof localStorage === 'undefined') return null;
  const activeUid = auth?.currentUser?.uid;
  const storedUid = localStorage.getItem('hinchmart_seller_uid');
  if (activeUid && storedUid && activeUid !== storedUid) {
    clearStoredBackendTokens();
    return null;
  }
  const token = TOKEN_STORAGE_KEYS.map((k) => localStorage.getItem(k)).find(Boolean);
  if (
    token &&
    typeof token === 'string' &&
    !token.startsWith('jwt_seller_') &&
    token.length > 50 &&
    token.includes('.')
  ) {
    if (isJwtExpired(token)) {
      clearStoredBackendTokens();
      return null;
    }
    return token;
  }
  return null;
}

function normalizeSyncPhone(phone) {
  if (!phone) return undefined;
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (String(phone).trim().startsWith('+') && digits.length >= 10) return `+${digits}`;
  return undefined;
}

/**
 * Exchanges a Firebase ID token for a Spring Boot HS512 JWT accessToken via POST /api/auth/sync.
 * If MySQL rejects a phone number with 409 Conflict, retries once without phone so token exchange succeeds.
 */
async function exchangeFirebaseTokenForBackendToken(firebaseToken, profile = {}) {
  try {
    const email = profile.email || auth?.currentUser?.email || '';
    const cleanEmail = email ? String(email).trim().toLowerCase() : '';
    const isCleanEmailRajesh = cleanEmail.includes('rajesh');

    let resolvedName = profile.name || auth?.currentUser?.displayName;
    if (!resolvedName || (!isCleanEmailRajesh && /rajesh/i.test(resolvedName))) {
      resolvedName = cleanEmail ? formatNameFromEmail(cleanEmail) : 'Seller Admin';
    }

    const basePayload = {
      firebaseIdToken: firebaseToken,
      role: 'SELLER',
      email: cleanEmail || undefined,
      name: resolvedName,
    };
    const normalizedPhone = normalizeSyncPhone(profile.phone || auth?.currentUser?.phoneNumber);
    const payload = normalizedPhone ? { ...basePayload, phone: normalizedPhone } : basePayload;
    const requestConfig = {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firebaseToken}`,
      },
      timeout: 15000,
    };

    let res;
    try {
      res = await axios.post(`${API_BASE_URL}/api/auth/sync`, payload, requestConfig);
    } catch (syncErr) {
      if (syncErr?.response?.status === 409 && payload.phone) {
        // Retry once without phone when the phone already belongs to an existing user record
        res = await axios.post(`${API_BASE_URL}/api/auth/sync`, basePayload, requestConfig);
      } else {
        throw syncErr;
      }
    }

    const data = res.data?.data || res.data;
    const accessToken = data?.accessToken || data?.token || null;
    if (typeof localStorage !== 'undefined') {
      if (auth?.currentUser?.uid) {
        localStorage.setItem('hinchmart_seller_uid', auth.currentUser.uid);
      }
      if (accessToken) {
        localStorage.setItem('hinchmart_seller_token', accessToken);
        localStorage.setItem('accessToken', accessToken);
        localStorage.setItem('sellerToken', accessToken);
        localStorage.setItem('authToken', accessToken);
      }
      if (data?.sellerId) {
        localStorage.setItem('hinchmart_seller_id', String(data.sellerId));
        localStorage.setItem('sellerId', String(data.sellerId));
      }
      if (data?.role) {
        localStorage.setItem('seller_role', String(data.role).toUpperCase());
      }
    }
    return { accessToken, data: data || null };
  } catch (err) {
    const status = err?.response?.status;
    if (status !== 409) {
      console.warn('Backend /api/auth/sync exchange failed:', err?.response?.data?.message || err.message);
    }
    const retryAfterSec = Number(err?.response?.headers?.['retry-after']);
    return {
      accessToken: null,
      data: null,
      status,
      message: err?.response?.data?.message || err?.message || '',
      retryAfterMs: retryAfterSec > 0 ? retryAfterSec * 1000 : 0,
    };
  }
}

// Throttling for POST /api/auth/sync so failed requests can never turn into a sync storm.
const SYNC_REUSE_MS = 15000; // a sync result this recent is reused instead of calling the backend again
const SYNC_FAILURE_COOLDOWN_MS = 10000; // after a failed sync, wait before trying again
const SYNC_RATE_LIMIT_COOLDOWN_MS = 60000; // after a 429, wait (or honour Retry-After)
let lastSync = { uid: null, at: 0, result: null };
let syncBlockedUntil = 0;

// The backend refuses /api/auth/sync (403) until the Firebase account's email or phone is verified.
let verificationRequired = false;
export function isVerificationRequired() {
  return verificationRequired;
}
/** Lets an explicit user action (e.g. "I've verified my email") sync immediately instead of waiting out a cooldown. */
export function resetSyncThrottle() {
  syncBlockedUntil = 0;
  lastSync = { uid: null, at: 0, result: null };
}
function isVerificationError(result) {
  return result?.status === 403 && /verify your (email|phone)/i.test(String(result?.message || ''));
}
function setVerificationRequired(value) {
  if (verificationRequired === value) return;
  verificationRequired = value;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hinchmart:verification-required', { detail: { required: value } }));
  }
}

/**
 * Deduplicated backend session sync via POST /api/auth/sync.
 * Returns backend profile data (including accessToken, role, sellerId, onboardingStatus) or null.
 */
export async function syncBackendSession(profile = {}, { forceRefresh = false } = {}) {
  if (USE_MOCK_API) return null;

  const currentUid = auth?.currentUser?.uid || null;
  const now = Date.now();

  // Reuse a very recent successful sync for the same user, even for "forced" refreshes:
  // many requests failing with 401 at once must not each trigger their own sync.
  if (lastSync.result && lastSync.uid === currentUid && now - lastSync.at < SYNC_REUSE_MS) {
    return lastSync.result;
  }

  // Back off after failures (especially 429 Too Many Requests) instead of hammering the backend.
  if (now < syncBlockedUntil) {
    return null;
  }

  if (activeSyncPromise) {
    if (!forceRefresh || activeForceSync) {
      return activeSyncPromise;
    }
    try {
      await activeSyncPromise;
    } catch (_) {}
  }

  activeForceSync = forceRefresh;
  activeSyncPromise = (async () => {
    try {
      let fbToken = null;
      let user = auth?.currentUser;

      if (!user && typeof auth?.authStateReady === 'function') {
        try {
          await auth.authStateReady();
          user = auth?.currentUser;
        } catch (_) {}
      }

      // getIdToken() already refreshes an expired Firebase token. Forcing a refresh here would fire
      // onIdTokenChanged, which itself triggers another sync — a feedback loop.
      if (user && typeof user.getIdToken === 'function') {
        fbToken = await user.getIdToken();
      }

      if (fbToken) {
        if (forceRefresh) clearStoredBackendTokens();
        const syncProfile = {
          email: profile.email || user?.email,
          name: profile.name || user?.displayName,
          phone: profile.phone || user?.phoneNumber,
        };
        let result = await exchangeFirebaseTokenForBackendToken(fbToken, syncProfile);

        if (isVerificationError(result)) {
          // The backend reads email_verified from the ID token. If the user has verified since that token
          // was issued, reload the account and retry once with a fresh token.
          try {
            await user.reload();
          } catch (_) {}
          const freshUser = auth?.currentUser || user;
          if (freshUser?.emailVerified) {
            const freshToken = await freshUser.getIdToken(true);
            result = await exchangeFirebaseTokenForBackendToken(freshToken, syncProfile);
          }
          setVerificationRequired(isVerificationError(result));
        } else if (result?.accessToken || result?.data) {
          setVerificationRequired(false);
        }
        let session = null;
        if (result?.data) {
          session = {
            ...result.data,
            accessToken: result.accessToken || result.data.accessToken || result.data.token || null,
          };
        } else if (result?.accessToken) {
          session = { accessToken: result.accessToken };
        }

        if (session) {
          lastSync = { uid: user?.uid || null, at: Date.now(), result: session };
          syncBlockedUntil = 0;
        } else {
          lastSync = { uid: null, at: 0, result: null };
          syncBlockedUntil =
            Date.now() +
            (result?.status === 429
              ? Math.max(result.retryAfterMs || 0, SYNC_RATE_LIMIT_COOLDOWN_MS)
              : SYNC_FAILURE_COOLDOWN_MS);
        }
        return session;
      }

      return null;
    } finally {
      activeSyncPromise = null;
      activeForceSync = false;
    }
  })();

  return activeSyncPromise;
}

/**
 * Guarantees a valid, signed Spring Boot backend JWT token for API requests.
 */
export async function resolveLiveBackendToken(forceRefresh = false) {
  if (USE_MOCK_API) return null;

  if (!forceRefresh) {
    const cached = getStoredBackendToken();
    if (cached) return cached;
  }

  // syncBackendSession clears stale tokens itself, only when it actually re-exchanges.
  const session = await syncBackendSession({}, { forceRefresh });
  if (session?.accessToken) return session.accessToken;
  return forceRefresh ? null : getStoredBackendToken();
}

/**
 * Check if a live signed backend session exists.
 */
export function hasValidLiveAuth() {
  if (USE_MOCK_API) return false;
  return Boolean(getStoredBackendToken() || auth?.currentUser);
}

// In-memory set of forbidden endpoints for the current session
const forbiddenEndpoints = new Set();

export function normalizePath(url = '') {
  if (!url || typeof url !== 'string') return '';
  return url.replace(/^https?:\/\/[^/]+/i, '').split('?')[0].replace(/\/$/, '');
}

const permissionResetListeners = new Set();
export function onSellerPermissionsReset(listener) {
  if (typeof listener !== 'function') return () => {};
  permissionResetListeners.add(listener);
  return () => permissionResetListeners.delete(listener);
}

// Track backend endpoints that returned 404/405/401 fallback unavailability in this session
const unavailableEndpoints = new Set();
export function markEndpointUnavailable(url = '') {
  const cleanUrl = normalizePath(url);
  if (cleanUrl) unavailableEndpoints.add(cleanUrl);
}
export function isEndpointAvailable(url = '') {
  const cleanUrl = normalizePath(url);
  return cleanUrl ? !unavailableEndpoints.has(cleanUrl) : true;
}

export function isSellerApiForbidden(url = '') {
  const cleanUrl = normalizePath(url);
  if (!cleanUrl) return false;
  if (forbiddenEndpoints.has(cleanUrl)) return true;
  if (typeof sessionStorage !== 'undefined') {
    try {
      const stored = JSON.parse(sessionStorage.getItem('hinch_seller_forbidden') || '[]');
      if (Array.isArray(stored) && stored.includes(cleanUrl)) {
        forbiddenEndpoints.add(cleanUrl);
        return true;
      }
    } catch (_) {}
  }
  return false;
}

export function markSellerApiForbidden(url = '') {
  const cleanUrl = normalizePath(url);
  if (!cleanUrl) return;
  // Never blacklist auth, sync or login endpoints
  if (cleanUrl.includes('/api/auth/')) return;
  forbiddenEndpoints.add(cleanUrl);
  if (typeof sessionStorage !== 'undefined') {
    try {
      const stored = JSON.parse(sessionStorage.getItem('hinch_seller_forbidden') || '[]');
      if (Array.isArray(stored) && !stored.includes(cleanUrl)) {
        stored.push(cleanUrl);
        sessionStorage.setItem('hinch_seller_forbidden', JSON.stringify(stored));
      }
    } catch (_) {}
  }
}

export function resetSellerApiPermissions() {
  forbiddenEndpoints.clear();
  unavailableEndpoints.clear();
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem('hinch_seller_forbidden');
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('hinch_seller_forbidden');
    localStorage.removeItem('seller_api_allowed');
  }
  permissionResetListeners.forEach((fn) => {
    try {
      fn();
    } catch (_) {}
  });
}

export function markSellerApiAllowed() {
  resetSellerApiPermissions();
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('seller_api_allowed', 'true');
  }
}

export function canAccessSellerApi(url = '') {
  return !isSellerApiForbidden(url);
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
  timeout: 30000,
});

// Deduplicate concurrent in-flight GET requests
const inFlightGets = new Map();
const originalGet = apiClient.get.bind(apiClient);
apiClient.get = function (url, config = {}) {
  const cacheKey = `${url}__${JSON.stringify(config?.params || {})}`;
  if (inFlightGets.has(cacheKey)) {
    return inFlightGets.get(cacheKey);
  }
  const promise = originalGet(url, config)
    .finally(() => {
      inFlightGets.delete(cacheKey);
    });
  inFlightGets.set(cacheKey, promise);
  return promise;
};

// Request Interceptor: Automatically injects valid Spring Boot JWT accessToken & X-Seller-Id
apiClient.interceptors.request.use(
  async (config) => {
    // Skip auth header when retrying public endpoints without stale credentials
    if (config._skipAuth) {
      stripAuthHeader(config.headers);
    } else if (!config.headers.Authorization && !config.headers?.get?.('Authorization')) {
      try {
        const token = await resolveLiveBackendToken();
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }
      } catch (tokenErr) {
        // Silently proceed
      }
    }

    // If uploading FormData, delete Content-Type to let browser set multipart/form-data with boundary
    if (config.data instanceof FormData) {
      if (typeof config.headers?.delete === 'function') {
        config.headers.delete('Content-Type');
      }
      if (config.headers) {
        delete config.headers['Content-Type'];
        delete config.headers['content-type'];
      }
    }

    // Retrieve sellerId stored in localStorage (synced from backend) or DB
    const storedSellerId =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem('sellerId') || localStorage.getItem('hinchmart_seller_id')
        : null;
    // X-Seller-Id is informational only (the backend always takes the seller from the token).
    // Send it only when this session's real seller id is known; never a placeholder id.
    const currentSeller = db.getSeller();
    const rawSellerId = storedSellerId || currentSeller?.sellerId || currentSeller?.id || null;
    const parsedSellerId = parseInt(String(rawSellerId ?? '').replace(/^seller_/, ''), 10);
    if (!isNaN(parsedSellerId) && parsedSellerId > 0 && parsedSellerId <= 2147483647) {
      config.headers['X-Seller-Id'] = String(parsedSellerId);
    }

    // Normalize URL path to prevent duplicate /api/api/
    if (config.url) {
      config.url = config.url.replace(/\/api\/api\//g, '/api/');
      if (config.baseURL && config.baseURL.endsWith('/api') && config.url.startsWith('/api/')) {
        config.url = config.url.substring(4);
      }
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Handles 401 Unauthorized with silent token re-exchange
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error?.config;
    const status = error?.response?.status;
    const reqUrl = originalRequest?.url || '';

    // Remember an endpoint as forbidden only for the account-level 403 ("not registered as an approved
    // seller"). A 403 for one resource (e.g. another seller's order or product) says nothing about the
    // endpoint as a whole, so it must not block it for the rest of the session.
    if (status === 403 && reqUrl) {
      const msg = String(error?.response?.data?.message || '').toLowerCase();
      if (msg.includes('approved seller') || msg.includes('seller onboarding')) {
        markSellerApiForbidden(reqUrl);
      }
    }

    if (status === 401 && originalRequest && !reqUrl.includes('/api/auth/sync')) {
      if (!originalRequest._retry) {
        originalRequest._retry = true;
        try {
          const refreshedToken = await resolveLiveBackendToken(true);
          if (refreshedToken) {
            originalRequest._tokenRefreshed = true;
            if (typeof originalRequest.headers?.set === 'function') {
              originalRequest.headers.set('Authorization', `Bearer ${refreshedToken}`);
            } else if (originalRequest.headers) {
              originalRequest.headers['Authorization'] = `Bearer ${refreshedToken}`;
            }
            return apiClient(originalRequest);
          }
        } catch (refreshErr) {
          // Fall through
        }
      }

      // If a brand-new token was just obtained via /api/auth/sync and THIS single endpoint
      // still returned 401, do not wipe the valid session or falsely log the seller out.
      if (originalRequest._tokenRefreshed) {
        if (isPublicCatalogGet(originalRequest) && !originalRequest._skipAuth) {
          originalRequest._skipAuth = true;
          stripAuthHeader(originalRequest.headers);
          return apiClient(originalRequest);
        }
        return Promise.reject(error);
      }

      const publicRetry = handleUnauthenticatedFallback(originalRequest, reqUrl);
      if (publicRetry) return publicRetry;
    }

    return Promise.reject(error);
  }
);

export const sellerApi = apiClient;
export const delay = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
export default apiClient;

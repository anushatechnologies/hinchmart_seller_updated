import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  User,
  Phone,
  Mail,
  Lock,
  Eye,
  EyeOff,
  Building2,
  Landmark,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Upload,
  FileText,
  Trash2,
  Loader2,
  Check,
  CreditCard,
  MapPin,
  HelpCircle,
  KeyRound,
  Shield,
} from 'lucide-react';
import {
  step1PersonalSchema,
  step2BusinessSchema,
  step3BankSchema,
  step4DocumentsSchema,
} from '../../validations/auth.schema';
import {
  INDIAN_BANKS,
  getBankRule,
  validateBankAccountNumber,
  maskAccountNumber,
} from '../../constants/banks';
import { useAuthStore } from '../../store/authStore';
import { useUIStore } from '../../store/uiStore';
import { BrandLogo } from '../../components/common/BrandLogo';
import { sellerOnboardingService, extractApiErrorMessage, mapBackendErrorToFieldErrors } from '../../services/sellerOnboarding.service';
import { authService } from '../../services/authService';
import {
  auth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
} from '../../config/firebase';
import apiClient, { syncBackendSession, markSellerApiAllowed } from '../../api/apiClient';
import { isVerificationRequired, resetSyncThrottle } from '../../services/apiClient';
import { db } from '../../mock/db.js';
import { compressImageFile } from '../../utils/imageCompressor.js';
import { saveStoredKycPhoto } from '../../utils/documentPhotoUtils.js';

const BUSINESS_TYPES = [
  { value: 'DISTRIBUTOR', label: 'Distributor' },
  { value: 'MANUFACTURER', label: 'Manufacturer' },
  { value: 'WHOLESALER', label: 'Wholesaler' },
  { value: 'RETAILER', label: 'Retailer' },
  { value: 'DEALER', label: 'Dealer' },
  { value: 'CONTRACTOR_FABRICATOR', label: 'Contractor / Fabricator' },
  { value: 'OTHER', label: 'Other' },
];

const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Delhi NCR',
];

/**
 * Returns an uploadable File/Blob for a KYC image field. The field may hold a File directly,
 * an object with { file }, or only a saved data URL (e.g. after a page refresh).
 */
async function resolveKycUploadFile(image, fallbackName) {
  if (!image) return null;
  if (image instanceof File || image instanceof Blob) return image;
  if (image.file instanceof File || image.file instanceof Blob) return image.file;
  const dataUrl = image.dataUrl || (String(image.previewUrl || '').startsWith('data:') ? image.previewUrl : null);
  if (!dataUrl) return null;
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const ext = blob.type === 'application/pdf' ? 'pdf' : blob.type === 'image/png' ? 'png' : 'jpg';
    return new File([blob], image.name || `${fallbackName}.${ext}`, { type: blob.type || 'image/jpeg' });
  } catch (_) {
    return null;
  }
}

export function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { register: registerSeller, isAuthenticated, isLoading, onboardingSellerId, setOnboardingSellerId } = useAuthStore();
  const addToast = useUIStore((state) => state.addToast);

  const initialMobile = location.state?.verifiedMobile || '';

  // 5 Steps: 1 (Personal KYC & Credentials) | 2 (Business & Tax) | 3 (Bank & Settlement) | 4 (Documents) | 5 (Success)
  const [currentStep, setCurrentStep] = useState(1);
  const [sellerId, setSellerId] = useState(onboardingSellerId || '');
  const [stepLoading, setStepLoading] = useState(null);
  const [onboardingSummary, setOnboardingSummary] = useState(null);
  // KYC documents already accepted by the backend in this session (skipped if final submit is retried)
  const uploadedKycDocsRef = useRef(new Set());

  // Redirection guard: If seller already completed registration or is approved, route appropriately
  // Never interrupt an active multi-step registration started in this tab
  useEffect(() => {
    const registrationInProgress =
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem('hinchmart_registration_in_progress') === 'true';
    if (registrationInProgress || currentStep > 1 || stepLoading !== null) {
      return;
    }

    const isApproved =
      typeof localStorage !== 'undefined' && localStorage.getItem('seller_approved') === 'true';
    const hasSubmittedPending =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem('seller_approved') === 'false' &&
      Boolean(localStorage.getItem('sellerId'));

    if (isApproved) {
      navigate('/seller/dashboard', { replace: true });
    } else if (hasSubmittedPending && isAuthenticated) {
      navigate('/pending-approval', { replace: true });
    }
  }, [isAuthenticated, navigate, currentStep, stepLoading]);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [existingAccountEmail, setExistingAccountEmail] = useState('');
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetEmailSentTo, setResetEmailSentTo] = useState('');

  const initialEmail = location.state?.email || auth?.currentUser?.email || '';

  const [formData, setFormData] = useState({
    fullName: '',
    mobileNumber: initialMobile || '',
    email: initialEmail,
    aadhaarNumber: '',
    panCardNumber: '',
    password: '',
    confirmPassword: '',
    panCardImage: null,
    aadhaarCardImage: null,
    gstCertificateImage: null,
    companyName: '',
    businessType: 'DISTRIBUTOR',
    gstin: '',
    businessAddress: '',
    state: 'Maharashtra',
    city: 'Mumbai',
    pincode: '',
    bankName: 'HDFC Bank',
    accountHolderName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    accountType: 'CURRENT',
    termsAgreed: false,
  });

  const [fieldErrors, setFieldErrors] = useState({});
  const panFileInputRef = useRef(null);
  const aadhaarFileInputRef = useRef(null);
  const gstFileInputRef = useRef(null);
  const fileInputRef = panFileInputRef; // Backwards-compatible alias

  // Active bank validation metadata
  const currentBankRule = getBankRule(formData.bankName);

  // Password strength calculator
  const calculatePasswordStrength = (pass) => {
    if (!pass) return { score: 0, text: 'Empty', color: 'bg-slate-200', width: 'w-0' };
    let score = 0;
    if (pass.length >= 8) score += 1;
    if (/[A-Z]/.test(pass)) score += 1;
    if (/[0-9]/.test(pass)) score += 1;
    if (/[^A-Za-z0-9]/.test(pass)) score += 1;

    if (score <= 1) return { score: 1, text: 'Weak', color: 'bg-rose-500', width: 'w-1/4' };
    if (score === 2) return { score: 2, text: 'Fair', color: 'bg-amber-500', width: 'w-2/4' };
    if (score === 3) return { score: 3, text: 'Good', color: 'bg-blue-500', width: 'w-3/4' };
    return { score: 4, text: 'Strong (Uppercase + Number + Special Char)', color: 'bg-emerald-500', width: 'w-full' };
  };

  const passwordStrength = calculatePasswordStrength(formData.password);

  // Focus helper on first error
  const focusFirstError = (errMap) => {
    setTimeout(() => {
      const firstField = Object.keys(errMap)[0];
      if (firstField) {
        const el = document.querySelector(`[name="${firstField}"]`) || document.querySelector(`input[data-field="${firstField}"]`);
        if (el) {
          el.focus();
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }, 50);
  };

  // Handle Text Field Changes
  const handleInputChange = (field, value) => {
    let formattedVal = value;

    if (field === 'fullName' || field === 'accountHolderName') {
      formattedVal = value.replace(/[^A-Za-z ]/g, '');
    } else if (field === 'mobileNumber') {
      formattedVal = value.replace(/\D/g, '').slice(0, 10);
    } else if (field === 'aadhaarNumber') {
      formattedVal = value.replace(/\D/g, '').slice(0, 12);
    } else if (field === 'pincode') {
      formattedVal = value.replace(/\D/g, '').slice(0, 6);
    } else if (field === 'accountNumber' || field === 'confirmAccountNumber') {
      const activeRule = getBankRule(formData.bankName);
      formattedVal = value.replace(/\D/g, '').slice(0, activeRule.maxLength);
    } else if (field === 'panCardNumber') {
      formattedVal = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    } else if (field === 'gstin') {
      formattedVal = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    } else if (field === 'ifscCode') {
      formattedVal = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11);
    }

    // When bank changes, re-validate account number against new bank length
    if (field === 'bankName') {
      const newBankRule = getBankRule(value);
      setFormData((prev) => {
        const truncatedAccount = prev.accountNumber.slice(0, newBankRule.maxLength);
        const truncatedConfirm = prev.confirmAccountNumber.slice(0, newBankRule.maxLength);
        return {
          ...prev,
          bankName: value,
          accountNumber: truncatedAccount,
          confirmAccountNumber: truncatedConfirm,
        };
      });

      if (formData.accountNumber) {
        const valRes = validateBankAccountNumber(value, formData.accountNumber.slice(0, newBankRule.maxLength));
        setFieldErrors((prev) => ({
          ...prev,
          accountNumber: valRes.isValid ? undefined : valRes.error,
        }));
      }
      return;
    }

    setFormData((prev) => ({ ...prev, [field]: formattedVal }));

    if (field === 'email') {
      const normalizedNext = String(formattedVal || '').trim().toLowerCase();
      if (existingAccountEmail && normalizedNext !== existingAccountEmail) {
        setExistingAccountEmail('');
        setResetEmailSentTo('');
      }
    }

    // Real-time error clearing & dynamic validation
    if (field === 'accountNumber') {
      const valRes = validateBankAccountNumber(formData.bankName, formattedVal);
      setFieldErrors((prev) => ({
        ...prev,
        accountNumber: valRes.isValid ? undefined : valRes.error,
        confirmAccountNumber:
          formData.confirmAccountNumber && formattedVal !== formData.confirmAccountNumber
            ? 'Account numbers do not match.'
            : undefined,
      }));
    } else if (field === 'confirmAccountNumber') {
      setFieldErrors((prev) => ({
        ...prev,
        confirmAccountNumber:
          formattedVal !== formData.accountNumber ? 'Account numbers do not match.' : undefined,
      }));
    } else if (field === 'confirmPassword') {
      setFieldErrors((prev) => ({
        ...prev,
        confirmPassword:
          formattedVal !== formData.password ? 'Passwords do not match.' : undefined,
      }));
    } else if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  // Handle File Upload for PAN, Aadhaar, and GST
  const handleFileUpload = async (fieldOrEvent, maybeEvent) => {
    let field = 'panCardImage';
    let e = fieldOrEvent;
    if (typeof fieldOrEvent === 'string') {
      field = fieldOrEvent;
      e = maybeEvent;
    }
    const file = e?.target?.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      addToast({
        title: 'File Too Large',
        message: 'Document file size must be smaller than 10MB.',
        type: 'error',
      });
      return;
    }

    const isImage = file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(file.name);
    const sizeFormatted =
      file.size > 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${(file.size / 1024).toFixed(1)} KB`;

    let dataUrl = null;
    if (isImage) {
      try {
        dataUrl = await compressImageFile(file, { maxDim: 1200, quality: 0.85 });
      } catch (_) {}
    }

    if (!dataUrl) {
      try {
        dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = (loadEvt) => resolve(loadEvt.target?.result || null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(file);
        });
      } catch (_) {}
    }

    const fileData = {
      file,
      name: file.name,
      size: sizeFormatted,
      type: file.type || 'image/jpeg',
      previewUrl: dataUrl || (isImage ? URL.createObjectURL(file) : null),
      dataUrl,
    };

    if (dataUrl) {
      const key = field === 'panCardImage' ? 'PAN' : field === 'aadhaarCardImage' ? 'AADHAAR' : 'GSTIN';
      saveStoredKycPhoto(key, {
        dataUrl,
        fileName: file.name,
        fileSize: sizeFormatted,
        uploadedAt: new Date().toISOString(),
      });
    }

    setFormData((prev) => ({ ...prev, [field]: fileData }));
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handleRemoveFile = (fieldOrEvent, maybeEvent) => {
    let field = 'panCardImage';
    let e = fieldOrEvent;
    if (typeof fieldOrEvent === 'string') {
      field = fieldOrEvent;
      e = maybeEvent;
    }
    e?.stopPropagation();
    setFormData((prev) => ({ ...prev, [field]: null }));
    if (field === 'panCardImage' && panFileInputRef.current) panFileInputRef.current.value = '';
    if (field === 'aadhaarCardImage' && aadhaarFileInputRef.current) aadhaarFileInputRef.current.value = '';
    if (field === 'gstCertificateImage' && gstFileInputRef.current) gstFileInputRef.current.value = '';
  };

  // Send inline password reset link when email already exists in Firebase
  const handleSendExistingAccountReset = async () => {
    const targetEmail = String(formData.email || existingAccountEmail || '').trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      addToast({
        title: 'Valid Email Required',
        message: 'Please enter a valid business email address first.',
        type: 'warning',
      });
      return;
    }
    setIsSendingReset(true);
    try {
      if (auth) {
        await sendPasswordResetEmail(auth, targetEmail);
      }
      setResetEmailSentTo(targetEmail);
      addToast({
        title: 'Password Reset Link Sent',
        message: `Sent a reset link to ${targetEmail}. Set your new password from the email, enter it above, and click Next.`,
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Could Not Send Reset Link',
        message: err?.message || 'Unable to send password reset email. Please verify the address.',
        type: 'error',
      });
    } finally {
      setIsSendingReset(false);
    }
  };

  // Step 1 Validation (Personal KYC, Statutory IDs, and Password)
  const validateStep1 = () => {
    const cleanEmail = String(formData.email || '').trim().toLowerCase();
    const isAlreadySignedInAsEmail = Boolean(
      cleanEmail &&
        auth?.currentUser?.email &&
        auth.currentUser.email.trim().toLowerCase() === cleanEmail
    );
    const isExistingAccountMode = Boolean(cleanEmail && existingAccountEmail === cleanEmail);
    const bypassNewPasswordRules = isAlreadySignedInAsEmail || isExistingAccountMode;

    if (isExistingAccountMode && !isAlreadySignedInAsEmail && String(formData.password || '').length < 6) {
      const errMap = {
        password:
          'Enter your existing password (at least 6 characters), or click "Send Password Reset Link" below.',
      };
      setFieldErrors(errMap);
      focusFirstError(errMap);
      addToast({
        title: 'Password Required',
        message: errMap.password,
        type: 'warning',
      });
      return false;
    }

    const placeholderStrongPwd = 'ExistingAuth@123';
    const res = step1PersonalSchema.safeParse({
      fullName: formData.fullName,
      mobileNumber: formData.mobileNumber,
      email: cleanEmail,
      aadhaarNumber: formData.aadhaarNumber,
      panCardNumber: formData.panCardNumber,
      password: bypassNewPasswordRules ? placeholderStrongPwd : formData.password,
      confirmPassword: bypassNewPasswordRules ? placeholderStrongPwd : formData.confirmPassword,
      panCardImage: formData.panCardImage,
      gstin: formData.gstin || undefined,
      aadhaarCardImage: formData.aadhaarCardImage,
      gstCertificateImage: formData.gstCertificateImage,
    });

    if (!res.success) {
      const errMap = {};
      res.error.issues.forEach((issue) => {
        errMap[issue.path[0]] = issue.message;
      });
      setFieldErrors(errMap);
      focusFirstError(errMap);
      const firstMessage = Object.values(errMap)[0] || 'Please review your entries on Step 1.';
      addToast({
        title: 'Step 1 Incomplete',
        message: firstMessage,
        type: 'warning',
      });
      return false;
    }
    setFieldErrors({});
    return true;
  };

  // Step 2 Validation (Business & Tax)
  const validateStep2 = () => {
    const res = step2BusinessSchema.safeParse({
      companyName: formData.companyName,
      businessType: formData.businessType,
      gstin: formData.gstin,
      businessAddress: formData.businessAddress,
      state: formData.state,
      city: formData.city,
      pincode: formData.pincode,
    });

    if (!res.success) {
      const errMap = {};
      res.error.issues.forEach((issue) => {
        errMap[issue.path[0]] = issue.message;
      });
      setFieldErrors(errMap);
      focusFirstError(errMap);
      const firstMessage = Object.values(errMap)[0] || 'Please review your entries on Step 2.';
      addToast({
        title: 'Step 2 Incomplete',
        message: firstMessage,
        type: 'warning',
      });
      return false;
    }
    setFieldErrors({});
    return true;
  };

  // Step 3 Validation (Bank Settlement)
  const validateStep3 = () => {
    const res = step3BankSchema.safeParse({
      bankName: formData.bankName,
      accountHolderName: formData.accountHolderName,
      accountNumber: formData.accountNumber,
      confirmAccountNumber: formData.confirmAccountNumber,
      ifscCode: formData.ifscCode,
      accountType: formData.accountType,
    });

    if (!res.success) {
      const errMap = {};
      res.error.issues.forEach((issue) => {
        errMap[issue.path[0]] = issue.message;
      });
      setFieldErrors(errMap);
      focusFirstError(errMap);
      const firstMessage = Object.values(errMap)[0] || 'Please review your bank details.';
      addToast({
        title: 'Step 3 Incomplete',
        message: firstMessage,
        type: 'warning',
      });
      return false;
    }
    setFieldErrors({});
    return true;
  };

  // Step 4 Validation (Documents / Terms)
  const validateStep4 = () => {
    const res = step4DocumentsSchema.safeParse({
      termsAgreed: formData.termsAgreed,
    });

    if (!res.success) {
      const errMap = {};
      res.error.issues.forEach((issue) => {
        errMap[issue.path[0]] = issue.message;
      });
      setFieldErrors(errMap);
      focusFirstError(errMap);
      const firstMessage = Object.values(errMap)[0] || 'Please accept terms & conditions.';
      addToast({
        title: 'Terms Required',
        message: firstMessage,
        type: 'warning',
      });
      return false;
    }
    setFieldErrors({});
    return true;
  };

  // Stepper Navigation Handlers
  const handleStep1Next = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!validateStep1()) return;

    setStepLoading(1);
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('hinchmart_registration_in_progress', 'true');
    }
    const cleanEmail = String(formData.email || '').trim().toLowerCase();
    const cleanMobile = String(formData.mobileNumber || '').replace(/\D/g, '').slice(-10);
    try {
      // 1. Register or Authenticate with Firebase
      let firebaseUser = null;
      const currentSignedInEmail = auth?.currentUser?.email
        ? auth.currentUser.email.trim().toLowerCase()
        : '';

      if (auth && cleanEmail) {
        if (currentSignedInEmail === cleanEmail) {
          // Reuse active Firebase session when user already signed in as this email
          firebaseUser = auth.currentUser;
        } else if (existingAccountEmail === cleanEmail) {
          // Known existing account: verify password directly without hitting signUp 400 again
          try {
            const userCredential = await signInWithEmailAndPassword(auth, cleanEmail, formData.password);
            firebaseUser = userCredential.user;
          } catch (loginErr) {
            if (
              loginErr.code === 'auth/wrong-password' ||
              loginErr.code === 'auth/invalid-credential' ||
              loginErr.code === 'auth/invalid-login-credentials'
            ) {
              const pwdMsg =
                'Incorrect password for this existing account. Enter your current password, click "Send Password Reset Link" below, or use a different email.';
              setFieldErrors({ password: pwdMsg });
              focusFirstError({ password: pwdMsg });
              addToast({
                title: 'Password Mismatch',
                message: pwdMsg,
                type: 'warning',
              });
              return;
            }
            throw loginErr;
          }
        } else if (formData.password) {
          try {
            const userCredential = await createUserWithEmailAndPassword(auth, cleanEmail, formData.password);
            firebaseUser = userCredential.user;
            // The backend only syncs verified accounts: send the link now so the seller can verify right away.
            await sendEmailVerification(firebaseUser).catch(() => {});
            sessionStorage.setItem(`hinchmart_verify_sent_${firebaseUser.uid}`, String(Date.now()));
          } catch (fbErr) {
            if (fbErr.code === 'auth/email-already-in-use') {
              try {
                // Sign in existing user smoothly if password matches
                const userCredential = await signInWithEmailAndPassword(auth, cleanEmail, formData.password);
                firebaseUser = userCredential.user;
              } catch (loginErr) {
                if (
                  loginErr.code === 'auth/wrong-password' ||
                  loginErr.code === 'auth/invalid-credential' ||
                  loginErr.code === 'auth/invalid-login-credentials'
                ) {
                  setExistingAccountEmail(cleanEmail);
                  const pwdMsg = `${cleanEmail} already has an account with a different password. Enter your existing password, click "Send Password Reset Link" below to set a new password, or use another email.`;
                  setFieldErrors({ password: pwdMsg });
                  focusFirstError({ password: pwdMsg });
                  addToast({
                    title: 'Existing Account Found',
                    message: pwdMsg,
                    type: 'warning',
                  });
                  return;
                }
                throw loginErr;
              }
            } else {
              console.warn('Firebase user creation notice:', fbErr.message);
            }
          }
        }
      }

      setExistingAccountEmail('');
      setResetEmailSentTo('');

      // 2. Synchronize user with Spring Boot backend via deduplicated POST /api/auth/sync
      let syncedSellerId = null;
      if (firebaseUser) {
        // Explicit user action: don't let an earlier failed sync's cooldown block this attempt
        resetSyncThrottle();
        try {
          const syncData = await syncBackendSession({
            name: formData.fullName,
            phone: cleanMobile ? `+91${cleanMobile}` : undefined,
            email: cleanEmail,
          });
          if (syncData?.sellerId) {
            syncedSellerId = syncData.sellerId;
          }
          const syncedRole = String(syncData?.role || '').toUpperCase();
          const syncedOnboarding = String(
            syncData?.onboardingStatus || syncData?.verificationStatus || syncData?.status || ''
          ).toUpperCase();
          const isAlreadyApprovedSeller =
            syncedRole === 'SELLER' ||
            syncedRole === 'ROLE_SELLER' ||
            syncedRole === 'ADMIN' ||
            syncedRole === 'ROLE_ADMIN' ||
            syncedRole === 'SUPER_ADMIN' ||
            (syncedRole !== 'CUSTOMER' &&
              syncedRole !== 'ROLE_CUSTOMER' &&
              ['VERIFIED', 'APPROVED', 'ACTIVE'].includes(syncedOnboarding));

          if (isAlreadyApprovedSeller) {
            if (typeof sessionStorage !== 'undefined') {
              sessionStorage.removeItem('hinchmart_registration_in_progress');
            }
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem('seller_approved', 'true');
              localStorage.setItem('seller_role', syncedRole || 'SELLER');
              localStorage.setItem('seller_onboarding_status', 'VERIFIED');
            }
            markSellerApiAllowed();
            addToast({
              title: 'Welcome Back!',
              message: 'Your seller account is already active. Opening your dashboard...',
              type: 'success',
            });
            navigate('/seller/dashboard', { replace: true });
            return;
          }
        } catch (syncErr) {
          console.warn('Sync notice in step 1:', syncErr.message);
        }

        if (isVerificationRequired()) {
          // The backend won't create the seller record until the email is verified. Keep the seller on this
          // form (step 1 isn't saved anywhere); pressing Continue again after verifying re-checks automatically.
          const sentKey = `hinchmart_verify_sent_${firebaseUser.uid}`;
          const lastSent = Number(sessionStorage.getItem(sentKey) || 0);
          if (Date.now() - lastSent > 60000) {
            await sendEmailVerification(firebaseUser).catch(() => {});
            sessionStorage.setItem(sentKey, String(Date.now()));
          }
          const verifyMsg = `Verify your email first: open the link we sent to ${cleanEmail} (check spam too), then click Continue again.`;
          setFieldErrors({ email: verifyMsg });
          focusFirstError({ email: verifyMsg });
          addToast({ title: 'Verify Your Email', message: verifyMsg, type: 'warning' });
          return;
        }
      }

      // 3. Submit Step 1: Personal & KYC with PAN file to live backend
      const res = await sellerOnboardingService.submitPersonalKyc({
        existingSellerId: syncedSellerId,
        name: formData.fullName,
        fullName: formData.fullName,
        phone: formData.mobileNumber,
        mobileNumber: formData.mobileNumber,
        email: cleanEmail,
        aadhaarNumber: formData.aadhaarNumber,
        panNumber: formData.panCardNumber,
        panCardNumber: formData.panCardNumber,
        panCardFile: formData.panCardImage?.file || formData.panCardImage,
        panCardImage: formData.panCardImage,
      });

      const newSellerId = res.sellerId || res.data?.sellerId || syncedSellerId;
      if (!newSellerId) {
        throw new Error('Backend failed to assign a seller ID. Please check server status.');
      }
      setSellerId(newSellerId);
      setOnboardingSellerId(newSellerId);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('sellerId', String(newSellerId));
      }
      apiClient.defaults.headers.common['X-Seller-Id'] = String(newSellerId);

      // Ensure newly registered seller starts with completely clean 0 products
      db.clearSellerProducts(newSellerId);
      db.clearSellerCategories(newSellerId);
      db.clearSellerSubcategories(newSellerId);
      db.clearSellerBrands(newSellerId);

      db.updateSeller({
        id: newSellerId,
        sellerId: newSellerId,
        name: formData.fullName,
        fullName: formData.fullName,
        phone: `+91 ${cleanMobile}`,
        mobile: cleanMobile,
        email: formData.email,
        companyEmail: formData.email,
        pan: formData.panCardNumber,
        panNumber: formData.panCardNumber,
        panCardNumber: formData.panCardNumber,
        aadhaar: formData.aadhaarNumber,
        aadhaarNumber: formData.aadhaarNumber,
        gst: formData.gstin,
        gstin: formData.gstin,
        legal: {
          pan: formData.panCardNumber,
          panNumber: formData.panCardNumber,
          aadhaar: formData.aadhaarNumber,
          aadhaarNumber: formData.aadhaarNumber,
          gst: formData.gstin,
          gstin: formData.gstin,
        },
      });

      if (formData.panCardImage) {
        db.saveComplianceDocument('PAN Document', {
          documentNumber: formData.panCardNumber,
          file: formData.panCardImage?.file,
          fileName: formData.panCardImage?.name,
          fileSize: formData.panCardImage?.size,
          fileUrl: formData.panCardImage?.dataUrl || formData.panCardImage?.previewUrl || null,
          photoUrl: formData.panCardImage?.dataUrl || formData.panCardImage?.previewUrl || null,
          status: 'Pending',
        });
      }
      if (formData.aadhaarCardImage) {
        db.saveComplianceDocument('Aadhaar Document', {
          documentNumber: formData.aadhaarNumber,
          file: formData.aadhaarCardImage?.file,
          fileName: formData.aadhaarCardImage?.name,
          fileSize: formData.aadhaarCardImage?.size,
          fileUrl: formData.aadhaarCardImage?.dataUrl || formData.aadhaarCardImage?.previewUrl || null,
          photoUrl: formData.aadhaarCardImage?.dataUrl || formData.aadhaarCardImage?.previewUrl || null,
          status: 'Pending',
        });
      }
      if (formData.gstCertificateImage) {
        db.saveComplianceDocument('GST Certificate', {
          documentNumber: formData.gstin,
          file: formData.gstCertificateImage?.file,
          fileName: formData.gstCertificateImage?.name,
          fileSize: formData.gstCertificateImage?.size,
          fileUrl: formData.gstCertificateImage?.dataUrl || formData.gstCertificateImage?.previewUrl || null,
          photoUrl: formData.gstCertificateImage?.dataUrl || formData.gstCertificateImage?.previewUrl || null,
          status: 'Pending',
        });
      }

      setCurrentStep(2);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Step 1 submission error:', err);
      const backendFieldErrors = mapBackendErrorToFieldErrors(err);
      if (Object.keys(backendFieldErrors).length > 0) {
        setFieldErrors((prev) => ({ ...prev, ...backendFieldErrors }));
        focusFirstError(backendFieldErrors);
      }
      addToast({
        title: 'Step 1 Error',
        message: extractApiErrorMessage(err, 'Failed to save personal KYC details. Please check your data and retry.'),
        type: 'error',
      });
    } finally {
      setStepLoading(null);
    }
  };

  const handleStep2Next = async (e) => {
    e.preventDefault();
    if (!validateStep2()) return;

    setStepLoading(2);
    try {
      const activeSellerId = sellerId || onboardingSellerId;
      if (!activeSellerId) {
        throw new Error('Seller ID missing. Please complete Step 1 (Personal & KYC) first.');
      }

      // Keep a local draft so entered data survives a page refresh
      db.updateSeller({
        companyName: formData.companyName,
        businessType: formData.businessType,
        address: {
          completeAddress: formData.businessAddress,
          state: formData.state,
          city: formData.city,
          pincode: formData.pincode,
        },
        legal: {
          ...db.getSeller()?.legal,
          gstin: formData.gstin,
        },
      });

      // POST /api/seller/onboarding/{sellerId}/step2-business — must succeed before moving on
      await sellerOnboardingService.submitBusinessDetails(activeSellerId, {
        companyName: formData.companyName,
        businessType: formData.businessType,
        gstin: formData.gstin,
        businessAddress: formData.businessAddress,
        state: formData.state,
        city: formData.city,
        pincode: formData.pincode,
        email: formData.email,
        mobileNumber: formData.mobileNumber,
      });

      setCurrentStep(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Step 2 error:', err);
      const backendFieldErrors = mapBackendErrorToFieldErrors(err);
      if (Object.keys(backendFieldErrors).length > 0) {
        setFieldErrors((prev) => ({ ...prev, ...backendFieldErrors }));
        focusFirstError(backendFieldErrors);
      }
      addToast({
        title: 'Step 2 Error',
        message: extractApiErrorMessage(err, 'Failed to save business & tax details. Please review your entries.'),
        type: 'error',
      });
    } finally {
      setStepLoading(null);
    }
  };

  const handleStep3Next = async (e) => {
    e.preventDefault();
    if (!validateStep3()) return;

    setStepLoading(3);
    try {
      const cleanMobile = String(formData.mobileNumber).replace(/\D/g, '').slice(-10);
      const rawBank = String(formData.bankName || '');
      const cleanBankName = rawBank
        .replace(/\s*\([^)]*\)/g, '')
        .replace(/[^a-zA-Z\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const rawType = String(formData.accountType || '').toUpperCase();
      const cleanAccountType = rawType.includes('SAVING') ? 'SAVINGS' : 'CURRENT';
      const activeSellerId = sellerId || onboardingSellerId;
      if (!activeSellerId) {
        throw new Error('Seller ID missing. Please complete Step 1 (Personal & KYC) first.');
      }

      db.updateSeller({
        bankDetails: {
          bankName: formData.bankName,
          accountHolderName: formData.accountHolderName,
          accountName: formData.accountHolderName,
          accountNumber: formData.accountNumber,
          ifsc: formData.ifscCode,
          ifscCode: formData.ifscCode,
          accountType: formData.accountType,
        },
      });

      // POST /api/seller/onboarding/{sellerId}/step3-bank — must succeed before moving on
      await sellerOnboardingService.submitBankDetails(activeSellerId, {
        bankName: cleanBankName,
        accountHolderName: formData.accountHolderName,
        accountNumber: formData.accountNumber,
        confirmAccountNumber: formData.confirmAccountNumber,
        ifscCode: formData.ifscCode,
        accountType: cleanAccountType,
      });

      // Review-screen data is best effort: a failed summary fetch must not block the wizard
      try {
        const summaryRes = await sellerOnboardingService.getOnboardingSummary(activeSellerId);
        if (summaryRes?.data) {
          setOnboardingSummary(summaryRes.data);
        }
      } catch (err) {
        console.warn('Onboarding summary notice:', err.message);
      }

      setCurrentStep(4);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Step 3 error:', err);
      const backendFieldErrors = mapBackendErrorToFieldErrors(err);
      if (Object.keys(backendFieldErrors).length > 0) {
        setFieldErrors((prev) => ({ ...prev, ...backendFieldErrors }));
        focusFirstError(backendFieldErrors);
      }
      addToast({
        title: 'Step 3 Error',
        message: extractApiErrorMessage(err, 'Failed to save bank settlement details.'),
        type: 'error',
      });
    } finally {
      setStepLoading(null);
    }
  };

  // Final Submit Handler (Step 4 -> Step 5)
  const handleFinalSubmit = async () => {
    if (!validateStep1() || !validateStep2() || !validateStep3() || !validateStep4()) {
      addToast({
        title: 'Incomplete Details',
        message: 'Please complete all required fields correctly before submitting.',
        type: 'error',
      });
      return;
    }

    setStepLoading(4);
    try {
      const cleanMobile = String(formData.mobileNumber).replace(/\D/g, '').slice(-10);
      const activeSellerId = sellerId || onboardingSellerId;
      if (!activeSellerId) {
        throw new Error('Seller ID missing. Please complete Step 1 (Personal & KYC) first.');
      }

      // Attempt to ensure current Firebase token is synchronized if available
      try {
        await syncBackendSession({
          name: formData.fullName,
          phone: cleanMobile ? `+91${cleanMobile}` : undefined,
          email: formData.email,
        });
      } catch (tokenSyncErr) {
        console.warn('Firebase token sync in finalSubmit notice:', tokenSyncErr.message);
      }

      // 1. Upload KYC documents BEFORE final submit, so admin review sees them.
      //    Each upload must succeed; already-uploaded documents are skipped when the seller retries.
      const kycDocs = [
        { key: 'PAN', label: 'PAN Document', image: formData.panCardImage, number: formData.panCardNumber },
        { key: 'AADHAAR', label: 'Aadhaar Document', image: formData.aadhaarCardImage, number: formData.aadhaarNumber },
        { key: 'GST', label: 'GST Certificate', image: formData.gstCertificateImage, number: formData.gstin },
      ];
      for (const doc of kycDocs) {
        if (!doc.image || uploadedKycDocsRef.current.has(doc.key)) continue;
        const uploadFile = await resolveKycUploadFile(doc.image, `${doc.key.toLowerCase()}_document`);
        if (!uploadFile) {
          throw new Error(`Please re-select your ${doc.label} file before submitting.`);
        }
        try {
          await sellerOnboardingService.uploadMandatoryDocument(
            activeSellerId,
            doc.key,
            uploadFile,
            doc.image?.dataUrl || null
          );
        } catch (uploadErr) {
          throw new Error(`${doc.label} upload failed: ${uploadErr.message}`);
        }
        uploadedKycDocsRef.current.add(doc.key);
        db.saveComplianceDocument(doc.label, {
          documentNumber: doc.number,
          fileName: doc.image?.name || uploadFile.name,
          fileSize: doc.image?.size || uploadFile.size,
          fileUrl: doc.image?.dataUrl || doc.image?.previewUrl || null,
          photoUrl: doc.image?.dataUrl || doc.image?.previewUrl || null,
          status: 'Pending',
        });
      }

      // 2. Submit for admin review: POST /api/seller/onboarding/{sellerId}/final-submit — must succeed
      await sellerOnboardingService.finalSubmit(activeSellerId, {
        termsAgreed: formData.termsAgreed,
        submissionTimestamp: new Date().toISOString(),
      });

      // Establish authenticated session and persist local DB seller
      await registerSeller(formData);
      localStorage.setItem('seller_approved', 'false');
      localStorage.setItem('seller_onboarding_status', 'PENDING');
      localStorage.setItem('sellerId', String(activeSellerId));
      localStorage.setItem('seller_company', formData.companyName || '');
      localStorage.setItem('seller_email', formData.email || '');
      localStorage.setItem('seller_phone', formData.mobileNumber || '');
      db.updateSeller({
        id: activeSellerId,
        sellerId: activeSellerId,
        name: formData.fullName,
        fullName: formData.fullName,
        companyName: formData.companyName,
        email: formData.email,
        phone: `+91 ${cleanMobile}`,
        mobile: cleanMobile,
        pan: formData.panCardNumber,
        panNumber: formData.panCardNumber,
        panCardNumber: formData.panCardNumber,
        aadhaar: formData.aadhaarNumber,
        aadhaarNumber: formData.aadhaarNumber,
        gst: formData.gstin,
        gstin: formData.gstin,
        legal: {
          pan: formData.panCardNumber,
          panNumber: formData.panCardNumber,
          aadhaar: formData.aadhaarNumber,
          aadhaarNumber: formData.aadhaarNumber,
          gst: formData.gstin,
          gstin: formData.gstin,
        },
        verificationStatus: 'PENDING',
        onboardingStatus: 'PENDING_REVIEW',
        status: 'PENDING',
        verified: false,
      });

      addToast({
        title: 'Submitted for Review',
        message: 'Your seller onboarding has been submitted for admin verification.',
        type: 'success',
      });

      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('hinchmart_registration_in_progress');
      }

      // Navigate to /pending-approval so the URL updates and refresh stays on Pending page
      navigate('/pending-approval', { replace: true });
    } catch (err) {
      console.error('Final submit error:', err);
      addToast({
        title: 'Submission Error',
        message: extractApiErrorMessage(err, 'Failed to complete registration. Please check your data.'),
        type: 'error',
      });
    } finally {
      setStepLoading(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F9FAFB] py-6 sm:py-10 px-3 sm:px-6 lg:px-8 relative overflow-hidden font-sans">
      {/* Background Ambient Glow */}
      <div className="absolute -top-24 -right-24 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-24 -left-24 w-96 h-96 bg-orange-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="max-w-2xl mx-auto relative z-10">
        {/* Top Header */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="flex justify-center mb-4 sm:mb-5">
            <BrandLogo size="login" theme="light" to="/" />
          </div>
          <h1 className="text-xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Seller Business Registration
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Join India's leading B2B Construction & Building Materials Marketplace
          </p>
        </div>

        {/* STEPPER PROGRESS BAR */}
        {currentStep <= 4 && (
          <div className="mb-5 sm:mb-8 bg-white p-2.5 sm:p-4 rounded-2xl border border-slate-200 shadow-sm">
            <div className="grid grid-cols-4 gap-1 sm:gap-2 text-center text-xs font-bold">
              {[
                { step: 1, label: '1. Personal', shortLabel: '1. KYC' },
                { step: 2, label: '2. Business & Tax', shortLabel: '2. Tax' },
                { step: 3, label: '3. Bank & Settlement', shortLabel: '3. Bank' },
                { step: 4, label: '4. Documents', shortLabel: '4. Docs' },
              ].map((s) => {
                const isActive = currentStep === s.step;
                const isCompleted = currentStep > s.step;
                return (
                  <button
                    key={s.step}
                    type="button"
                    disabled={s.step > currentStep}
                    onClick={() => {
                      if (s.step < currentStep) setCurrentStep(s.step);
                    }}
                    className={`py-2 px-1 sm:px-2 rounded-xl transition-all cursor-pointer disabled:cursor-not-allowed ${
                      isActive
                        ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 shadow-md shadow-amber-500/25 font-black'
                        : isCompleted
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-slate-50 text-slate-400 border border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1">
                      {isCompleted && <Check className="w-3.5 h-3.5 shrink-0" />}
                      <span className="hidden sm:inline truncate">{s.label}</span>
                      <span className="sm:hidden text-[11px] font-black truncate">{s.shortLabel}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Main Card Container */}
        <div className="bg-white/95 backdrop-blur-xl p-4 sm:p-8 rounded-2xl shadow-xl shadow-slate-900/5 border border-slate-200 text-left animate-in fade-in zoom-in-95 duration-200">
          
          {/* ========================================================================= */}
          {/* STEP 1: PERSONAL & KYC DETAILS + FIREBASE CREDENTIALS */}
          {/* ========================================================================= */}
          {currentStep === 1 && (
            <form onSubmit={handleStep1Next} className="space-y-4">
              <div className="pb-3 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">1. Personal KYC & Credentials</h3>
                  <p className="text-xs text-slate-500">Authorized signatory identity and portal access password</p>
                </div>
                <span className="text-[11px] text-orange-600 font-bold">* Required Fields</span>
              </div>

              {/* 1. Authorized Signatory Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Authorized Signatory Name <span className="text-orange-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    name="fullName"
                    placeholder="e.g. Rajesh Kumar Patel"
                    value={formData.fullName}
                    onChange={(e) => handleInputChange('fullName', e.target.value)}
                    className={`w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                      fieldErrors.fullName
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                    }`}
                  />
                </div>
                {fieldErrors.fullName && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.fullName}</p>
                )}
              </div>

              {/* 2. Official Email & Mobile Number Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Official Business Email <span className="text-orange-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Mail className="w-4 h-4" />
                    </div>
                    <input
                      type="email"
                      name="email"
                      placeholder="rajesh@patelsteels.com"
                      value={formData.email}
                      onChange={(e) => handleInputChange('email', e.target.value)}
                      className={`w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                        fieldErrors.email
                          ? 'border-rose-500 focus:ring-rose-500/20'
                          : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                      }`}
                    />
                  </div>
                  {fieldErrors.email && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.email}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Mobile Number <span className="text-orange-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Phone className="w-4 h-4" />
                    </div>
                    <input
                      type="tel"
                      name="mobileNumber"
                      maxLength={10}
                      placeholder="9876543210"
                      value={formData.mobileNumber}
                      onChange={(e) => handleInputChange('mobileNumber', e.target.value)}
                      className={`w-full pl-10 pr-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                        fieldErrors.mobileNumber
                          ? 'border-rose-500 focus:ring-rose-500/20'
                          : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                      }`}
                    />
                  </div>
                  {fieldErrors.mobileNumber && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.mobileNumber}</p>
                  )}
                </div>
              </div>

              {/* 3. Password & Confirm Password Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Password <span className="text-orange-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Lock className="w-4 h-4" />
                    </div>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="password"
                      placeholder="••••••••••••"
                      value={formData.password}
                      onChange={(e) => handleInputChange('password', e.target.value)}
                      className={`w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                        fieldErrors.password
                          ? 'border-rose-500 focus:ring-rose-500/20'
                          : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.password}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Confirm Password <span className="text-orange-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <Lock className="w-4 h-4" />
                    </div>
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      name="confirmPassword"
                      placeholder="••••••••••••"
                      value={formData.confirmPassword}
                      onChange={(e) => handleInputChange('confirmPassword', e.target.value)}
                      className={`w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                        fieldErrors.confirmPassword
                          ? 'border-rose-500 focus:ring-rose-500/20'
                          : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {fieldErrors.confirmPassword && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.confirmPassword}</p>
                  )}
                </div>
              </div>

              {/* Existing Account Helper Banner (when email already exists in Firebase with a different password) */}
              {existingAccountEmail &&
                String(formData.email || '').trim().toLowerCase() === existingAccountEmail && (
                  <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2.5 text-left animate-in fade-in duration-150">
                    <div className="flex items-start gap-2.5">
                      <KeyRound className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="text-xs text-slate-800 space-y-1">
                        <p className="font-extrabold text-amber-950">
                          Account already exists for {existingAccountEmail}
                        </p>
                        <p className="text-[11px] text-slate-700 leading-relaxed">
                          This email was registered earlier (for example on HinchMart or a previous onboarding attempt).
                          Enter its current password in the <strong>Password</strong> field above and click{' '}
                          <strong>Next</strong> to continue onboarding, or reset the password right here without losing
                          your entered KYC details:
                        </p>
                      </div>
                    </div>

                    {resetEmailSentTo === existingAccountEmail && (
                      <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] font-semibold text-emerald-900 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          Reset link sent to <strong>{existingAccountEmail}</strong>! Set your new password from the
                          email, type that new password above, and click <strong>Next</strong>.
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={handleSendExistingAccountReset}
                        disabled={isSendingReset}
                        className="py-1.5 px-3 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {isSendingReset ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Mail className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {resetEmailSentTo === existingAccountEmail
                            ? 'Resend Password Reset Link'
                            : 'Send Password Reset Link'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (typeof sessionStorage !== 'undefined') {
                            sessionStorage.removeItem('hinchmart_registration_in_progress');
                          }
                          navigate('/login', { state: { email: existingAccountEmail } });
                        }}
                        className="py-1.5 px-3 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold text-xs rounded-lg transition-colors inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>Go to Sign In</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

              {/* Password Strength Indicator */}
              {formData.password && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="text-slate-600">Password Strength:</span>
                    <span className="text-slate-900">{passwordStrength.text}</span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                    <div className={`h-full ${passwordStrength.color} ${passwordStrength.width} transition-all duration-300 rounded-full`} />
                  </div>
                </div>
              )}

              {/* 4. Statutory Tax & Identity Verification (PAN, Aadhaar, GST) */}
              <div className="pt-3 border-t border-slate-200/80 space-y-3.5 bg-gradient-to-b from-slate-50/80 to-emerald-50/20 p-4 rounded-2xl border">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold shadow-xs">
                      <ShieldCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-black text-slate-900 tracking-tight">
                        Statutory Tax & KYC Identification (PAN, Aadhaar, GST)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Enter your statutory tax identification numbers (PAN, Aadhaar, GSTIN)
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                    Mandatory Statutory ID
                  </span>
                </div>

                {/* Grid for PAN, Aadhaar, and GSTIN Numbers */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* PAN Card Number */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Permanent Account Number (PAN) <span className="text-orange-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                        <CreditCard className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        name="panCardNumber"
                        maxLength={10}
                        placeholder="ABCDE1234F"
                        value={formData.panCardNumber}
                        onChange={(e) => handleInputChange('panCardNumber', e.target.value)}
                        className={`w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                          fieldErrors.panCardNumber
                            ? 'border-rose-500 focus:ring-rose-500/20'
                            : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                        }`}
                      />
                    </div>
                    {fieldErrors.panCardNumber && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-600">{fieldErrors.panCardNumber}</p>
                    )}
                  </div>

                  {/* Aadhaar Number */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Aadhaar Number <span className="text-orange-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                        <Shield className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        name="aadhaarNumber"
                        maxLength={12}
                        placeholder="123456789012"
                        value={formData.aadhaarNumber}
                        onChange={(e) => handleInputChange('aadhaarNumber', e.target.value)}
                        className={`w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                          fieldErrors.aadhaarNumber
                            ? 'border-rose-500 focus:ring-rose-500/20'
                            : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                        }`}
                      />
                    </div>
                    {fieldErrors.aadhaarNumber && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-600">{fieldErrors.aadhaarNumber}</p>
                    )}
                  </div>

                  {/* GSTIN Number */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      GSTIN (15-character GST Number) <span className="text-orange-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        name="gstin"
                        maxLength={15}
                        placeholder="27ABCDE1234F1Z5"
                        value={formData.gstin}
                        onChange={(e) => handleInputChange('gstin', e.target.value)}
                        className={`w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                          fieldErrors.gstin
                            ? 'border-rose-500 focus:ring-rose-500/20'
                            : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                        }`}
                      />
                    </div>
                    {fieldErrors.gstin && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-600">{fieldErrors.gstin}</p>
                    )}
                  </div>
                </div>

                {/* Statutory Verification Note */}
                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200/80 rounded-xl flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-slate-700 space-y-0.5">
                    <p className="font-bold text-emerald-950">Direct Statutory Verification</p>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Your PAN, Aadhaar, and GSTIN numbers are registered directly with your seller account. Physical document photo/PDF uploads are not required during registration; you can upload document proofs anytime in the Documents Vault under your seller portal.
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-4 flex items-center justify-between border-t border-slate-100">
                <Link
                  to="/login"
                  state={formData.email ? { email: formData.email.trim().toLowerCase() } : undefined}
                  onClick={() => {
                    if (typeof sessionStorage !== 'undefined') {
                      sessionStorage.removeItem('hinchmart_registration_in_progress');
                    }
                  }}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline cursor-pointer inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Login</span>
                </Link>

                <button
                  type="submit"
                  disabled={stepLoading === 1}
                  className="py-2.5 px-6 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md shadow-amber-500/25 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-70"
                >
                  {stepLoading === 1 ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Saving & Validating...</span>
                    </>
                  ) : (
                    <>
                      <span>Next: Business & Tax Details</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* ========================================================================= */}
          {/* STEP 2: BUSINESS & TAX DETAILS */}
          {/* ========================================================================= */}
          {currentStep === 2 && (
            <form onSubmit={handleStep2Next} className="space-y-4">
              <div className="pb-3 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">2. Business & Tax Details</h3>
                  <p className="text-xs text-slate-500">Enterprise entity, location and GSTIN compliance</p>
                </div>
                <span className="text-[11px] text-orange-600 font-bold">* Required Fields</span>
              </div>

              {/* 1. Company Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Business / Company Name <span className="text-orange-500">*</span>
                </label>
                <input
                  type="text"
                  name="companyName"
                  placeholder="e.g. Apex Steel & Building Materials Pvt Ltd"
                  value={formData.companyName}
                  onChange={(e) => handleInputChange('companyName', e.target.value)}
                  className={`w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                    fieldErrors.companyName
                      ? 'border-rose-500 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                  }`}
                />
                {fieldErrors.companyName && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.companyName}</p>
                )}
              </div>

              {/* 2. Business Type & GSTIN Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Business Type <span className="text-orange-500">*</span>
                  </label>
                  <select
                    name="businessType"
                    value={formData.businessType}
                    onChange={(e) => handleInputChange('businessType', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 transition-all cursor-pointer shadow-2xs"
                  >
                    {BUSINESS_TYPES.map((t) => (
                      <option key={t.value} value={t.value} className="bg-white text-slate-900">
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    GSTIN (15-character GST Number) <span className="text-orange-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="gstin"
                    maxLength={15}
                    placeholder="27ABCDE1234F1Z5"
                    value={formData.gstin}
                    onChange={(e) => handleInputChange('gstin', e.target.value)}
                    className={`w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                      fieldErrors.gstin
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                    }`}
                  />
                  {fieldErrors.gstin && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.gstin}</p>
                  )}
                </div>
              </div>

              {/* 3. Business Address */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Complete Registered Business Address <span className="text-orange-500">*</span>
                </label>
                <textarea
                  name="businessAddress"
                  rows={2}
                  placeholder="Plot / Shed No, Industrial Estate, Highway Rd"
                  value={formData.businessAddress}
                  onChange={(e) => handleInputChange('businessAddress', e.target.value)}
                  className={`w-full px-3.5 py-2 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs resize-none ${
                    fieldErrors.businessAddress
                      ? 'border-rose-500 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                  }`}
                />
                {fieldErrors.businessAddress && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.businessAddress}</p>
                )}
              </div>

              {/* 4. State, City, Pincode Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    State <span className="text-orange-500">*</span>
                  </label>
                  <select
                    name="state"
                    value={formData.state}
                    onChange={(e) => handleInputChange('state', e.target.value)}
                    className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 transition-all cursor-pointer shadow-2xs"
                  >
                    {INDIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    City <span className="text-orange-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="city"
                    placeholder="e.g. Mumbai"
                    value={formData.city}
                    onChange={(e) => handleInputChange('city', e.target.value)}
                    className={`w-full px-3 py-2 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                      fieldErrors.city
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                    }`}
                  />
                  {fieldErrors.city && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.city}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Pincode <span className="text-orange-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="pincode"
                    maxLength={6}
                    placeholder="400001"
                    value={formData.pincode}
                    onChange={(e) => handleInputChange('pincode', e.target.value)}
                    className={`w-full px-3 py-2 text-xs sm:text-sm bg-white border rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                      fieldErrors.pincode
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                    }`}
                  />
                  {fieldErrors.pincode && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.pincode}</p>
                  )}
                </div>
              </div>

              <div className="pt-4 flex items-center justify-between border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="py-2.5 px-4 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>

                <button
                  type="submit"
                  disabled={stepLoading === 2}
                  className="py-2.5 px-6 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md shadow-amber-500/25 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-70"
                >
                  {stepLoading === 2 ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Saving Details...</span>
                    </>
                  ) : (
                    <>
                      <span>Next: Bank Settlement</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* ========================================================================= */}
          {/* STEP 3: BANK & SETTLEMENT DETAILS */}
          {/* ========================================================================= */}
          {currentStep === 3 && (
            <form onSubmit={handleStep3Next} className="space-y-4">
              <div className="pb-3 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">3. Bank Account & Settlement</h3>
                  <p className="text-xs text-slate-500">Commercial account for order payout settlements</p>
                </div>
                <span className="text-[11px] text-orange-600 font-bold">* Required Fields</span>
              </div>

              {/* 1. Bank Name & Account Type Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Bank Name <span className="text-orange-500">*</span>
                  </label>
                  <select
                    name="bankName"
                    value={formData.bankName}
                    onChange={(e) => handleInputChange('bankName', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 transition-all cursor-pointer shadow-2xs"
                  >
                    {INDIAN_BANKS.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Account Type <span className="text-orange-500">*</span>
                  </label>
                  <select
                    name="accountType"
                    value={formData.accountType}
                    onChange={(e) => handleInputChange('accountType', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-300 rounded-xl font-medium text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 transition-all cursor-pointer shadow-2xs"
                  >
                    <option value="CURRENT">Current Account (Business Recommended)</option>
                    <option value="SAVINGS">Savings Account (Sole Proprietor)</option>
                  </select>
                </div>
              </div>

              {/* 2. Account Holder Name */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Account Holder Name (As per Bank Records) <span className="text-orange-500">*</span>
                </label>
                <input
                  type="text"
                  name="accountHolderName"
                  placeholder="e.g. Apex Steel & Building Materials Pvt Ltd"
                  value={formData.accountHolderName}
                  onChange={(e) => handleInputChange('accountHolderName', e.target.value)}
                  className={`w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-medium text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                    fieldErrors.accountHolderName
                      ? 'border-rose-500 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                  }`}
                />
                {fieldErrors.accountHolderName && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.accountHolderName}</p>
                )}
              </div>

              {/* 3. Account Number & Confirm Account Number Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Bank Account Number <span className="text-orange-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="accountNumber"
                    maxLength={currentBankRule.maxLength}
                    placeholder="e.g. 50200012345678"
                    value={formData.accountNumber}
                    onChange={(e) => handleInputChange('accountNumber', e.target.value)}
                    className={`w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                      fieldErrors.accountNumber
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                    }`}
                  />
                  {fieldErrors.accountNumber && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.accountNumber}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Confirm Account Number <span className="text-orange-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="confirmAccountNumber"
                    maxLength={currentBankRule.maxLength}
                    placeholder="Re-enter Account Number"
                    value={formData.confirmAccountNumber}
                    onChange={(e) => handleInputChange('confirmAccountNumber', e.target.value)}
                    className={`w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                      fieldErrors.confirmAccountNumber
                        ? 'border-rose-500 focus:ring-rose-500/20'
                        : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                    }`}
                  />
                  {fieldErrors.confirmAccountNumber && (
                    <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.confirmAccountNumber}</p>
                  )}
                </div>
              </div>

              {/* 4. IFSC Code */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Bank IFSC Code (11 alphanumeric characters) <span className="text-orange-500">*</span>
                </label>
                <input
                  type="text"
                  name="ifscCode"
                  maxLength={11}
                  placeholder="e.g. HDFC0001234"
                  value={formData.ifscCode}
                  onChange={(e) => handleInputChange('ifscCode', e.target.value)}
                  className={`w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border rounded-xl font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 transition-all shadow-2xs ${
                    fieldErrors.ifscCode
                      ? 'border-rose-500 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:border-emerald-600 focus:ring-emerald-500/20'
                  }`}
                />
                {fieldErrors.ifscCode && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.ifscCode}</p>
                )}
              </div>

              <div className="pt-4 flex items-center justify-between border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="py-2.5 px-4 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>

                <button
                  type="submit"
                  disabled={stepLoading === 3}
                  className="py-2.5 px-6 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md shadow-amber-500/25 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-70"
                >
                  {stepLoading === 3 ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Saving Settlement...</span>
                    </>
                  ) : (
                    <>
                      <span>Next: Compliance & Submit</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* ========================================================================= */}
          {/* STEP 4: STATUTORY DOCUMENTS & FINAL SUBMIT */}
          {/* ========================================================================= */}
          {currentStep === 4 && (
            <div className="space-y-4">
              <div className="pb-3 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">4. Document Vault & Final Review</h3>
                  <p className="text-xs text-slate-500">Statutory identity documents and trade compliance agreement</p>
                </div>
                <span className="text-[11px] text-emerald-700 font-bold bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200">
                  Ready for Review
                </span>
              </div>

              {/* 1. Statutory Identity & Tax Compliance Overview (PAN, Aadhaar, GST) */}
              <div className="p-4 bg-gradient-to-br from-emerald-50/60 to-slate-50 border border-emerald-200/80 rounded-2xl space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    <h4 className="text-xs font-black text-slate-900 tracking-tight">
                      Statutory Tax & Identity Verification Summary
                    </h4>
                  </div>
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                    Compliance Audit Ready
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  {/* PAN Card Summary */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-2xs space-y-1">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      PAN Card Number
                    </p>
                    <p className="font-mono font-bold text-slate-900 text-sm">
                      {formData.panCardNumber || 'N/A'}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 font-semibold">
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="truncate">PAN Format Validated</span>
                    </div>
                  </div>

                  {/* Aadhaar Summary */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-2xs space-y-1">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      Aadhaar Number
                    </p>
                    <p className="font-mono font-bold text-slate-900 text-sm">
                      {formData.aadhaarNumber ? `XXXX XXXX ${formData.aadhaarNumber.slice(-4)}` : 'N/A'}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 font-semibold">
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="truncate">UIDAI Format Validated</span>
                    </div>
                  </div>

                  {/* GSTIN Summary */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-2xs space-y-1">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                      GSTIN (GST Number)
                    </p>
                    <p className="font-mono font-bold text-emerald-800 text-sm">
                      {formData.gstin || 'N/A'}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 font-semibold">
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="truncate">15-Digit GST Validated</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Document Vault Policy Notice */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-start gap-3">
                <FileText className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-bold text-slate-800">
                    Document Vault Verification
                  </p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Physical/digital document proofs are not required during registration. Following account verification, you can upload and maintain your statutory certificates anytime under <span className="font-semibold text-slate-800">Company Profile → Documents</span> in your seller dashboard.
                  </p>
                </div>
              </div>

              {/* 3. Signatory, Enterprise & Bank Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                  <p className="text-[10px] font-bold text-slate-500 uppercase">Authorized Signatory</p>
                  <p className="text-xs font-black text-slate-900">{formData.fullName}</p>
                  <p className="text-[11px] text-slate-600 truncate">{formData.email}</p>
                  <p className="text-[11px] text-slate-600 font-mono">+91 {formData.mobileNumber}</p>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                  <p className="text-[10px] font-bold text-slate-500 uppercase">Registered Enterprise</p>
                  <p className="text-xs font-black text-slate-900">{formData.companyName}</p>
                  <p className="text-[11px] text-slate-600">{formData.businessType}</p>
                  <p className="text-[11px] text-slate-600 truncate">{formData.city}, {formData.state}</p>
                </div>

                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                  <p className="text-[10px] font-bold text-slate-500 uppercase">Settlement Bank</p>
                  <p className="text-xs font-black text-slate-900">{formData.bankName}</p>
                  <p className="text-[11px] font-mono text-slate-600">
                    A/C: ••••{formData.accountNumber ? formData.accountNumber.slice(-4) : '••••'}
                  </p>
                  <p className="text-[11px] font-mono text-slate-600">IFSC: {formData.ifscCode}</p>
                </div>
              </div>

              {/* Terms Agreement Checkbox */}
              <div className="pt-2">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    name="termsAgreed"
                    checked={formData.termsAgreed}
                    onChange={(e) => {
                      setFormData((prev) => ({ ...prev, termsAgreed: e.target.checked }));
                      if (fieldErrors.termsAgreed) {
                        setFieldErrors((prev) => {
                          const next = { ...prev };
                          delete next.termsAgreed;
                          return next;
                        });
                      }
                    }}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/20 cursor-pointer"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed font-medium">
                    I agree to HinchMart's{' '}
                    <span className="text-emerald-700 font-bold hover:underline">
                      Seller Terms of Service
                    </span>
                    ,{' '}
                    <span className="text-emerald-700 font-bold hover:underline">
                      Business Verification Policy
                    </span>
                    , and GST compliance standards.
                  </span>
                </label>
                {fieldErrors.termsAgreed && (
                  <p className="mt-1 text-xs font-semibold text-rose-600">{fieldErrors.termsAgreed}</p>
                )}
              </div>

              {/* Compliance Notice */}
              <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs shadow-2xs">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <p className="text-slate-700 leading-relaxed text-[11.5px]">
                  Upon clicking submit, your trade compliance status will be set to{' '}
                  <strong className="text-emerald-800">Pending Admin Review</strong>. You can immediately access the seller portal to setup your catalog and pricing.
                </p>
              </div>

              <div className="pt-3 flex flex-col-reverse sm:flex-row items-center gap-2.5 sm:gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCurrentStep(3)}
                  className="w-full sm:w-1/3 py-3 px-4 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs sm:text-sm rounded-xl border border-slate-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={handleFinalSubmit}
                  disabled={isLoading || stepLoading === 4}
                  className="w-full sm:w-2/3 py-3 px-4 bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-md shadow-amber-500/25 hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
                >
                  {isLoading || stepLoading === 4 ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Submitting for Review...</span>
                    </>
                  ) : (
                    <>
                      <span>Submit for Verification</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* STEP 5: REGISTRATION SUCCESSFUL */}
          {/* ========================================================================= */}
          {currentStep === 5 && (
            <div className="text-center py-6 space-y-5 animate-in fade-in zoom-in-95 duration-200">
              <div className="w-20 h-20 rounded-full bg-emerald-50 border-4 border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto shadow-xl shadow-emerald-600/10">
                <CheckCircle2 className="w-12 h-12" />
              </div>

              <div>
                <h2 className="text-2xl font-black text-slate-900">Registration Successful!</h2>
                <p className="text-xs text-slate-600 mt-1.5">
                  Your seller account for <strong className="text-emerald-800">{formData.companyName}</strong> has been created.
                </p>
                <div className="inline-block mt-2 px-3 py-1 bg-emerald-50 border border-emerald-200 rounded-full text-[11px] font-bold text-emerald-800">
                  Verification Status: Pending Admin Review
                </div>
              </div>

              <div className="pt-4 max-w-sm mx-auto space-y-2.5">
                <button
                  type="button"
                  onClick={() => navigate('/pending-approval')}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm rounded-xl shadow-md shadow-emerald-600/20 hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>View Approval Status</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <p className="text-[11px] text-slate-500">
                  Seller dashboard access will unlock once approved by HinchMart administrators.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default RegisterPage;

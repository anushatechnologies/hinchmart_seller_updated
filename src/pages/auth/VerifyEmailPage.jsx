import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { MailCheck, RefreshCw, Send, LogOut } from 'lucide-react';
import { useSellerAuth } from '../../context/SellerAuthContext';
import { useUIStore } from '../../store/uiStore';
import { Button } from '../../components/common/Button';

const RESEND_COOLDOWN_SEC = 60;

/**
 * Shown when the backend refuses POST /api/auth/sync with
 * "Verify your email address or phone number before syncing your account."
 */
export function VerifyEmailPage() {
  const { user, needsVerification, sendVerificationEmail, checkVerification, logout } = useSellerAuth();
  const addToast = useUIStore((state) => state.addToast);
  const navigate = useNavigate();

  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  React.useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (!user) return <Navigate to="/login" replace />;
  if (!needsVerification) return <Navigate to="/" replace />;

  const continueAfterVerification = () => {
    const registering =
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem('hinchmart_registration_in_progress') === 'true';
    navigate(registering ? '/register' : '/', { replace: true });
  };

  const handleSend = async () => {
    setSending(true);
    try {
      await sendVerificationEmail();
      setCooldown(RESEND_COOLDOWN_SEC);
      addToast({
        title: 'Verification Link Sent',
        message: `Check the inbox (and spam folder) of ${user.email}.`,
        type: 'success',
      });
    } catch (err) {
      const tooMany = err?.code === 'auth/too-many-requests';
      addToast({
        title: 'Could Not Send Link',
        message: tooMany ? 'Too many attempts. Please wait a few minutes and try again.' : err.message,
        type: 'error',
      });
    } finally {
      setSending(false);
    }
  };

  const handleCheck = async () => {
    setChecking(true);
    try {
      const ok = await checkVerification();
      if (ok) {
        addToast({ title: 'Email Verified', message: 'Thanks! Loading your seller account…', type: 'success' });
        continueAfterVerification();
      } else {
        addToast({
          title: 'Not Verified Yet',
          message: 'Open the link in the verification email first, then click this button again.',
          type: 'warning',
        });
      }
    } catch (err) {
      addToast({ title: 'Check Failed', message: err.message, type: 'error' });
    } finally {
      setChecking(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8 text-center">
        <div className="mx-auto w-14 h-14 rounded-full bg-amber-50 flex items-center justify-center mb-4">
          <MailCheck className="w-7 h-7 text-amber-600" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Verify your email</h1>
        <p className="text-sm text-slate-600 mt-2">
          HinchMart needs a verified email before it can load your seller account.
          {user.email && (
            <>
              {' '}
              We&apos;ll send a link to <span className="font-semibold text-slate-900">{user.email}</span>.
            </>
          )}
        </p>

        <ol className="text-left text-sm text-slate-600 mt-5 space-y-1 list-decimal list-inside">
          <li>Click <span className="font-semibold">Send verification link</span>.</li>
          <li>Open the email and click the link.</li>
          <li>Come back here and click <span className="font-semibold">I&apos;ve verified my email</span>.</li>
        </ol>

        <div className="mt-6 space-y-3">
          <Button
            className="w-full"
            leftIcon={Send}
            isLoading={sending}
            disabled={cooldown > 0}
            onClick={handleSend}
          >
            {cooldown > 0 ? `Resend link in ${cooldown}s` : 'Send verification link'}
          </Button>
          <Button className="w-full" variant="secondary" leftIcon={RefreshCw} isLoading={checking} onClick={handleCheck}>
            I&apos;ve verified my email
          </Button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800 mt-2"
          >
            <LogOut className="w-4 h-4" /> Sign in with a different account
          </button>
        </div>
      </div>
    </div>
  );
}

export default VerifyEmailPage;

import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Shield, ShieldCheck, AlertCircle, Building2, ShoppingCart, Eye, EyeOff, Check, X, KeyRound, Timer, Fingerprint, Lock, ArrowLeft } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { useAuth } from '@/hooks/useAuth';
import { HelpButton } from '@/components/support/HelpButton';
import { useToast } from '@/hooks/use-toast';
import { TurnstileWidget } from './TurnstileWidget';
import { supabase } from '@/integrations/supabase/client';
import { z } from 'zod';
import './auth-landing.css';

// --- Rate Limiting Utilities ---
const LOCKOUT_TIERS = [
  { threshold: 5, durationMs: 30_000 },   // 5 failures = 30s
  { threshold: 10, durationMs: 300_000 },  // 10 failures = 5min
];

const MFA_MAX_ATTEMPTS = 5;
const MFA_LOCKOUT_MS = 60_000; // 60s
const MFA_FORCE_SIGNOUT_ATTEMPTS = 8;

const RESET_COOLDOWN_MS = 60_000; // 60s between password resets
const SIGNUP_COOLDOWN_MS = 30_000; // 30s after signup

function getLockoutDuration(failCount: number): number {
  for (let i = LOCKOUT_TIERS.length - 1; i >= 0; i--) {
    if (failCount >= LOCKOUT_TIERS[i].threshold) return LOCKOUT_TIERS[i].durationMs;
  }
  return 0;
}

function useCountdown(endTime: number | null): number {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!endTime) { setRemaining(0); return; }
    const tick = () => {
      const left = Math.max(0, endTime - Date.now());
      setRemaining(left);
      if (left <= 0) return;
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endTime]);
  return remaining;
}

// Validation schemas with security hardening
const signInSchema = z.object({
  email: z.string().trim()
    .email("Please enter a valid email address")
    .max(255, "Email must be less than 255 characters"),
  password: z.string()
    .min(1, "Password is required")
    .max(128, "Password must be less than 128 characters")
});

const signUpSchema = z.object({
  fullName: z.string().trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be less than 100 characters"),
  companyName: z.string().trim().max(100, "Company name too long").optional(),
  email: z.string().trim().email("Please enter a valid email address"),
  password: z.string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Must contain uppercase letter")
    .regex(/[a-z]/, "Must contain lowercase letter")
    .regex(/[0-9]/, "Must contain a number")
    .regex(/[^A-Za-z0-9]/, "Must contain special character"),
  roles: z.array(z.enum(['buyer', 'supplier'])).min(1, "Select at least one role")
});

// Password strength calculator
const getPasswordStrength = (password: string) => {
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[A-Z]/.test(password)) score++;
  if (/[a-z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  
  if (score <= 2) return { label: 'Weak', color: 'bg-destructive', width: '33%' };
  if (score <= 4) return { label: 'Medium', color: 'bg-yellow-500', width: '66%' };
  return { label: 'Strong', color: 'bg-green-500', width: '100%' };
};

// Password requirements checker
const checkPasswordRequirements = (password: string) => [
  { label: 'At least 8 characters', met: password.length >= 8 },
  { label: 'Uppercase letter', met: /[A-Z]/.test(password) },
  { label: 'Lowercase letter', met: /[a-z]/.test(password) },
  { label: 'Number', met: /[0-9]/.test(password) },
  { label: 'Special character', met: /[^A-Za-z0-9]/.test(password) },
];

// Check if Turnstile is enabled via environment variable
const isTurnstileEnabled = import.meta.env.VITE_TURNSTILE_ENABLED === 'true';

// Self-serve sign up is currently disabled. The signup form + handlers below are
// intentionally kept intact; flip this to `true` to re-enable the Sign Up tab,
// the tab toggle, and the "Don't have an account? Sign up" link.
const SIGNUP_ENABLED = false;

// Google SSO is currently disabled on the login page. The button and its
// handler are kept intact; flip to `true` to re-enable "Continue with Google"
// and the divider above the email form.
const GOOGLE_SIGNIN_ENABLED = false;

// Passkey sign-in is currently hidden on the login page. The handler and the
// passkey edge functions are kept intact; flip to `true` to show the
// "Sign in with a passkey" button again.
const PASSKEY_SIGNIN_ENABLED = false;

// People panel: the role photos from the tracer2c.com homepage ("For the people
// who sign off on every lot"). Pexels licence, roles only — no names or quotes.
const SLIDE_MS = 6500;
const PEOPLE = [
  {
    src: '/auth/qa-line.jpg',
    role: 'Quality',
    line: 'Every COA checked against your spec, with the source one click away.',
    alt: 'A quality technician in a hairnet and gloves inspecting product on a production line',
    pos: '62% 40%',
  },
  {
    src: '/auth/receiving.jpg',
    role: 'Receiving',
    line: 'See which lots are cleared before the pallet moves.',
    alt: 'A warehouse worker in gloves checking a delivery on a tablet',
    pos: '50% 28%',
  },
  {
    src: '/auth/reviewer-floor.jpg',
    role: 'Your reviewer',
    line: 'Make the call. TraceR2C lays out the evidence.',
    alt: 'A reviewer checking stock records on a tablet between warehouse shelves',
    pos: '55% 25%',
  },
];

const AuthPage = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<('buyer' | 'supplier')[]>(['supplier']);
  const [loading, setLoading] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState('login');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRef = useRef<{ reset: () => void } | null>(null);
  const [resetTurnstileToken, setResetTurnstileToken] = useState<string | null>(null);
  
  // 2FA inline state
  const [authStep, setAuthStep] = useState<'credentials' | 'mfa'>('credentials');
  const [mfaCode, setMfaCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaLoading, setMfaLoading] = useState(false);

  // --- Rate limiting state ---
  const [loginFailCount, setLoginFailCount] = useState(0);
  const [loginLockoutUntil, setLoginLockoutUntil] = useState<number | null>(null);
  const [mfaFailCount, setMfaFailCount] = useState(0);
  const [mfaLockoutUntil, setMfaLockoutUntil] = useState<number | null>(null);
  const [resetCooldownUntil, setResetCooldownUntil] = useState<number | null>(null);
  const [signupCooldownUntil, setSignupCooldownUntil] = useState<number | null>(null);

  const loginCooldownRemaining = useCountdown(loginLockoutUntil);
  const mfaCooldownRemaining = useCountdown(mfaLockoutUntil);
  const resetCooldownRemaining = useCountdown(resetCooldownUntil);
  const signupCooldownRemaining = useCountdown(signupCooldownUntil);

  const isLoginLocked = loginCooldownRemaining > 0;
  const isMfaLocked = mfaCooldownRemaining > 0;
  const isResetCooling = resetCooldownRemaining > 0;
  const isSignupCooling = signupCooldownRemaining > 0;
  
  const { signIn, signUp, resetPassword, accountDisabledError, clearAccountDisabledError } = useAuth();
  const { toast } = useToast();

  // Mirror the password flow's UX when a session is rejected because the
  // account is disabled (OAuth, passkey, or restored session).
  useEffect(() => {
    if (!accountDisabledError) return;
    toast({
      title: "Sign In Failed",
      description: accountDisabledError,
      variant: "destructive",
    });
    clearAccountDisabledError();
  }, [accountDisabledError, clearAccountDisabledError, toast]);

  const passwordStrength = useMemo(() => getPasswordStrength(password), [password]);
  const passwordRequirements = useMemo(() => checkPasswordRequirements(password), [password]);

  const resetTurnstile = useCallback(() => {
    setTurnstileToken(null);
    turnstileRef.current?.reset();
  }, []);

  const checkTurnstileToken = (): boolean => {
    // Skip Turnstile check if disabled
    if (!isTurnstileEnabled) {
      return true;
    }
    if (!turnstileToken) {
      toast({
        title: "Verification Required",
        description: "Please complete the security verification.",
        variant: "destructive",
      });
      return false;
    }
    return true;
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    // Check lockout
    if (isLoginLocked) {
      toast({
        title: "Too Many Attempts",
        description: `Please wait ${Math.ceil(loginCooldownRemaining / 1000)}s before trying again.`,
        variant: "destructive",
      });
      return;
    }
    
    const validation = signInSchema.safeParse({ email: email.trim(), password });
    if (!validation.success) {
      const fieldErrors: Record<string, string> = {};
      validation.error.errors.forEach(err => {
        if (err.path[0]) fieldErrors[err.path[0] as string] = err.message;
      });
      setErrors(fieldErrors);
      return;
    }
    
    // Check Turnstile token exists
    if (!checkTurnstileToken()) {
      return;
    }
    
    setLoading(true);
    
    // Pass token directly to Supabase Auth for server-side validation (undefined if disabled)
    const { error } = await signIn(email.trim(), password, isTurnstileEnabled ? turnstileToken! : undefined);
    
    if (error) {
      const newFailCount = loginFailCount + 1;
      setLoginFailCount(newFailCount);
      const lockout = getLockoutDuration(newFailCount);
      if (lockout > 0) {
        setLoginLockoutUntil(Date.now() + lockout);
      }
      toast({
        title: "Sign In Failed",
        description: error?.message || (typeof error === 'object' && Object.keys(error).length === 0 ? "Invalid email or password." : JSON.stringify(error)),
        variant: "destructive",
      });
      resetTurnstile();
      setLoading(false);
      return;
    }
    
    // Reset on success
    setLoginFailCount(0);
    setLoginLockoutUntil(null);
    
    // Check if user needs MFA verification
    const { data: factorsData } = await supabase.auth.mfa.listFactors();
    const hasVerifiedTOTP = factorsData?.totp?.some(f => f.status === 'verified');
    
    if (hasVerifiedTOTP) {
      // Show MFA input within the same card
      setAuthStep('mfa');
    }
    // If no MFA, the auth state change will redirect to dashboard
    setLoading(false);
  };

  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const passkeySupported = typeof window !== 'undefined' && !!window.PublicKeyCredential;

  const handlePasskeySignIn = async () => {
    setPasskeyLoading(true);
    try {
      const beginRes = await supabase.functions.invoke('passkey-auth-begin', {
        body: email.trim() ? { email: email.trim() } : {},
      });
      if (beginRes.error || !beginRes.data) {
        throw new Error(beginRes.error?.message || 'Failed to start passkey sign-in');
      }

      const assertion = await startAuthentication({ optionsJSON: beginRes.data });

      const finishRes = await supabase.functions.invoke('passkey-auth-finish', {
        body: { response: assertion },
      });
      if (finishRes.error || !finishRes.data?.verified || !finishRes.data?.token_hash) {
        // Non-2xx responses carry a generic FunctionsHttpError message; read the
        // actual error body so disabled-account (and other) messages surface.
        let message = 'Passkey verification failed';
        const ctx = (finishRes.error as { context?: Response } | null)?.context;
        if (ctx && typeof ctx.json === 'function') {
          try {
            const errBody = await ctx.json();
            if (errBody?.error) message = errBody.error;
          } catch { /* keep default message */ }
        }
        throw new Error(message);
      }

      const { error: verifyErr } = await supabase.auth.verifyOtp({
        token_hash: finishRes.data.token_hash,
        type: 'magiclink',
      });
      if (verifyErr) throw verifyErr;

      toast({ title: 'Signed in', description: 'Welcome back.' });
      // Auth state change handles navigation
    } catch (err: any) {
      if (err?.name === 'NotAllowedError') {
        // User cancelled; stay quiet
      } else {
        toast({
          title: 'Passkey sign-in failed',
          description: err?.message || 'Please try again or use your password.',
          variant: 'destructive',
        });
      }
    } finally {
      setPasskeyLoading(false);
    }
  };


  const handleMFAVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaError(null);

    // Check MFA lockout
    if (isMfaLocked) {
      setMfaError(`Too many attempts. Wait ${Math.ceil(mfaCooldownRemaining / 1000)}s.`);
      return;
    }

    const recordMfaFailure = async () => {
      const newCount = mfaFailCount + 1;
      setMfaFailCount(newCount);
      if (newCount >= MFA_FORCE_SIGNOUT_ATTEMPTS) {
        setMfaError('Too many failed attempts. You have been signed out.');
        await supabase.auth.signOut();
        setAuthStep('credentials');
        setMfaCode('');
        setMfaFailCount(0);
        setMfaLockoutUntil(null);
        return;
      }
      if (newCount >= MFA_MAX_ATTEMPTS) {
        setMfaLockoutUntil(Date.now() + MFA_LOCKOUT_MS);
      }
    };
    
    if (useRecoveryCode) {
      if (!mfaCode.trim()) {
        setMfaError('Please enter a recovery code');
        return;
      }
      setMfaLoading(true);
      
      const { data: { session } } = await supabase.auth.getSession();
      const response = await supabase.functions.invoke('verify-mfa-recovery-code', {
        body: { code: mfaCode.trim() },
        headers: { Authorization: `Bearer ${session?.access_token}` }
      });
      
      if (response.data?.valid) {
        setMfaFailCount(0);
        toast({ title: "Verified", description: `Recovery code accepted. ${response.data.remainingCodes} codes remaining.` });
      } else {
        await recordMfaFailure();
        setMfaError(response.data?.error || 'Invalid recovery code');
        setMfaCode('');
      }
      setMfaLoading(false);
      return;
    }
    
    // Standard TOTP verification
    if (mfaCode.length !== 6) {
      setMfaError('Please enter a valid 6-digit code');
      return;
    }
    
    setMfaLoading(true);
    
    const { data: factorsData } = await supabase.auth.mfa.listFactors();
    const factor = factorsData?.totp?.find(f => f.status === 'verified');
    
    if (!factor) {
      setMfaError('No MFA factor found');
      setMfaLoading(false);
      return;
    }
    
    const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: factor.id });
    
    if (challengeError || !challengeData) {
      setMfaError('Failed to create MFA challenge');
      setMfaLoading(false);
      return;
    }
    
    const { error } = await supabase.auth.mfa.verify({
      factorId: factor.id,
      challengeId: challengeData.id,
      code: mfaCode
    });
    
    if (error) {
      await recordMfaFailure();
      setMfaError('Invalid verification code');
      setMfaCode('');
    } else {
      setMfaFailCount(0);
      toast({ title: "Verified", description: "Login successful." });
    }
    setMfaLoading(false);
  };

  const handleCancelMFA = async () => {
    await supabase.auth.signOut();
    setAuthStep('credentials');
    setMfaCode('');
    setMfaError(null);
    setUseRecoveryCode(false);
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    
    const validation = signUpSchema.safeParse({
      fullName: fullName.trim(),
      companyName: companyName.trim() || undefined,
      email: email.trim(),
      password,
      roles: selectedRoles
    });
    
    if (!validation.success) {
      const fieldErrors: Record<string, string> = {};
      validation.error.errors.forEach(err => {
        if (err.path[0]) fieldErrors[err.path[0] as string] = err.message;
      });
      setErrors(fieldErrors);
      return;
    }
    
    // Check Turnstile token exists
    if (!checkTurnstileToken()) {
      return;
    }
    
    setLoading(true);
    
    // Pass token directly to Supabase Auth for server-side validation (undefined if disabled)
    const { error } = await signUp(email.trim(), password, fullName.trim(), selectedRoles, companyName.trim() || undefined, isTurnstileEnabled ? turnstileToken! : undefined);
    
    if (error) {
      toast({
        title: "Sign Up Failed",
        description: error.message,
        variant: "destructive",
      });
      resetTurnstile();
    } else {
      toast({
        title: "Account Created",
        description: "Please check your email to verify your account.",
      });
      setEmail('');
      setPassword('');
      setFullName('');
      setCompanyName('');
      setSelectedRoles(['supplier']);
      resetTurnstile();
      // Signup cooldown to prevent re-submission
      setSignupCooldownUntil(Date.now() + SIGNUP_COOLDOWN_MS);
    }
    setLoading(false);
  };

  const toggleRole = (role: 'buyer' | 'supplier') => {
    setSelectedRoles(prev => {
      if (prev.includes(role)) {
        return prev.filter(r => r !== role);
      } else {
        return [...prev, role];
      }
    });
    setErrors(prev => ({ ...prev, roles: '' }));
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isResetCooling) {
      toast({
        title: "Please Wait",
        description: `You can request another reset in ${Math.ceil(resetCooldownRemaining / 1000)}s.`,
        variant: "destructive",
      });
      return;
    }

    const emailValidation = z.string().trim().email().safeParse(resetEmail);
    if (!emailValidation.success) {
      toast({
        title: "Invalid Email",
        description: "Please enter a valid email address.",
        variant: "destructive",
      });
      return;
    }
    
    if (isTurnstileEnabled && !resetTurnstileToken) {
      toast({
        title: "Verification Required",
        description: "Please complete the security check.",
        variant: "destructive",
      });
      return;
    }

    setResetLoading(true);
    setResetCooldownUntil(Date.now() + RESET_COOLDOWN_MS);
    const { error } = await resetPassword(resetEmail.trim(), isTurnstileEnabled ? resetTurnstileToken! : undefined);

    if (error) {
      toast({
        title: "Reset Failed",
        description: error.message,
        variant: "destructive",
      });
      setResetTurnstileToken(null);
    } else {
      toast({
        title: "Reset Email Sent",
        description: "If an account exists with this email, you'll receive reset instructions.",
      });
      setResetEmail('');
      setResetTurnstileToken(null);
      setResetDialogOpen(false);
    }
    setResetLoading(false);
  };

  const handleGoogleSignIn = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (error) {
      toast({
        title: "Google sign-in failed",
        description: error.message,
        variant: "destructive",
      });
    }
  };


  const SITE = 'https://tracer2c.com';
  const year = new Date().getFullYear();

  // People panel: cycle through the homepage's role photos.
  const [slide, setSlide] = useState(0);
  const [slidesPaused, setSlidesPaused] = useState(false);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setSlidesPaused(true);
      return;
    }
    if (slidesPaused) return;
    const id = window.setTimeout(() => setSlide((s) => (s + 1) % PEOPLE.length), SLIDE_MS);
    return () => window.clearTimeout(id);
  }, [slide, slidesPaused]);
  const person = PEOPLE[slide];

  const fieldError = (key: string) =>
    errors[key] ? (
      <p id={`${key}-error`} className="r2l-err">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden /> {errors[key]}
      </p>
    ) : null;

  return (
    <div className={`r2l ${slidesPaused ? 'r2l-paused' : ''}`}>
      {/* ───────── Left: the people who sign off on every lot ───────── */}
      <aside className="r2l-art" aria-label="Who TraceR2C is for">
        <div className="r2l-art-in">
          {PEOPLE.map((p, i) => (
            <img
              key={p.src}
              src={p.src}
              alt={i === slide ? p.alt : ''}
              aria-hidden={i !== slide}
              className={`r2l-slide ${i === slide ? 'on' : ''}`}
              style={{ objectPosition: p.pos }}
              loading={i === 0 ? 'eager' : 'lazy'}
              decoding="async"
            />
          ))}
          <div className="r2l-art-glow" aria-hidden />

          <div className="r2l-art-top">
            <a href={SITE} aria-label="TraceR2C home">
              <img src="/brand/lockup-horizontal-color-on-dark.svg" alt="TraceR2C" width={160} height={28} />
            </a>
            <a className="r2l-glass" href={SITE} aria-label="Back to tracer2c.com">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              <span>tracer2c.com</span>
            </a>
          </div>

          <div className="r2l-art-foot">
            <span className="r2l-role" key={`role-${slide}`}>{person.role}</span>
            <h2>For the people who sign off on every lot.</h2>
            <p className="r2l-cap" aria-live="polite"><span key={`cap-${slide}`}>{person.line}</span></p>
            <div className="r2l-thumbs" role="group" aria-label="Choose a photo">
              {PEOPLE.map((p, i) => (
                <button
                  key={p.src}
                  type="button"
                  className="r2l-thumb"
                  aria-current={i === slide}
                  aria-label={`Show ${p.role}`}
                  style={{ ['--dur' as string]: `${SLIDE_MS}ms` }}
                  onClick={() => { setSlide(i); setSlidesPaused(true); }}
                >
                  <img src={p.src} alt="" style={{ objectPosition: p.pos }} />
                  <span>{p.role}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* ───────── Right: sign in ───────── */}
      <main className="r2l-pane">
        <div className="r2l-pane-top">
          {!SIGNUP_ENABLED && (
            <span>New to TraceR2C? <a className="r2l-link" href={`${SITE}/demo/`}>Book a demo</a></span>
          )}
        </div>

        <div className="r2l-sheet">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsContent value="login" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
              {authStep === 'credentials' ? (
                <div key="creds" className="r2l-in">
                  <span className="r2l-new"><b><Lock className="h-3 w-3" aria-hidden /> Secure</b>Invite-only workspace</span>
                  <h1>Sign in to TraceR2C</h1>
                  <p className="r2l-sheet-sub">
                    {SIGNUP_ENABLED ? (
                      <>Use your work email.{' '}
                        <button type="button" className="r2l-link" onClick={() => setActiveTab('signup')}>Create an account</button>
                      </>
                    ) : 'Use the work email your team invited.'}
                  </p>

                  <form onSubmit={handleSignIn} className="r2l-stack" noValidate>
                    {GOOGLE_SIGNIN_ENABLED && (
                      <>
                        <button type="button" onClick={handleGoogleSignIn} disabled={loading} className="r2l-btn r2l-btn-line r2l-btn-block">
                          <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
                            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z"/>
                            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16 19 13 24 13c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
                            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.5-5.2l-6.2-5.2C29.2 35 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
                            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.3 5.6l6.2 5.2C40.9 35.5 44 30.2 44 24c0-1.2-.1-2.3-.4-3.5z"/>
                          </svg>
                          Continue with Google
                        </button>
                        <div className="r2l-or">or</div>
                      </>
                    )}

                    <div className="r2l-fld">
                      <label htmlFor="email">Work email</label>
                      <input
                        id="email"
                        type="email"
                        autoComplete="username"
                        inputMode="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setErrors(prev => ({ ...prev, email: '' })); }}
                        placeholder="you@company.com"
                        className={`r2l-input ${errors.email ? 'invalid' : ''}`}
                        aria-invalid={!!errors.email}
                        aria-describedby={errors.email ? 'email-error' : undefined}
                        disabled={loading}
                        maxLength={255}
                      />
                      {fieldError('email')}
                    </div>

                    <div className="r2l-fld">
                      <div className="r2l-row-between">
                        <label htmlFor="password" className="r2l-label">Password</label>
                        <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
                          <DialogTrigger asChild>
                            <button type="button" className="r2l-link r2l-forgot">Forgot password?</button>
                          </DialogTrigger>
                          <DialogContent className="r2l-dialog sm:max-w-md">
                            <DialogHeader>
                              <DialogTitle>Reset your password</DialogTitle>
                              <DialogDescription>
                                Enter your work email and we'll send you a link to set a new password.
                              </DialogDescription>
                            </DialogHeader>
                            <form onSubmit={handleForgotPassword} className="r2l-stack" style={{ marginTop: 6 }}>
                              <div className="r2l-fld">
                                <label htmlFor="resetEmail">Work email</label>
                                <input
                                  id="resetEmail"
                                  type="email"
                                  autoComplete="email"
                                  value={resetEmail}
                                  onChange={(e) => setResetEmail(e.target.value)}
                                  placeholder="you@company.com"
                                  className="r2l-input"
                                  maxLength={255}
                                  required
                                />
                              </div>
                              {isTurnstileEnabled && (
                                <div className="r2l-turnstile">
                                  <TurnstileWidget
                                    siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
                                    theme="light"
                                    onSuccess={(token) => setResetTurnstileToken(token)}
                                    onExpire={() => setResetTurnstileToken(null)}
                                    onError={() => setResetTurnstileToken(null)}
                                  />
                                </div>
                              )}
                              <div className="r2l-dialog-actions">
                                <button type="button" className="r2l-btn r2l-btn-line" onClick={() => setResetDialogOpen(false)}>
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  className="r2l-btn r2l-btn-ink"
                                  disabled={resetLoading || isResetCooling || (isTurnstileEnabled && !resetTurnstileToken)}
                                >
                                  {isResetCooling ? `Wait ${Math.ceil(resetCooldownRemaining / 1000)}s` : resetLoading ? 'Sending…' : 'Send reset link'}
                                </button>
                              </div>
                            </form>
                          </DialogContent>
                        </Dialog>
                      </div>
                      <div className="r2l-input-wrap">
                        <input
                          id="password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => { setPassword(e.target.value); setErrors(prev => ({ ...prev, password: '' })); }}
                          placeholder="Your password"
                          className={`r2l-input ${errors.password ? 'invalid' : ''}`}
                          aria-invalid={!!errors.password}
                          aria-describedby={errors.password ? 'password-error' : undefined}
                          disabled={loading}
                          maxLength={128}
                        />
                        <button
                          type="button"
                          className="r2l-eye"
                          onClick={() => setShowPassword(!showPassword)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {fieldError('password')}
                    </div>

                    {isTurnstileEnabled && (
                      <div className="r2l-turnstile">
                        <TurnstileWidget
                          ref={turnstileRef}
                          siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY || ''}
                          theme="light"
                          onSuccess={(token) => setTurnstileToken(token)}
                          onExpire={() => setTurnstileToken(null)}
                          onError={() => setTurnstileToken(null)}
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      className="r2l-btn r2l-btn-ink r2l-btn-block"
                      disabled={loading || isLoginLocked || (isTurnstileEnabled && !turnstileToken)}
                    >
                      {isLoginLocked
                        ? `Locked (${Math.ceil(loginCooldownRemaining / 1000)}s)`
                        : loading ? 'Signing in…' : <>Sign in <span className="arr" aria-hidden>→</span></>}
                    </button>
                    {isLoginLocked && (
                      <p className="r2l-err" style={{ justifyContent: 'center' }} role="status">
                        <Timer className="h-3.5 w-3.5" aria-hidden /> Too many failed attempts. Please wait.
                      </p>
                    )}

                    {PASSKEY_SIGNIN_ENABLED && passkeySupported && (
                      <button
                        type="button"
                        onClick={handlePasskeySignIn}
                        disabled={passkeyLoading || loading}
                        className="r2l-btn r2l-btn-line r2l-btn-block"
                      >
                        <Fingerprint className="h-4 w-4" aria-hidden />
                        {passkeyLoading ? 'Waiting for passkey…' : 'Sign in with a passkey'}
                      </button>
                    )}

                    <p className="r2l-consent">
                      By continuing, you agree to TraceR2C's <a href="/terms">Terms</a> and{' '}
                      <a href="/privacy">Privacy Policy</a>, and to receive periodic emails with updates.
                    </p>
                  </form>
                </div>
              ) : (
                <div key="mfa" className="r2l-in">
                  <span className="r2l-new"><b><Shield className="h-3 w-3" aria-hidden /> Step 2 of 2</b>Two-factor check</span>
                  <div className="r2l-mfa-ico" aria-hidden>
                    {useRecoveryCode ? <KeyRound className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
                  </div>
                  <h1 style={{ marginTop: 16 }}>{useRecoveryCode ? 'Use a recovery code' : 'Confirm it’s you'}</h1>
                  <p className="r2l-sheet-sub">
                    {useRecoveryCode
                      ? 'Enter one of the recovery codes you saved when you set up two-factor.'
                      : 'Enter the 6-digit code from your authenticator app.'}
                  </p>

                  <form onSubmit={handleMFAVerify} className="r2l-stack">
                    {mfaError && (
                      <div className="r2l-alert" role="alert">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <span>{mfaError}</span>
                      </div>
                    )}

                    <div className="r2l-fld">
                      <label htmlFor="mfaCode">{useRecoveryCode ? 'Recovery code' : 'Authentication code'}</label>
                      <input
                        id="mfaCode"
                        type="text"
                        autoComplete="one-time-code"
                        inputMode={useRecoveryCode ? 'text' : 'numeric'}
                        pattern={useRecoveryCode ? undefined : '[0-9]*'}
                        maxLength={useRecoveryCode ? 20 : 6}
                        value={mfaCode}
                        onChange={(e) => setMfaCode(
                          useRecoveryCode
                            ? e.target.value.toUpperCase()
                            : e.target.value.replace(/\D/g, '')
                        )}
                        placeholder={useRecoveryCode ? 'XXXX-XXXX' : '000000'}
                        className={`r2l-input r2l-code ${useRecoveryCode ? 'recovery' : ''}`}
                        autoFocus
                        disabled={mfaLoading}
                      />
                    </div>

                    <button
                      type="submit"
                      className="r2l-btn r2l-btn-ink r2l-btn-block"
                      disabled={mfaLoading || isMfaLocked || (useRecoveryCode ? !mfaCode.trim() : mfaCode.length !== 6)}
                    >
                      {isMfaLocked
                        ? `Locked (${Math.ceil(mfaCooldownRemaining / 1000)}s)`
                        : mfaLoading ? 'Verifying…' : <>Verify <span className="arr" aria-hidden>→</span></>}
                    </button>

                    <button
                      type="button"
                      className="r2l-btn r2l-btn-line r2l-btn-block"
                      onClick={() => {
                        setUseRecoveryCode(!useRecoveryCode);
                        setMfaCode('');
                        setMfaError(null);
                      }}
                    >
                      <KeyRound className="h-4 w-4" aria-hidden />
                      {useRecoveryCode ? 'Use authenticator app' : 'Lost access? Use a recovery code'}
                    </button>

                    <button type="button" className="r2l-btn r2l-btn-ghost r2l-btn-block" onClick={handleCancelMFA}>
                      Cancel and sign out
                    </button>
                  </form>
                </div>
              )}
            </TabsContent>

            {SIGNUP_ENABLED && (
              <TabsContent value="signup" className="mt-0 focus-visible:ring-0 focus-visible:ring-offset-0">
                <div key="signup" className="r2l-in">
                  <h1>Create an account</h1>
                  <p className="r2l-sheet-sub">
                    Already have one?{' '}
                    <button type="button" className="r2l-link" onClick={() => setActiveTab('login')}>Sign in</button>
                  </p>

                  <form onSubmit={handleSignUp} className="r2l-stack" noValidate>
                    <div className="r2l-fld">
                      <label htmlFor="fullName">Full name</label>
                      <input
                        id="fullName"
                        type="text"
                        autoComplete="name"
                        value={fullName}
                        onChange={(e) => { setFullName(e.target.value); setErrors(prev => ({ ...prev, fullName: '' })); }}
                        className={`r2l-input ${errors.fullName ? 'invalid' : ''}`}
                        aria-invalid={!!errors.fullName}
                        disabled={loading}
                        maxLength={100}
                      />
                      {fieldError('fullName')}
                    </div>

                    <div className="r2l-fld">
                      <label htmlFor="companyName">Company name <em>(optional)</em></label>
                      <input
                        id="companyName"
                        type="text"
                        autoComplete="organization"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        className="r2l-input"
                        disabled={loading}
                        maxLength={100}
                      />
                    </div>

                    <div className="r2l-fld">
                      <label htmlFor="signupEmail">Work email</label>
                      <input
                        id="signupEmail"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setErrors(prev => ({ ...prev, email: '' })); }}
                        placeholder="you@company.com"
                        className={`r2l-input ${errors.email ? 'invalid' : ''}`}
                        aria-invalid={!!errors.email}
                        disabled={loading}
                      />
                      {fieldError('email')}
                    </div>

                    <div className="r2l-fld">
                      <label htmlFor="signupPassword">Password</label>
                      <div className="r2l-input-wrap">
                        <input
                          id="signupPassword"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => { setPassword(e.target.value); setErrors(prev => ({ ...prev, password: '' })); }}
                          className={`r2l-input ${errors.password ? 'invalid' : ''}`}
                          aria-invalid={!!errors.password}
                          disabled={loading}
                        />
                        <button
                          type="button"
                          className="r2l-eye"
                          onClick={() => setShowPassword(!showPassword)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                      {password && (
                        <>
                          <div className="r2l-row-between">
                            <div className="r2l-strength" style={{ flex: 1 }}>
                              <i
                                style={{
                                  width: passwordStrength.width,
                                  background: passwordStrength.label === 'Weak' ? 'var(--red)' : passwordStrength.label === 'Medium' ? 'var(--amber)' : 'var(--green)',
                                }}
                              />
                            </div>
                            <span className="r2l-mono" style={{ color: 'var(--muted)' }}>{passwordStrength.label}</span>
                          </div>
                          <div className="r2l-reqs">
                            {passwordRequirements.map((req) => (
                              <span key={req.label} className={req.met ? 'met' : ''}>
                                {req.met ? <Check className="h-3 w-3" aria-hidden /> : <X className="h-3 w-3" aria-hidden />}
                                {req.label}
                              </span>
                            ))}
                          </div>
                        </>
                      )}
                      {fieldError('password')}
                    </div>

                    <div className="r2l-fld">
                      <span className="r2l-label">Your role</span>
                      <div className="r2l-tiles">
                        <button type="button" className="r2l-tile" aria-pressed={selectedRoles.includes('buyer')} onClick={() => toggleRole('buyer')} disabled={loading}>
                          <ShoppingCart className="h-4 w-4" aria-hidden />
                          <b>Buyer</b>
                          <small>Request documents</small>
                        </button>
                        <button type="button" className="r2l-tile" aria-pressed={selectedRoles.includes('supplier')} onClick={() => toggleRole('supplier')} disabled={loading}>
                          <Building2 className="h-4 w-4" aria-hidden />
                          <b>Supplier</b>
                          <small>Provide documents</small>
                        </button>
                      </div>
                      {fieldError('roles')}
                    </div>

                    {isTurnstileEnabled && (
                      <div className="r2l-turnstile">
                        <TurnstileWidget
                          ref={turnstileRef}
                          siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY || ''}
                          theme="light"
                          onSuccess={(token) => setTurnstileToken(token)}
                          onExpire={() => setTurnstileToken(null)}
                          onError={() => setTurnstileToken(null)}
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      className="r2l-btn r2l-btn-ink r2l-btn-block"
                      disabled={loading || isSignupCooling || selectedRoles.length === 0 || (isTurnstileEnabled && !turnstileToken)}
                    >
                      {isSignupCooling
                        ? `Please wait (${Math.ceil(signupCooldownRemaining / 1000)}s)`
                        : loading ? 'Creating account…' : <>Create account <span className="arr" aria-hidden>→</span></>}
                    </button>
                  </form>
                </div>
              </TabsContent>
            )}
          </Tabs>

        </div>

        <footer className="r2l-foot">
          <span className="r2l-foot-copy">© {year} TraceR2C</span>
          <nav aria-label="Legal">
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href={`${SITE}/security/`}>Security</a>
            {!SIGNUP_ENABLED && <a className="r2l-foot-demo" href={`${SITE}/demo/`}>Book a demo</a>}
          </nav>
        </footer>
      </main>

      {/* Floating help button for signed-out visitors, in the site's ink */}
      <HelpButton
        source="login_page"
        className="bg-[#0c1f1c] hover:bg-[#087765] text-white ring-1 ring-black/5 shadow-[0_14px_34px_-10px_rgba(12,31,28,0.6)]"
        user={{
          email: email || undefined,
          name: fullName || undefined,
          userType: 'guest',
        }}
      />
    </div>
  );
};

export default AuthPage;

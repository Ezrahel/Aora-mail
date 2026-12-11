"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api/client";
import { ApiClientError } from "@/lib/api/errors";
import { useAuth } from "@/lib/auth/auth-context";

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
      <VerifyEmailContent />
    </Suspense>
  );
}

/** Only same-site paths, so a crafted link cannot send people elsewhere after sign-in. */
function safeNext(value: string | null): string {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/onboarding";
}

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  // Links emailed before confirmation codes existed still work.
  return searchParams.get("token") ? <LegacyLinkVerification token={searchParams.get("token")!} /> : <CodeVerification />;
}

function CodeVerification() {
  const { setSession } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(() => Number(searchParams.get("wait") ?? 0) || 0);
  const emailFromLink = Boolean(searchParams.get("email"));
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (emailFromLink) codeRef.current?.focus();
  }, [emailFromLink]);

  async function verify(value: string) {
    if (!/^\d{6}$/.test(value)) { setError("Enter the 6-digit code from the email."); return; }
    if (!email) { setError("Enter the email address you signed up with."); return; }
    setVerifying(true);
    setError(null);
    try {
      const res = await api.verifyCode(email, value);
      setSession(res.data);
      toast.success(res.message ?? "Email confirmed");
      router.push(next);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "We couldn't check the code. Please try again.");
      if (err instanceof ApiClientError && err.code === "VERIFICATION_CODE_EXPIRED") setCode("");
    } finally {
      setVerifying(false);
    }
  }

  async function resend() {
    if (!email) { setError("Enter the email address you signed up with."); return; }
    setResending(true);
    setError(null);
    try {
      const res = await api.resendCode(email);
      setCooldown(res.data.retryAfterSeconds || 60);
      setCode("");
      toast.success("A new code is on its way. Check your inbox and spam folder.");
      codeRef.current?.focus();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "We couldn't send a new code. Please try again.");
    } finally {
      setResending(false);
    }
  }

  function onCodeChange(raw: string) {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    setError(null);
    // Pasting or typing the last digit submits straight away.
    if (digits.length === 6 && !verifying) void verify(digits);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void verify(code);
  }

  return (
    <>
      <h1 className="text-xl font-semibold text-ink">Confirm your email</h1>
      <p className="mt-1 text-sm text-muted">
        {emailFromLink
          ? <>We sent a 6-digit code to <span className="font-medium text-ink">{email}</span>. Enter it below to finish creating your account.</>
          : "Enter the email you signed up with and the 6-digit code we sent you."}
      </p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        {emailFromLink ? null : (
          <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        )}
        <Input
          ref={codeRef}
          label="Confirmation code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          placeholder="••••••"
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          error={error ?? undefined}
          hint="The code expires 15 minutes after it was sent."
          className="text-center font-mono text-xl tracking-[0.5em]"
        />
        <Button type="submit" variant="accent" className="w-full" loading={verifying} disabled={code.length !== 6}>
          Confirm and continue
        </Button>
      </form>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
        <span>Didn&apos;t get it? Check spam, or</span>
        <Button variant="ghost" size="sm" loading={resending} disabled={cooldown > 0} onClick={() => void resend()}>
          {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
        </Button>
      </div>
      <p className="mt-6 text-center text-sm text-muted">
        Wrong address?{" "}
        <Link href="/register" className="font-medium text-ink hover:underline">Start again</Link>
      </p>
    </>
  );
}

function LegacyLinkVerification({ token }: { token: string }) {
  const { refresh } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function verify() {
    setLoading(true);
    try {
      const res = await api.verifyEmail(token);
      await refresh();
      toast.success(res.message ?? "Email verified");
      router.push("/login?next=/dashboard");
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : "Verification failed. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h1 className="text-xl font-semibold text-ink">Verify your email</h1>
      <p className="mt-1 text-sm text-muted">Confirm this address to secure your account.</p>
      <Button variant="accent" className="mt-6 w-full" loading={loading} onClick={() => void verify()}>
        Confirm email
      </Button>
    </>
  );
}

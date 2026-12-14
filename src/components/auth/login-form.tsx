"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { signIn } from "next-auth/react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Clock, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormRow } from "@/components/shared/form-row";
import { PasswordInput } from "@/components/shared/password-input";
import { loginSchema, type LoginInput } from "@/lib/validations/auth";

const ERRORS: Record<string, string> = {
  invalid_credentials: "Incorrect email or password.",
  account_locked: "Too many failed attempts. Your account is locked for 15 minutes.",
  account_inactive: "Your account is inactive. Contact your administrator.",
};

const NOTICES: Record<string, string> = {
  session: "Your session has ended. Please sign in again.",
  "signed-out": "You have been signed out.",
  "password-changed": "Password updated. Sign in with your new password.",
  "password-reset": "Your password has been reset. You can sign in now.",
  "google-pending": "Thanks. Your request was sent to an administrator. You can sign in with Google once they approve you.",
  "google-rejected": "Your access request was declined. Please contact your administrator.",
  "google-domain": "That Google account is not from an allowed company domain. Use your work account.",
  "google-inactive": "Your account is inactive. Contact your administrator.",
  "google-unverified": "Google could not confirm that email address. Try another account.",
};

export function LoginForm({ callbackUrl, reason, googleEnabled = false }: { callbackUrl: string; reason?: string; googleEnabled?: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const form = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const { register, handleSubmit, formState } = form;

  async function onSubmit(values: LoginInput) {
    setError(null);
    const res = await signIn("credentials", { ...values, redirect: false });
    if (!res || res.error) {
      setError(ERRORS[res?.code ?? ""] ?? ERRORS.invalid_credentials);
      return;
    }
    router.replace(callbackUrl);
    router.refresh();
  }

  const notice = reason ? NOTICES[reason] : undefined;
  const blocked = reason === "google-rejected" || reason === "google-domain" || reason === "google-inactive" || reason === "google-unverified";
  const failed = reason === "AccessDenied" || reason === "OAuthCallbackError" || reason === "Configuration";

  async function withGoogle() {
    setGoogleBusy(true);
    await signIn("google", { callbackUrl });
  }

  if (reason === "google-pending") {
    return (
      <div className="space-y-6 text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-amber-100 text-amber-700">
          <Clock className="size-7" />
        </span>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">Waiting for admin approval</h1>
          <p className="text-sm text-muted-foreground">
            Your Google sign-in worked, but your account is not active yet. An administrator or project manager has been told and will review your request.
          </p>
          <p className="text-sm text-muted-foreground">Until then you can&apos;t see anything in WorkHub. Try signing in again after you hear from them.</p>
        </div>
        <Button variant="outline" className="h-10 w-full" onClick={() => router.replace("/login")}>
          Back to sign in
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
        <p className="text-sm text-muted-foreground">Sign in to your Inbounderz WorkHub account.</p>
      </div>

      {notice && !error ? (
        <div className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${blocked ? "border-red-200 bg-red-50 text-red-700" : "border-sky-200 bg-sky-50 text-sky-800"}`}>
          <Info className="mt-0.5 size-4 shrink-0" /> {notice}
        </div>
      ) : null}
      {failed && !error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" /> Google sign-in did not work. Please try again.
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
        </div>
      ) : null}

      <form method="post" onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <FormRow label="Work email" htmlFor="email" error={formState.errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" placeholder="you@inbounderz.com" className="h-10" autoFocus aria-invalid={!!formState.errors.email} {...register("email")} />
        </FormRow>
        <FormRow label="Password" htmlFor="password" error={formState.errors.password?.message}>
          <PasswordInput id="password" autoComplete="current-password" placeholder="••••••••" aria-invalid={!!formState.errors.password} {...register("password")} />
        </FormRow>
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-sm font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="h-10 w-full" disabled={formState.isSubmitting}>
          {formState.isSubmitting ? <Spinner /> : null}
          Sign in
        </Button>
      </form>
      {googleEnabled ? (
        <>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <Button type="button" variant="outline" className="h-10 w-full" onClick={withGoogle} disabled={googleBusy}>
            {googleBusy ? <Spinner /> : <GoogleMark />}
            Continue with Google
          </Button>
          <p className="text-center text-xs text-muted-foreground">New here? Sign in with Google and an administrator will approve you before you can see anything.</p>
        </>
      ) : (
        <p className="text-center text-xs text-muted-foreground">Accounts are created by your administrator. There is no public sign-up.</p>
      )}
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.63h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.27-2.09 3.57-5.17 3.57-8.8z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.29 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.29a12 12 0 0 0 0 10.78l4-3.1z" />
      <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.94 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.86 8.88 4.75 12 4.75z" />
    </svg>
  );
}

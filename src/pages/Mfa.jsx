import React, { useEffect, useState } from "react";
import { db } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Lock, Mail } from "lucide-react";
import AuthProviderButtons from "@/components/AuthProviderButtons";
import MfaFlow from "@/components/MfaFlow";
import MfaManage from "@/components/MfaManage";
import { MfaHeader, MfaNotice, MfaScreen, useAppInfo } from "@/components/MfaParts";
import { finishSignIn, getMfaReturnTo, mfaSession, resumeMfa, signInToManageMfa, signInWithProvider } from "@/lib/authMfaFlow";
import { safeReturnPath, safeReturnTo } from "@/lib/authReturnTo";

// /mfa: finishes an enabled OIDC sign-in that needs a second step, and opened directly it is the
// two-factor authentication settings page.
export default function Mfa() {
  const [returnTo, setReturnTo] = useState(() => getMfaReturnTo() || safeReturnTo());
  const [challenge, setChallenge] = useState(null);
  const [managing, setManaging] = useState(null);
  const [resuming, setResuming] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    resumeMfa()
      .then(async (result) => {
        // A remembered device signs in straight away; otherwise continue the second step here.
        if (result?.authenticated || result?.access_token) {
          return finishSignIn(result.access_token, returnTo);
        }
        if (result) {
          if (result.return_to) setReturnTo(safeReturnPath(result.return_to));
          setChallenge(result);
        } else {
          // A provider sign-in can return directly to /mfa after establishing the session.
          const user = await db.auth.me();
          if (user) setManaging(mfaSession({}));
        }
        setResuming(false);
      })
      .catch((err) => { setError(err); setResuming(false); });
  }, [returnTo]);

  if (resuming) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  return (
    <MfaScreen>
      {managing ? <MfaManage session={managing} returnTo={returnTo} />
        : challenge ? <MfaFlow challenge={challenge} returnTo={returnTo} onManage={setManaging} />
        : <ConfirmIdentity returnTo={returnTo} onChallenge={setChallenge} onAuthenticated={setManaging} initialError={error} />}
    </MfaScreen>
  );
}

// Changing two-factor settings starts with a fresh sign-in, then a code from an enrolled method.
function ConfirmIdentity({ returnTo, onChallenge, onAuthenticated, initialError }) {
  const info = useAppInfo();
  const options = info || null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [providerLoading, setProviderLoading] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await signInToManageMfa(email, password);
      if (result?.user) {
        onAuthenticated(mfaSession(result));
      } else {
        onChallenge(result);
      }
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  const withProvider = (provider) => {
    setError(null);
    setProviderLoading(provider);
    signInWithProvider(provider, returnTo, { manage: true }).catch((err) => {
      setError(err);
      setProviderLoading(null);
    });
  };

  return (
    <>
      <MfaHeader title={info && `Welcome to ${info.app_name || "the app"}`} description="Sign in to continue" />
      <MfaNotice error={error} />
      {!options && !error && <Loader2 className="mx-auto w-6 h-6 animate-spin text-muted-foreground" />}
      {options && (
        <div className="space-y-4">
          <AuthProviderButtons
            options={options}
            onSelect={withProvider}
            loadingProvider={providerLoading}
            showDivider={false}
          />
          {options.enable_username_password !== false && (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="mfa-email">Email</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                  <Input id="mfa-email" type="email" autoComplete="email" placeholder="you@example.com" value={email}
                    onChange={(e) => setEmail(e.target.value)} className="pl-10 h-12" required />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="mfa-password">Password</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                  <Input id="mfa-password" type="password" autoComplete="current-password" placeholder="••••••••" value={password}
                    onChange={(e) => setPassword(e.target.value)} className="pl-10 h-12" required />
                </div>
              </div>
              <Button type="submit" className="w-full h-12 font-medium" disabled={busy}>
                {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Continue
              </Button>
            </form>
          )}
        </div>
      )}
    </>
  );
}

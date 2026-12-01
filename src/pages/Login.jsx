import { db } from '@/api/client';
import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogIn, Mail, Lock, Loader2 } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";
import AuthProviderButtons from "@/components/AuthProviderButtons";
import useAuthOptions from "@/hooks/useAuthOptions";
import { safeReturnTo } from "@/lib/authReturnTo";
import { saveMfaChallenge } from "@/lib/authMfaFlow";

export default function Login() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [providerLoading, setProviderLoading] = useState(null);
  const [firstAdminSetupRequired, setFirstAdminSetupRequired] = useState(false);
  const { options: authOptions, error: authOptionsError, retry: retryAuthOptions } = useAuthOptions();
  // Post-login destination. Same-origin paths only.
  const returnTo = safeReturnTo();

  useEffect(() => {
    db.auth.firstAdminSetupStatus()
      .then(({ required }) => setFirstAdminSetupRequired(required))
      .catch(() => setFirstAdminSetupRequired(false));
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const result = await db.auth.loginViaEmailPassword(email, password);
      if (result?.mfa_required) {
        saveMfaChallenge(result.challenge, returnTo);
        navigate("/mfa", { replace: true });
        return;
      }
      window.location.assign(returnTo);
    } catch (err) {
      setError(err.message || "Invalid email or password");
    } finally {
      setLoading(false);
    }
  };

  const handleProvider = async (provider) => {
    setError("");
    setProviderLoading(provider);
    try {
      await db.auth.loginWithProvider(provider, returnTo);
    } catch (err) {
      setError(err.message || "This sign-in method is unavailable");
      setProviderLoading(null);
    }
  };

  return (
    <AuthLayout
      icon={LogIn}
      title="Welcome back"
      subtitle="Log in to your account"
      footer={
        firstAdminSetupRequired
          ? <Link to="/setup" className="text-primary hover:underline">Configurar primeira conta de administrador</Link>
          : <span className="text-muted-foreground">Acesso restrito — peça um convite ao administrador.</span>
      }
    >
      {authOptionsError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
          <span>{authOptionsError} Os métodos por provedor podem estar indisponíveis.</span>
          <button type="button" onClick={retryAuthOptions} className="font-medium underline">Tentar novamente</button>
        </div>
      )}

      <AuthProviderButtons
        options={authOptions}
        onSelect={handleProvider}
        loadingProvider={providerLoading}
      />

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
            <Input
              id="email"
              type="email"
              autoComplete="email"
              autoFocus
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="pl-10 h-12"
              required
            />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pl-10 h-12"
              required
            />
          </div>
        </div>
        <Button type="submit" className="w-full h-12 font-medium" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Logging in...
            </>
          ) : (
            "Log in"
          )}
        </Button>
      </form>
    </AuthLayout>
  );
}

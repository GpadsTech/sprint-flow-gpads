import React from "react";
import { Loader2 } from "lucide-react";

import GoogleIcon from "@/components/GoogleIcon";
import { Button } from "@/components/ui/button";
import { enabledOidcProviders } from "@/lib/authOptions";

export default function AuthProviderButtons({
  options,
  onSelect,
  loadingProvider = null,
  showDivider = true,
}) {
  const providers = enabledOidcProviders(options);
  if (providers.length === 0) return null;

  return (
    <>
      <div className={`space-y-3 ${showDivider ? "mb-6" : ""}`}>
        {providers.map((provider) => (
          <Button
            key={provider.id}
            type="button"
            variant="outline"
            className="w-full h-12 text-sm font-medium"
            onClick={() => onSelect(provider.id)}
            disabled={Boolean(loadingProvider)}
          >
            {provider.id === "google" && <GoogleIcon className="w-5 h-5 mr-2" />}
            Continue with {provider.name}
            {loadingProvider === provider.id && <Loader2 className="w-4 h-4 ml-2 animate-spin" />}
          </Button>
        ))}
      </div>

      {showDivider && (
        <div className="relative mb-6">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-border" />
          </div>
          <div className="relative flex justify-center text-xs uppercase">
            <span className="bg-card px-3 text-muted-foreground">or</span>
          </div>
        </div>
      )}
    </>
  );
}

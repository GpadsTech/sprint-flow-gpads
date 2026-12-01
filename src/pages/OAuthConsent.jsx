import React from "react";
import { ShieldCheck } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";

// Dormant compatibility page. The independent API does not expose an OAuth consent endpoint,
// so the route is intentionally not registered and no consent flow is simulated here.
export default function OAuthConsent() {
  return (
    <AuthLayout
      icon={ShieldCheck}
      title="Authorize access"
      subtitle="OAuth consent is unavailable for this application"
    >
      <p className="text-sm text-foreground text-center">
        This application does not provide an OAuth consent service. Reconnect from the client that
        requested access.
      </p>
    </AuthLayout>
  );
}

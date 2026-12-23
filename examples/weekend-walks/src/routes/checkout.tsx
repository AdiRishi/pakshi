import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { preferredLocale } from "../locale";
import { readPurchases } from "../purchase-log";

export const Route = createFileRoute("/checkout")({
  head: () => ({ meta: [{ name: "robots", content: "noindex" }] }),
  component: ReturnFromPayment,
});

/** The payment page returns here, so only this browser knows which language the buyer used. */
function ReturnFromPayment() {
  const navigate = useNavigate();
  useEffect(() => {
    const locale = readPurchases().at(-1)?.locale ?? preferredLocale();
    navigate({ to: "/$locale/checkout", params: { locale }, replace: true }).catch(reportError);
  }, [navigate]);
  return <main className="bg-foam min-h-svh" />;
}

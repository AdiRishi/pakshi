import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { preferredLocale } from "../locale";
import { keepOrderKey } from "../order-key";
import { readPurchases } from "../purchase-log";

export const Route = createFileRoute("/order")({
  head: () => ({
    meta: [
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: OpenPrivateLink,
});

/** Moves the key out of the address before the order opens, so it can't be copied or logged. */
function OpenPrivateLink() {
  const navigate = useNavigate();
  useEffect(() => {
    keepOrderKey(window.location.hash);
    const locale = readPurchases().at(-1)?.locale ?? preferredLocale();
    navigate({ to: "/$locale/order", params: { locale }, hash: "", replace: true }).catch(
      reportError,
    );
  }, [navigate]);
  return <main className="bg-foam min-h-svh" />;
}

import type { PaymentRequest } from "@pakshi/payment-service";
import type { PaymentWebhook } from "@pakshi/payments-runtime";
import { env } from "cloudflare:workers";

import * as TestPayments from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      OTHER: D1Database;
    }
  }
}

export const config = {
  db: env.DB,
  merchant: "Weekend Walks",
  origin: "https://pay.example",
  siteOrigin: "https://walks.example",
  basePath: "/projects/walks/staff/",
} satisfies TestPayments.TestPaymentsOptions;

export const audio = {
  checkoutId: "17f89f06-d00a-40d6-b3d9-25072b5a2cf4",
  title: "Harbour Loop",
  amount: 825,
  currency: "GBP",
  presentation: "hosted",
  returnUrl: "https://walks.example/account/purchases?locale=en",
  createdAt: 1_770_000_000_000,
  expiresAt: 1_770_002_100_000,
} satisfies PaymentRequest;

export function confirm(url: string, decision: "pay" | "cancel") {
  return new Request(url, {
    method: "POST",
    headers: { Origin: new URL(url).origin },
    body: new URLSearchParams({ decision }),
  });
}

export async function setup(options?: Partial<TestPayments.TestPaymentsOptions>) {
  const test = TestPayments.makeTestPayments({ ...config, ...options });
  await test.initialize();
  const events: PaymentWebhook[] = [];
  async function notify(event: PaymentWebhook) {
    events.push(event);
    return true;
  }
  async function open(request: PaymentRequest = audio) {
    const session = await test.provider.start(request);
    if (session.status !== "open" || session.action.kind !== "hosted") {
      throw new Error("Expected an open hosted checkout");
    }
    return { session, url: session.action.url };
  }
  return { ...test, events, notify, open };
}

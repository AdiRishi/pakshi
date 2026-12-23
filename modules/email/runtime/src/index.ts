import type { D1Database } from "@cloudflare/workers-types";
import type { EmailProvider } from "@pakshi/email-service";
import { deliveryHistory, makeDelivery } from "@repo/delivery";

export function emailHistory(db: D1Database) {
  return deliveryHistory(db, "email");
}

export function makeEmail(db: D1Database, provider: EmailProvider) {
  return makeDelivery(db, "email", provider);
}

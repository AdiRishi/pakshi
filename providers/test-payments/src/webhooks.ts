import type { D1Database } from "@cloudflare/workers-types";
import type { PaymentNotice, PaymentProvider } from "@pakshi/payment-service";
import type { PaymentWebhook } from "@pakshi/payments-runtime";

export type Notify = (event: PaymentWebhook) => Promise<boolean>;

export interface Delivery {
  readonly id: string;
  readonly webhookKey: string;
}

const signatureHeader = "X-Pakshi-Test-Signature";
const encoder = new TextEncoder();

function signingKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    Uint8Array.fromHex(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export function signedWebhooks(
  db: Pick<D1Database, "prepare">,
  account: Pick<PaymentProvider, "provider" | "merchant">,
) {
  const { merchant } = account;
  // The browser never receives the session ID or the key minted on confirmation.
  const verify: PaymentProvider["verify"] = async (body, headers) => {
    const signature = headers.get(signatureHeader);
    if (!signature || !/^[a-f0-9]{64}$/u.test(signature) || body.length !== 36) return null;
    const row = await db
      .prepare(`SELECT checkout_id AS checkoutId, id AS sessionId, webhook_key AS webhookKey
      FROM test_payment_sessions WHERE merchant = ? AND id = ?
      AND status IN ('paid', 'cancelled', 'declined')`)
      .bind(merchant, body)
      .first<Extract<PaymentNotice, { sessionId: string }> & { webhookKey: string }>();
    if (!row) return null;
    const valid = await crypto.subtle.verify(
      "HMAC",
      await signingKey(row.webhookKey),
      Uint8Array.fromHex(signature),
      encoder.encode(body),
    );
    return valid ? { checkoutId: row.checkoutId, sessionId: row.sessionId } : null;
  };

  async function deliver({ id, webhookKey }: Delivery, notify: Notify) {
    const signature = await crypto.subtle.sign(
      "HMAC",
      await signingKey(webhookKey),
      encoder.encode(id),
    );
    const headers = new Headers({ [signatureHeader]: new Uint8Array(signature).toHex() });
    let accepted: boolean;
    try {
      accepted = await notify({ ...account, body: id, headers });
    } catch {
      accepted = false;
    }
    await db
      .prepare(`UPDATE test_payment_sessions
      SET webhook_attempts = CASE WHEN ? THEN NULL ELSE webhook_attempts + 1 END
      WHERE merchant = ? AND id = ?`)
      .bind(Number(accepted), merchant, id)
      .run();
  }

  return { verify, deliver };
}

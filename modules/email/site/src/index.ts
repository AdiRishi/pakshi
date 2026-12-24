import type { EmailMessage } from "@repo/email-contract/site";
import { defineSiteModule } from "pakshi";

export type { EmailMessage } from "@repo/email-contract/site";

/**
 * Sends email from the site's own code. Your code decides who may receive one, so never
 * send to an address or with text that a visitor chose without checking it first.
 */
export function email() {
  return defineSiteModule({
    id: "email",
    runtime: "@pakshi/email-runtime",
    options: {},
    client: (connection) => ({
      /**
       * Returns once the email is queued. Cloudflare then retries a failure, and Studio's
       * Activity page shows one that never succeeded. An email can arrive twice.
       */
      async send(message: EmailMessage) {
        await connection.invoke("send", message);
      },
    }),
  });
}

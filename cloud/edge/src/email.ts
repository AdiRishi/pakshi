import type { EmailPurpose } from "@repo/definition/wire";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import type { ProjectProps } from "./names.ts";
import { usageOf } from "./usage.ts";

/** What a project's Runtime sends: see `cloudflareDelivery` in `modules/email`. */
interface ProjectEmail {
  readonly from: { readonly name: string; readonly email: string };
  readonly to: string;
  readonly replyTo?: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly attachments?: EmailAttachment[];
}

class DailyLimitExceeded extends Error {
  readonly code = "E_DAILY_LIMIT_EXCEEDED";
  readonly roomAt: number | null;
  constructor(roomAt: number | null) {
    super("The host cannot send more mail from this pool yet.");
    this.roomAt = roomAt;
  }
}

/** `send_email` as a project's Runtime knows it. */
export class Email extends WorkerEntrypoint<Bindings, ProjectProps> {
  async send({ from, ...email }: ProjectEmail, { purpose }: { readonly purpose: EmailPurpose }) {
    const { project } = this.ctx.props;
    const { EMAIL, EMAIL_DOMAIN, MAIL } = this.env;
    let delivery: Promise<EmailSendResult> | undefined;
    const decision = await MAIL.send(
      { project, purpose, previewId: null },
      () => usageOf(this.env, project).emailWindows(),
      async () => {
        delivery ??= EMAIL.send({
          replyTo: from.email,
          ...email,
          from: { name: from.name, email: `${project}@${EMAIL_DOMAIN}` },
        });
        await delivery;
      },
    ).catch(() => null);

    // Only the provider can distinguish refusal from a lost reply after the handoff starts.
    if (delivery) return delivery;
    throw new DailyLimitExceeded(decision?.kind === "wait" ? decision.roomAt : null);
  }
}

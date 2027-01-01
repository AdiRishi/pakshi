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

class MailUnavailable extends Error {
  readonly code = "E_MAIL_UNAVAILABLE";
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
  /** Where the emails of this project come from, whatever address its site has. */
  sender() {
    return `${this.ctx.props.project}@${this.env.EMAIL_DOMAIN}`;
  }

  async send({ from, ...email }: ProjectEmail, { purpose }: { readonly purpose: EmailPurpose }) {
    const { project } = this.ctx.props;
    const { EMAIL, MAIL } = this.env;
    const unavailable = new MailUnavailable(
      "The host could not authorize delivery. No email was sent.",
    );
    const deliver = async () =>
      EMAIL.send({
        replyTo: from.email,
        ...email,
        from: { name: from.name, email: this.sender() },
      });
    let delivery: Promise<EmailSendResult> | undefined;
    let open = true;
    let decision;
    try {
      decision = await MAIL.send(
        { project, purpose, previewId: null },
        () => usageOf(this.env, project).emailWindows(),
        async () => {
          if (!open) throw unavailable;
          delivery ??= deliver();
          await delivery;
        },
      );
    } catch {
      if (!delivery) throw unavailable;
    } finally {
      open = false;
    }

    // Only the provider can distinguish refusal from a lost reply after the handoff starts.
    if (delivery) return delivery;
    if (decision?.kind === "wait") throw new DailyLimitExceeded(decision.roomAt);
    throw unavailable;
  }
}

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

/** Cloudflare's own code for an account that has sent too much. */
class DailyLimitExceeded extends Error {
  readonly code = "E_DAILY_LIMIT_EXCEEDED";
}

/** `send_email` as a project's Runtime knows it. */
export class Email extends WorkerEntrypoint<Bindings, ProjectProps> {
  async send({ from, ...email }: ProjectEmail) {
    const { project } = this.ctx.props;
    const { EMAIL, EMAIL_ADDRESS, EMAILS_A_DAY: most } = this.env;
    if (!(await usageOf(this.env, project).take("emails", 1, { most, seconds: 24 * 60 * 60 })))
      throw new DailyLimitExceeded(`${project} has sent its ${most} emails for one day.`);
    // Only the platform's own domain is set up for sending.
    return EMAIL.send({
      replyTo: from.email,
      ...email,
      from: { name: from.name, email: EMAIL_ADDRESS },
    });
  }
}

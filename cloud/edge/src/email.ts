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

/** Cloudflare's own code for an account that has sent too much, and from when there is room again. */
class DailyLimitExceeded extends Error {
  readonly code = "E_DAILY_LIMIT_EXCEEDED";
  readonly roomAt: number;
  constructor(message: string, roomAt: number) {
    super(message);
    this.roomAt = roomAt;
  }
}

const emailDay = 24 * 60 * 60;
/** How many times `EMAILS_A_DAY` each kind may have. */
const shares = { code: 2, letter: 2, notice: 1 } as const satisfies {
  readonly [Purpose in EmailPurpose]: number;
};
const names = {
  code: "codes",
  letter: "letters",
  notice: "other emails",
} as const satisfies { readonly [Purpose in EmailPurpose]: string };

/** `send_email` as a project's Runtime knows it. */
export class Email extends WorkerEntrypoint<Bindings, ProjectProps> {
  /** A Runtime from before there were kinds says none. */
  async send({ from, ...email }: ProjectEmail, about?: { readonly purpose: EmailPurpose }) {
    const { project } = this.ctx.props;
    const { EMAIL, EMAIL_ADDRESS, EMAILS_A_DAY } = this.env;
    const purpose = about?.purpose ?? "notice";
    const most = EMAILS_A_DAY * shares[purpose];
    const roomAt = await usageOf(this.env, project).take(`emails ${purpose}`, 1, {
      most,
      seconds: emailDay,
    });
    if (roomAt !== null)
      throw new DailyLimitExceeded(
        `${project} has sent its ${most} ${names[purpose]} for one day.`,
        roomAt,
      );
    // Only the platform's own domain is set up for sending.
    return EMAIL.send({
      replyTo: from.email,
      ...email,
      from: { name: from.name, email: EMAIL_ADDRESS },
    });
  }
}

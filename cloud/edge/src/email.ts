import { type Limits, usualEmailsADay } from "@repo/cloud-contract/limits";
import type { EmailPurpose } from "@repo/definition/wire";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import { codesADay, directory, type ProjectProps } from "./names.ts";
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
const limitsOf = (notices: number) =>
  ({
    code: codesADay,
    letter: 2 * notices,
    notice: notices,
  }) satisfies { readonly [Purpose in EmailPurpose]: number };
const names = {
  code: "codes",
  letter: "letters",
  notice: "other emails",
} as const satisfies { readonly [Purpose in EmailPurpose]: string };

/** It can take a minute until the edge knows of a change. */
async function readNotices({ DIRECTORY }: Bindings, project: string) {
  const limits = await DIRECTORY.get<Limits>(directory.limits, "json");
  const own = limits?.sites.find(({ name }) => name === project);
  return own?.emailsADay ?? limits?.forAll ?? usualEmailsADay;
}

/** `send_email` as a project's Runtime knows it. */
export class Email extends WorkerEntrypoint<Bindings, ProjectProps> {
  async send({ from, ...email }: ProjectEmail, { purpose }: { readonly purpose: EmailPurpose }) {
    const { project } = this.ctx.props;
    const { EMAIL, EMAIL_DOMAIN } = this.env;
    const most = limitsOf(await readNotices(this.env, project))[purpose];
    const roomAt = await usageOf(this.env, project).take(`emails ${purpose}`, 1, {
      most,
      seconds: emailDay,
    });
    if (roomAt !== null)
      throw new DailyLimitExceeded(
        `${project} has sent its ${most} ${names[purpose]} for one day.`,
        roomAt,
      );
    // Only the platform's own domain is set up for sending. With a name of its own there, a mailbox
    // that blocks one project still takes the emails of the others.
    return EMAIL.send({
      replyTo: from.email,
      ...email,
      from: { name: from.name, email: `${project}@${EMAIL_DOMAIN}` },
    });
  }
}

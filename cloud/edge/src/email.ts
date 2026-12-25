import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import type { ProjectProps } from "./contract.ts";

/** What a project's Runtime sends: see `cloudflareDelivery` in `modules/email`. */
interface ProjectEmail {
  readonly from: { readonly name: string; readonly email: string };
  readonly to: string;
  readonly replyTo?: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

const day = 24 * 60 * 60_000;

/** Counts the emails of one project. All projects share the account's quota and its reputation. */
export class EmailCount extends DurableObject<Bindings> {
  /** Counts one more, or gives `false` if there were `limit` since the count began. */
  async take(limit: number) {
    const { storage } = this.ctx;
    const sent = storage.kv.get<number>("sent") ?? 0;
    if (sent >= limit) return false;
    storage.kv.put("sent", sent + 1);
    if (sent === 0) await storage.setAlarm(Date.now() + day);
    return true;
  }

  /** The next count begins with the next email, and a deleted project leaves nothing behind. */
  override alarm() {
    return this.ctx.storage.deleteAll();
  }
}

/** Cloudflare's own code for an account that has sent too much. */
class DailyLimitExceeded extends Error {
  readonly code = "E_DAILY_LIMIT_EXCEEDED";
}

/** `send_email` as a project's Runtime knows it. */
export class Email extends WorkerEntrypoint<Bindings, ProjectProps> {
  async send({ from, ...email }: ProjectEmail) {
    const { project } = this.ctx.props;
    const { EMAIL, EMAIL_ADDRESS, EMAIL_COUNTS, EMAILS_A_DAY } = this.env;
    if (!(await EMAIL_COUNTS.getByName(project).take(EMAILS_A_DAY)))
      throw new DailyLimitExceeded(`${project} has sent its ${EMAILS_A_DAY} emails for one day.`);
    // Only the platform's own domain is set up for sending.
    return EMAIL.send({
      replyTo: from.email,
      ...email,
      from: { name: from.name, email: EMAIL_ADDRESS },
    });
  }
}

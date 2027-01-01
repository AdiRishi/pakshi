import { domainKey, previewExpiry, widgetFile, Widgets } from "@repo/cloud-projects";
import {
  siteverify,
  type Challenge,
  type Submission,
  type Verification,
} from "@repo/module/runtime";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Schema from "effect/Schema";

import type { Bindings } from "./bindings.ts";
import { usageOf } from "./usage.ts";

interface Props {
  readonly projectId: string;
  readonly name: string;
  readonly previewId?: string;
}

/** Only the Runtime is bound to this entrypoint. Project identity always comes from service props. */
export class HostedTurnstile extends WorkerEntrypoint<Bindings, Props> {
  async #widget(hostname: string) {
    const { projectId, name, previewId } = this.ctx.props;
    const {
      BUILDS,
      INSTALLATION: { sitesDomain },
    } = this.env;
    const shared = hostname === name + "." + sitesDomain;
    if (previewId) {
      if (!shared) return null;
      const expiry = await BUILDS.get(previewExpiry(name));
      const until = expiry && Schema.decodeUnknownSync(Schema.Finite)(await expiry.json());
      if (!until || until <= Date.now()) return null;
    } else if (!shared) {
      if (hostname.endsWith("." + sitesDomain) || !/^[a-z0-9.-]+$/u.test(hostname)) return null;
      const claim = await BUILDS.get(domainKey(hostname));
      if (!claim || (await claim.text()) !== projectId) return null;
    }
    const file = await BUILDS.get(widgetFile);
    if (!file) return null;
    const groups = Schema.decodeUnknownSync(Widgets)(await file.json());
    return groups.find((group) => group.domains.includes(shared ? sitesDomain : hostname)) ?? null;
  }

  async sitekey(hostname: string) {
    return (await this.#widget(hostname))?.sitekey ?? null;
  }

  async verify(challenge: Challenge): Promise<Verification> {
    const widget = await this.#widget(challenge.hostname);
    if (!widget) return "unavailable";
    const outcome = await siteverify(widget.secret, challenge);
    if (
      outcome === "verified" &&
      (await this.#widget(challenge.hostname))?.sitekey !== widget.sitekey
    )
      return "rejected";
    return outcome;
  }

  async record(operation: Submission, outcome: Verification) {
    const { projectId, previewId } = this.ctx.props;
    await usageOf(this.env).submission(projectId, previewId ?? null, operation, outcome);
  }
}

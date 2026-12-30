import * as Schema from "effect/Schema";

import { CloudflareError } from "../cloudflare/errors.ts";

/** Another Worker, database or bucket has a name that this site needs. */
export class NameTaken extends Schema.TaggedError<NameTaken, { readonly brand: unique symbol }>(
  "@repo/deploy/NameTaken",
)("NameTaken", { site: Schema.String, taken: Schema.Array(Schema.String) }) {
  override get message() {
    return `This account already has ${this.taken.join(" and ")}, and Pakshi didn't make it. Nothing was changed. Choose another name than "${this.site}" in pakshi.json.`;
  }
}

export class NotDeployed extends Schema.TaggedError<NotDeployed, { readonly brand: unique symbol }>(
  "@repo/deploy/NotDeployed",
)("NotDeployed", { site: Schema.String }) {
  override get message() {
    return `This account has no live Pakshi site called "${this.site}". Put it online with \`npx pakshi deploy\`, or check the name and the account in pakshi.json.`;
  }
}

/** Its owner uploads both Workers with a tool of their own, which does this as well. */
export class OwnTool extends Schema.TaggedError<OwnTool, { readonly brand: unique symbol }>(
  "@repo/deploy/OwnTool",
)("OwnTool", { site: Schema.String }) {
  override get message() {
    return `${this.site} is deployed with a tool of your own, such as \`cf\` or Wrangler. Deploy it, go back, set its secrets, connect its domains and delete it with that. Nothing was changed.`;
  }
}

/** Another command was faster. */
export class SiteChanged extends Schema.TaggedError<SiteChanged, { readonly brand: unique symbol }>(
  "@repo/deploy/SiteChanged",
)("SiteChanged", { worker: Schema.String }) {
  override get message() {
    return `Something else changed ${this.worker} while this command ran, such as another deployment or \`pakshi secret set\`. That change stays, and this command stopped. Run it again.`;
  }
}

export class SiteSwitchUnconfirmed extends CloudflareError {
  override get message() {
    return "Cloudflare didn't confirm which release visitors get. Run `npx pakshi status` after other deployments finish. If the deployment is unfinished, run `npx pakshi deploy` from the source you want live.";
  }
}

export class RuntimeRecoveryUnconfirmed extends CloudflareError {
  override get message() {
    return "Cloudflare didn't confirm whether the previous Runtime is live. Run `npx pakshi status`. If the Runtime doesn't answer or the deployment is unfinished, run `npx pakshi deploy` with a working build.";
  }
}

export class RuntimeRecoveryConflict extends Schema.TaggedError<
  RuntimeRecoveryConflict,
  { readonly brand: unique symbol }
>("@repo/deploy/RuntimeRecoveryConflict")("RuntimeRecoveryConflict", { worker: Schema.String }) {
  override get message() {
    return `Another command changed ${this.worker} while Pakshi was restoring the previous Runtime. The site and Runtime may no longer match. Run \`npx pakshi status\` after both commands finish. If the deployment is unfinished, run \`npx pakshi deploy\` from the source you want live.`;
  }
}

/** Its Runtime is from before the database moved into the site's object. */
export class OldDatabase extends Schema.TaggedError<OldDatabase, { readonly brand: unique symbol }>(
  "@repo/deploy/OldDatabase",
)("OldDatabase", { site: Schema.String }) {
  override get message() {
    return `This site still has a database from an earlier version of Pakshi, \`${this.site}-data\` in D1. Its records don't come along by themselves, so nothing was changed. To start fresh, delete the site and its files with \`npx pakshi destroy\`, and deploy again. The old database stays in your Cloudflare account until you delete it there.`;
  }
}

/** A deployment could not verify staff access before changing the Worker or release. */
export class StaffScopeUnsupported extends Schema.TaggedError<
  StaffScopeUnsupported,
  { readonly brand: unique symbol }
>("@repo/deploy/StaffScopeUnsupported")("StaffScopeUnsupported", { message: Schema.String }) {}

/** The Runtime can't work with the site's definition. */
export class DefinitionRefused extends Schema.TaggedError<
  DefinitionRefused,
  { readonly brand: unique symbol }
>("@repo/deploy/DefinitionRefused")("DefinitionRefused", { reason: Schema.String }) {
  override get message() {
    return `Nothing was changed for visitors. ${this.reason}`;
  }

  get activationMessage() {
    return `The Runtime refused activation, so Studio and background jobs haven't switched. ${this.reason} Deploy a compatible build with \`npx pakshi deploy\`, or use \`npx pakshi rollback <release>\` to return to a compatible release.`;
  }
}

export class LiveReleaseRefused extends Schema.TaggedError<
  LiveReleaseRefused,
  { readonly brand: unique symbol }
>("@repo/deploy/LiveReleaseRefused")("LiveReleaseRefused", { site: Schema.String }) {
  override get message() {
    return `The live release of ${this.site} can't run with this version of Pakshi's Runtime, and it has to until visitors get the new one. Nothing was changed. If an older \`@pakshi/cli\` runs now than the one before, update it. Otherwise deploy with a version of \`pakshi\` and \`@pakshi/cli\` between the two first.`;
  }
}

/** What somebody types to give Pakshi these values. */
export const setCommands = (names: readonly string[]) =>
  names.map((name) => `  npx pakshi secret set ${name}`).join("\n");

/** For a site that is online without the keys of a payment company. */
export const describeNoPayments = (title: string, keys: readonly string[]) =>
  `Nobody can pay with ${title} yet, because Pakshi has no keys for it. The site works without them. Once you have set them, people can pay, and you don't have to deploy again:\n${setCommands(keys)}`;

export class SecretsMissing extends Schema.TaggedError<
  SecretsMissing,
  { readonly brand: unique symbol }
>("@repo/deploy/SecretsMissing")("SecretsMissing", { names: Schema.Array(Schema.String) }) {
  override get message() {
    return `The site needs ${this.names.join(", ")}, and Pakshi has no value for ${this.names.length === 1 ? "it" : "them"}. Nothing was changed. Run this, and deploy again:\n${setCommands(this.names)}`;
  }
}

export class ServiceMissing extends Schema.TaggedError<
  ServiceMissing,
  { readonly brand: unique symbol }
>("@repo/deploy/ServiceMissing")("ServiceMissing", {
  binding: Schema.String,
  worker: Schema.String,
}) {
  override get message() {
    return `pakshi.json binds ${this.binding} to the Worker "${this.worker}", and this account has none with this name. Nothing was changed. Deploy that Worker first, or correct its name under "${this.binding === "VISITS" ? "visitsWorker" : "services"}".`;
  }
}

export class NameUsedTwice extends Schema.TaggedError<
  NameUsedTwice,
  { readonly brand: unique symbol }
>("@repo/deploy/NameUsedTwice")("NameUsedTwice", { secret: Schema.String }) {
  override get message() {
    return `${this.secret} is a secret of the site, and pakshi.json has it under "services" too. Nothing was changed. Give one of them another name.`;
  }
}

export class NoAnswer extends Schema.TaggedError<NoAnswer, { readonly brand: unique symbol }>(
  "@repo/deploy/NoAnswer",
)("NoAnswer", {
  /** Such as "The new version of the site". */
  who: Schema.String,
  last: Schema.String,
}) {
  override get message() {
    return `${this.who} didn't answer as it should within two minutes. The last answer was ${this.last}. Visitors still get what was live before. Look at its logs in the Cloudflare dashboard, and run the command again.`;
  }
}

/** The site's own code fails before it answers anything. */
export class SiteCrashed extends Schema.TaggedError<SiteCrashed, { readonly brand: unique symbol }>(
  "@repo/deploy/SiteCrashed",
)("SiteCrashed", { release: Schema.Int }) {
  override get message() {
    return `Release ${this.release} can't show its pages, so visitors still get what was live before. Look at the errors in the site's logs in the Cloudflare dashboard, fix them and deploy again.`;
  }
}

/** The Runtime failed, and trying again at once wouldn't help. */
export class RuntimeFailed extends Schema.TaggedError<
  RuntimeFailed,
  { readonly brand: unique symbol }
>("@repo/deploy/RuntimeFailed")("RuntimeFailed", {
  doing: Schema.String,
  detail: Schema.String,
}) {
  override get message() {
    return `Pakshi's Runtime failed to ${this.doing}: ${this.detail} Look at the Runtime's logs in the Cloudflare dashboard, and run the command again.`;
  }
}

/** Activation failed or wasn't confirmed after the switch to this release. */
export class NotActivated extends Schema.TaggedError<
  NotActivated,
  { readonly brand: unique symbol }
>("@repo/deploy/NotActivated")("NotActivated", { release: Schema.Int, reason: Schema.String }) {
  override get message() {
    return `Pakshi switched visitors to release ${this.release}. ${this.reason}`;
  }
}

export class NoSuchRelease extends Schema.TaggedError<
  NoSuchRelease,
  { readonly brand: unique symbol }
>("@repo/deploy/NoSuchRelease")("NoSuchRelease", {
  release: Schema.NullOr(Schema.Int),
  available: Schema.Array(Schema.Int),
}) {
  override get message() {
    const missing =
      this.release === null
        ? "There is no release before the live one."
        : `Cloudflare has no release ${this.release} of this site.`;
    return this.available.length
      ? `${missing} You can go back to ${this.available.join(", ")}.`
      : `${missing} Nothing was changed.`;
  }
}

/** A copy of a version needs its files, and Cloudflare has deleted some. */
export class FilesGone extends Schema.TaggedError<FilesGone, { readonly brand: unique symbol }>(
  "@repo/deploy/FilesGone",
)("FilesGone", { worker: Schema.String }) {
  override get message() {
    return `Cloudflare no longer has all files of this version of ${this.worker}. Nothing was changed. Build and deploy the site from its source instead.`;
  }
}

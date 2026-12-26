import * as Schema from "effect/Schema";

/** Cloudflare refused something, or didn't answer. `doing` reads as "create the database shop". */
export class CloudflareError extends Schema.TaggedError<
  CloudflareError,
  { readonly brand: unique symbol }
>("@repo/deploy/CloudflareError")("CloudflareError", {
  doing: Schema.String,
  /** 0 if there was no answer. */
  status: Schema.Int,
  codes: Schema.Array(Schema.Int),
  detail: Schema.String,
}) {
  override get message() {
    if (this.status === 0)
      return `Cloudflare didn't answer when asked to ${this.doing}. Check the connection and run the command again.`;
    const said = `Cloudflare didn't ${this.doing}: ${this.detail}`;
    return this.status >= 500 || this.status === 429 ? `${said} Run the command again.` : said;
  }
}

/** Cloudflare keeps every state of a site's object for 30 days, and has none of a very new one. */
export class NoHistory extends Schema.TaggedError<NoHistory, { readonly brand: unique symbol }>(
  "@repo/deploy/NoHistory",
)("NoHistory", { at: Schema.Date }) {
  override get message() {
    return `There are no records from ${this.at.toISOString()} to go back to. Cloudflare keeps them for 30 days, and has none from before the site was first online or from its first minutes. Nothing was changed.`;
  }
}

export class PermissionMissing extends Schema.TaggedError<
  PermissionMissing,
  { readonly brand: unique symbol }
>("@repo/deploy/PermissionMissing")("PermissionMissing", {
  doing: Schema.String,
  permission: Schema.String,
}) {
  override get message() {
    return `Your Cloudflare sign-in isn't allowed to ${this.doing}. Give the API token the permission "${this.permission}" for this account, on https://dash.cloudflare.com/profile/api-tokens, or sign in with \`cf auth login\`, and run the command again.`;
  }
}

export class SignInNeeded extends Schema.TaggedError<
  SignInNeeded,
  { readonly brand: unique symbol }
>("@repo/deploy/SignInNeeded")("SignInNeeded", { reason: Schema.String }) {
  override get message() {
    return `${this.reason} Set CLOUDFLARE_API_TOKEN, or sign in with \`npx cf auth login\`.`;
  }
}

export type CloudflareFailure = CloudflareError | PermissionMissing | SignInNeeded;

import * as Schema from "effect/Schema";

/** What was asked for can't be done, and nothing has changed. The reason says what to do. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>(
  "@repo/cloud-contract/Refused",
)("Refused", { reason: Schema.String }, { httpApiStatus: 409 }) {
  override get message() {
    return this.reason;
  }
}

export class CommandTooOld extends Schema.TaggedError<
  CommandTooOld,
  { readonly brand: unique symbol }
>("@repo/cloud-contract/CommandTooOld")("CommandTooOld", {}, { httpApiStatus: 400 }) {
  override get message() {
    return "This version of `@pakshi/cli` is too old for Pakshi Cloud. Update it and run the command again.";
  }
}

/** Nothing is wrong. The same call works in a minute, and not at once, as after a 503. */
export class NotNow extends Schema.TaggedError<NotNow, { readonly brand: unique symbol }>(
  "@repo/cloud-contract/NotNow",
)("NotNow", { reason: Schema.String }, { httpApiStatus: 409 }) {
  override get message() {
    return this.reason;
  }
}

export class LoginNeeded extends Schema.TaggedError<LoginNeeded, { readonly brand: unique symbol }>(
  "@repo/cloud-contract/LoginNeeded",
)("LoginNeeded", {}, { httpApiStatus: 401 }) {
  override get message() {
    return "This computer has no login for Pakshi Cloud, or the login has ended. Run `npx pakshi login`. A CI needs a deploy key in `PAKSHI_DEPLOY_KEY`.";
  }
}

/** It sounds the same for a project that belongs to others, so that nobody learns that it exists. */
export class NoProject extends Schema.TaggedError<NoProject, { readonly brand: unique symbol }>(
  "@repo/cloud-contract/NoProject",
)("NoProject", { project: Schema.String }, { httpApiStatus: 404 }) {
  override get message() {
    return `You have no project "${this.project}" on Pakshi Cloud. Make it on the website first, or correct the name in pakshi.json.`;
  }
}

export class OrganizationOwnerNeeded extends Schema.TaggedError<
  OrganizationOwnerNeeded,
  { readonly brand: unique symbol }
>("@repo/cloud-contract/OrganizationOwnerNeeded")(
  "OrganizationOwnerNeeded",
  {},
  { httpApiStatus: 403 },
) {
  override get message() {
    return "Only an owner of the organization can do this. Ask one of them.";
  }
}

/** For a CI, whose key has ended or can't do what was asked. */
export class DeployKeyRefused extends Schema.TaggedError<
  DeployKeyRefused,
  { readonly brand: unique symbol }
>("@repo/cloud-contract/DeployKeyRefused")(
  "DeployKeyRefused",
  { reason: Schema.Literals(["ended", "only deploys"]) },
  { httpApiStatus: 403 },
) {
  override get message() {
    return this.reason === "ended"
      ? "This deploy key doesn't work any more. Somebody ended it, or whoever made it doesn't own the organization any more. An owner makes a new one on the project's page."
      : "A deploy key can only deploy, which also saves the source, make a preview, roll back and read the status. Run this on a computer with `npx pakshi login`.";
  }
}

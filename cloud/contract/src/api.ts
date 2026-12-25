import { BuildId, BuildManifest } from "@repo/deploy/shared";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import {
  apiPath,
  FromCommand,
  OnlyPeople,
  OnProject,
  params,
  projectPath,
  WithLogin,
} from "./access.ts";
import { NotNow, Refused } from "./errors.ts";
import { NeedsRole } from "./roles.ts";
import { deletion, domains, secrets, transfer } from "./settings.ts";
import { Commit, source } from "./source.ts";

export const ProjectStatus = Schema.Struct({
  name: Schema.String,
  /** Where visitors find the site: its main domain, or the address that every project has. */
  address: Schema.String,
  /** Where staff open Studio. */
  studio: Schema.String,
  /** Pakshi Cloud took it offline. */
  suspended: Schema.Boolean,
  /** An admin deleted it. The site is offline, and at this time its data goes. */
  dataGoesAt: Schema.NullOr(Schema.Date),
  /** What visitors get, or got before it was suspended. `null` before the first deployment. */
  live: Schema.NullOr(
    Schema.Struct({
      release: Schema.Int,
      build: Schema.String,
      since: Schema.Date,
      /** Whether `pakshi pull` can get what it was built from. */
      hasSource: Schema.Boolean,
    }),
  ),
  /** What happens now, in words for a person. `null` when the project is as somebody wanted it. */
  working: Schema.NullOr(Schema.String),
  /** Why the last deployment didn't work. A newer one takes it away. */
  refused: Schema.NullOr(Schema.Struct({ build: Schema.String, reason: Schema.String })),
  /** A build beside the live one. The page can put it online with `deploy`. */
  preview: Schema.NullOr(
    Schema.Struct({ address: Schema.String, build: Schema.String, until: Schema.Date }),
  ),
  /** Nobody can pay with these companies before the keys are there. The site is online all the same. */
  missingKeys: Schema.Array(Schema.Struct({ company: Schema.String, name: Schema.String })),
  /** Builds that were live before, the last one first. */
  earlier: Schema.Array(
    Schema.Struct({ release: Schema.Int, by: Schema.NullOr(Schema.String), since: Schema.Date }),
  ),
});
export type ProjectStatus = typeof ProjectStatus.Type;

const login = HttpApiGroup.make("login").add(
  /** Ends what `pakshi login` began: the code from the page, and the secret that only this CLI has. */
  HttpApiEndpoint.post("finish", "/login", {
    payload: Schema.Struct({ secret: Schema.String, code: Schema.String }),
    success: Schema.Struct({ token: Schema.String, email: Schema.String }),
    error: Refused,
  }),
);

const account = HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.delete("logout", "/login"),
    HttpApiEndpoint.get("me", "/me", { success: Schema.Struct({ email: Schema.String }) }),
    HttpApiEndpoint.get("projects", "/projects", {
      success: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  )
  .middleware(OnlyPeople)
  .middleware(WithLogin);

const project = HttpApiGroup.make("project")
  .add(
    HttpApiEndpoint.get("status", "/", { params, success: ProjectStatus }).annotate(
      NeedsRole,
      "deployer",
    ),
    /** `offerBuild` in `cloud/projects`. */
    HttpApiEndpoint.post("offer", "/builds", {
      params,
      payload: Schema.Struct({ manifest: BuildManifest }),
      success: Schema.Struct({
        build: BuildId,
        missing: Schema.Array(
          Schema.Struct({
            hash: Schema.String,
            url: Schema.String,
            headers: Schema.Record(Schema.String, Schema.String),
          }),
        ),
      }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "deployer"),
    /** Takes a build of which `offer` missed nothing. It returns at once, and `status` says how far it is. */
    HttpApiEndpoint.post("deploy", "/deploy", {
      params,
      payload: Schema.Struct({
        build: BuildId,
        /** What it was built from, unless that couldn't be saved. */
        commit: Schema.optionalKey(Commit),
      }),
      error: Refused,
    }).annotate(NeedsRole, "deployer"),
    /** The same for an earlier build: that of a release, or the one before the live one. */
    HttpApiEndpoint.post("rollBack", "/rollback", {
      params,
      payload: Schema.Struct({ release: Schema.NullOr(Schema.Int) }),
      /** `from` is the release that was live, also while a newer one was on its way. */
      success: Schema.Struct({
        build: BuildId,
        release: Schema.Int,
        from: Schema.Int,
        hasSource: Schema.Boolean,
      }),
      error: Refused,
    }).annotate(NeedsRole, "deployer"),
    /**
     * Shows a build with the live data at an address of its own, in place of the preview before. It
     * returns once the preview is there, which can take more than a minute.
     */
    HttpApiEndpoint.put("preview", "/preview", {
      params,
      payload: Schema.Struct({ build: BuildId }),
      success: Schema.Struct({
        address: Schema.String,
        until: Schema.Date,
        /** Why it doesn't show its pages, or `null`. It is there all the same. */
        problem: Schema.NullOr(Schema.String),
      }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "deployer"),
    HttpApiEndpoint.delete("endPreview", "/preview", {
      params,
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "deployer"),
    /** A link with which somebody becomes an owner in Studio, or gets a new password. */
    HttpApiEndpoint.post("ownerLink", "/owner", {
      params,
      payload: Schema.Struct({ email: Schema.String }),
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Date }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "admin"),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

/** Everything that the `pakshi` command asks the Cloud site. */
export const CloudApi = HttpApi.make("pakshi-cloud")
  .add(login, account, project, source, secrets, domains, transfer, deletion)
  .middleware(FromCommand)
  .prefix(apiPath);

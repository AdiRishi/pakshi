import { GivenUp, LeftBehindSchema } from "@repo/definition/deployment-api";
import { placeNames } from "@repo/definition/hosting";
import { strictly } from "@repo/definition/schema";
import { BuildId, BuildManifest, Failures, LogLine } from "@repo/deploy/shared";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";

import {
  AllowsProjectLogin,
  ProjectGrant,
  apiPath,
  FromCommand,
  OnlyPeople,
  OnProject,
  params,
  projectPath,
  WithLogin,
} from "./access.ts";
import { data } from "./data.ts";
import { NotNow, Refused } from "./errors.ts";
import { NeedsRole } from "./roles.ts";
import { deletion, domains, secrets, transfer } from "./settings.ts";
import { Commit, source } from "./source.ts";

/** Something about the project's data that whoever works on it should know, in words for them. */
const Notice = Schema.Struct({
  title: Schema.String,
  text: Schema.String,
  /** What to run next. */
  command: Schema.NullOr(Schema.String),
});
export type Notice = typeof Notice.Type;

const OfferedBuild = Schema.Struct({ build: BuildId, commit: Schema.optionalKey(Commit) });
const previewParams = {
  ...params,
  preview: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)),
};
const Preview = Schema.Struct({
  id: previewParams.preview,
  address: Schema.String,
  studio: Schema.String,
  build: BuildId,
  runtime: Schema.String,
  release: Schema.Int,
  until: Schema.Date,
});

export const ProjectStatus = Schema.Struct({
  name: Schema.String,
  /** Where visitors find the site: its main domain, or the address that every project has. */
  address: Schema.String,
  /** Where staff open Studio. */
  studio: Schema.String,
  /** Where most of its visitors are. The database is made near them once. */
  visitors: Schema.NullOr(Schema.Literals(placeNames)),
  /** Somebody took it offline, and a lead can put it online again. */
  takenOffline: Schema.NullOr(
    Schema.Struct({ by: Schema.NullOr(Schema.String), why: Schema.NullOr(Schema.String) }),
  ),
  /** A lead deleted it. The site is offline, and at this time its data goes. */
  dataGoesAt: Schema.NullOr(Schema.Date),
  /** What visitors get, or got before it was taken offline. `null` before the first deployment. */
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
  /** The project waits for the data of a backup. */
  restoring: Schema.Boolean,
  /** The last time that somebody took the records back, or tried to. `null` if Cloudflare can't undo it any more. */
  rewind: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      to: Schema.Date,
      /** `null` for one that hasn't happened yet. */
      doneAt: Schema.NullOr(Schema.Date),
      /** Taking them back to this moment brings today's records again. `null` if nothing was changed. */
      undo: Schema.NullOr(Schema.Date),
      /** Why the records are as they were before. */
      problem: Schema.NullOr(Schema.String),
    }),
  ),
  notices: Schema.Array(Notice),
  previews: Schema.Array(Preview),
  /** Nobody can pay with these companies before the keys are there. The site is online all the same. */
  missingKeys: Schema.Array(Schema.Struct({ company: Schema.String, name: Schema.String })),
  /** Builds that were live before, the last one first. */
  earlier: Schema.Array(
    Schema.Struct({ release: Schema.Int, by: Schema.NullOr(Schema.String), since: Schema.Date }),
  ),
});
export type ProjectStatus = typeof ProjectStatus.Type;

const identity = { email: Schema.String, grant: Schema.NullOr(ProjectGrant) };

const login = HttpApiGroup.make("login").add(
  /** Ends what `pakshi login` began: the code from the page, and the secret that only this CLI has. */
  HttpApiEndpoint.post("finish", "/login", {
    payload: Schema.Struct({
      secret: Schema.String,
      code: Schema.String,
      project: Schema.optionalKey(Schema.String),
    }),
    success: Schema.Struct({ token: Schema.String, ...identity }),
    error: Refused,
  }),
);

const account = HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.delete("logout", "/login").annotate(AllowsProjectLogin, "preview"),
    HttpApiEndpoint.get("me", "/me", { success: Schema.Struct(identity) }).annotate(
      AllowsProjectLogin,
      "preview",
    ),
    HttpApiEndpoint.get("projects", "/projects", {
      success: Schema.Array(Schema.Struct({ name: Schema.String })),
    }).annotate(AllowsProjectLogin, "preview"),
  )
  .middleware(OnlyPeople)
  .middleware(WithLogin);

const project = HttpApiGroup.make("project")
  .add(
    HttpApiEndpoint.get("status", "/", { params, success: ProjectStatus })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "production"),
    /**
     * What Pakshi has given up in the live site, or `null` if its Runtime couldn't say. It isn't in
     * `status`, because a deployment asks for that every second.
     */
    HttpApiEndpoint.get("problems", "/problems", {
      params,
      success: Schema.Struct({ problems: Schema.NullOr(Schema.Array(GivenUp)) }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "deployer"),
    /** What broke in the live site in the last seven days, the newest first. */
    HttpApiEndpoint.get("failures", "/failures", {
      params,
      query: { limit: Schema.FiniteFromString },
      success: Failures,
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "developer"),
    /** All lines of the log about one request or one job, the first one first. */
    HttpApiEndpoint.get("request", "/failures/:request", {
      params: { ...params, request: Schema.String },
      success: Schema.Struct({ lines: Schema.Array(LogLine) }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "developer"),
    /** `offerBuild` in `cloud/projects`. */
    HttpApiEndpoint.post("offer", "/builds", {
      params,
      payload: Schema.Struct({ manifest: BuildManifest }),
      success: Schema.Struct({
        build: BuildId,
        /** The hashes of the files that aren't there yet, for `upload`. */
        missing: Schema.Array(Schema.String),
      }),
      error: [Refused, NotNow],
    })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "preview"),
    /** Takes a file of a build that was offered. */
    HttpApiEndpoint.put("upload", "/builds/:build/files/:hash", {
      params: { ...params, build: BuildId, hash: Schema.String },
      payload: HttpApiSchema.StreamUint8Array(),
      error: [Refused, NotNow],
    })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "preview"),
    /** What a deployment of this build would do. Nothing is changed or kept. */
    HttpApiEndpoint.post("plan", "/plan", {
      params,
      payload: Schema.Struct({ manifest: BuildManifest }),
      success: Schema.Struct({
        /** The release that visitors get now. */
        live: Schema.NullOr(Schema.Int),
        /** In words for a person, and none if it would change nothing. */
        steps: Schema.Array(Schema.String),
        /** Secrets without which it would be refused. */
        required: Schema.Array(Schema.String),
        /** Companies with which nobody could pay yet, each with the names of the missing keys. */
        payments: Schema.Array(
          Schema.Struct({ title: Schema.String, keys: Schema.Array(Schema.String) }),
        ),
        /** Saved values that it doesn't use, or `null` if the live Runtime can't say. */
        leftBehind: Schema.NullOr(LeftBehindSchema),
      }),
      error: [Refused, NotNow],
    })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "production"),
    /** Takes a build of which `offer` missed nothing. It returns at once, and `status` says how far it is. */
    HttpApiEndpoint.post("deploy", "/deploy", {
      params,
      payload: OfferedBuild,
      error: Refused,
    })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "production"),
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
    /** Each submission starts a separate review with its own data, even before launch. */
    HttpApiEndpoint.put("preview", "/preview", {
      params,
      payload: OfferedBuild,
      success: Schema.Struct({ ...Preview.fields, problem: Schema.NullOr(Schema.String) }),
      error: [Refused, NotNow],
    })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "preview"),
    HttpApiEndpoint.get("previews", "/previews", { params, success: Schema.Array(Preview) })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "preview"),
    HttpApiEndpoint.delete("endPreview", "/previews/:preview", {
      params: previewParams,
      error: [Refused, NotNow],
    })
      .annotate(NeedsRole, "deployer")
      .annotate(AllowsProjectLogin, "preview"),
    /** A link with which somebody becomes an owner in Studio, or gets a new password. */
    HttpApiEndpoint.post("ownerLink", "/owner", {
      params,
      payload: Schema.Struct({ email: Schema.String }),
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Date }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "lead"),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

/** Everything that the `pakshi` command asks the Cloud site. */
export const CloudApi = HttpApi.make("pakshi-cloud")
  .add(login, account, project, source, secrets, domains, transfer, deletion, data)
  .middleware(FromCommand)
  .annotate(HttpApi.PayloadParseOptions, strictly)
  .prefix(apiPath);

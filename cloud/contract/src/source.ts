import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { OnProject, params, projectPath, WithLogin } from "./access.ts";
import { NotNow, Refused } from "./errors.ts";
import { NeedsRole } from "./roles.ts";

export const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));

const error = [Refused, NotNow];

/**
 * The source of a project is a Git repository. `git` itself asks the last four calls: it saves at
 * one address and reads at another, because a deploy key can save and never read.
 */
export const source = HttpApiGroup.make("source")
  .add(
    /** Before a new commit is saved: the one that it comes after, or `null` for the first. */
    HttpApiEndpoint.post("open", "/source", {
      params,
      success: Schema.Struct({ commit: Schema.NullOr(Commit) }),
      error,
    }).annotate(NeedsRole, "deployer"),
    /** What a release was built from, or for `null` the live one. */
    HttpApiEndpoint.post("find", "/source/find", {
      params,
      payload: Schema.Struct({ release: Schema.NullOr(Schema.Int) }),
      success: Schema.Struct({ release: Schema.Int, isLive: Schema.Boolean, commit: Commit }),
      error,
    }).annotate(NeedsRole, "developer"),
    HttpApiEndpoint.get("startSaving", "/source/save/info/refs", { params, error }).annotate(
      NeedsRole,
      "deployer",
    ),
    HttpApiEndpoint.post("save", "/source/save/git-receive-pack", { params, error }).annotate(
      NeedsRole,
      "deployer",
    ),
    HttpApiEndpoint.get("startReading", "/source/read/info/refs", { params, error }).annotate(
      NeedsRole,
      "developer",
    ),
    HttpApiEndpoint.post("read", "/source/read/git-upload-pack", { params, error }).annotate(
      NeedsRole,
      "developer",
    ),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

/** Where `git` finds the source of a project, with the headers that every call needs. */
export const sourceAddress = (site: string, project: string, use: "save" | "read") =>
  new URL(`/api/projects/${encodeURIComponent(project)}/source/${use}`, site).href;

import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import {
  AllowsProjectLogin,
  apiPath,
  NeedsPermission,
  OnProject,
  params,
  projectPath,
  WithLogin,
} from "./access.ts";
import { NotNow, Refused } from "./errors.ts";

export const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));

/**
 * What Git keeps of a commit of `pakshi deploy`. It names no person. Its ID is the hash of exactly
 * this text, so whoever has the four parts can write the commit again.
 */
export function textOfCommit({
  tree,
  parent,
  seconds,
  message,
}: {
  readonly tree: string;
  readonly parent: string | null;
  /** When it was made, since 1970. */
  readonly seconds: number;
  readonly message: string;
}) {
  const who = `Pakshi <deploy@pakshi.invalid> ${seconds} +0000`;
  return [
    `tree ${tree}`,
    ...(parent === null ? [] : [`parent ${parent}`]),
    `author ${who}`,
    `committer ${who}`,
    "",
    `${message}\n`,
  ].join("\n");
}

/** What a commit says that has the source of this build. */
export const commitMessageOf = (build: string) => `Build ${build}`;

/** What `git` does with a source: `save` is a push, and `read` a clone. */
export type GitUse = "save" | "read";
const gitPath = (use: GitUse) => `/source/${use}` as const;

const error = [Refused, NotNow];

/**
 * The source of a project is a Git repository. `git` itself asks the last four calls: it saves at
 * one address and reads at another, because a deploy key can save and never read.
 */
export const source = HttpApiGroup.make("source")
  .add(
    /**
     * Before a new commit is saved: the one that it comes after, or `null` for the first. Git needs
     * its text to push another one after it, and a deploy key can't fetch it.
     */
    HttpApiEndpoint.post("open", "/source", {
      params,
      success: Schema.Struct({
        newest: Schema.NullOr(Schema.Struct({ commit: Commit, text: Schema.String })),
      }),
      error,
    })
      .annotate(NeedsPermission, "build")
      .annotate(AllowsProjectLogin, "preview"),
    /** What a release was built from, or for `null` the live one. */
    HttpApiEndpoint.post("find", "/source/find", {
      params,
      payload: Schema.Struct({ release: Schema.NullOr(Schema.Int) }),
      success: Schema.Struct({ release: Schema.Int, isLive: Schema.Boolean, commit: Commit }),
      error,
    }).annotate(NeedsPermission, "source.read"),
    HttpApiEndpoint.get("startSaving", `${gitPath("save")}/info/refs`, { params, error })
      .annotate(NeedsPermission, "build")
      .annotate(AllowsProjectLogin, "preview"),
    HttpApiEndpoint.post("save", `${gitPath("save")}/git-receive-pack`, { params, error })
      .annotate(NeedsPermission, "build")
      .annotate(AllowsProjectLogin, "preview"),
    HttpApiEndpoint.get("startReading", `${gitPath("read")}/info/refs`, { params, error }).annotate(
      NeedsPermission,
      "source.read",
    ),
    HttpApiEndpoint.post("read", `${gitPath("read")}/git-upload-pack`, { params, error }).annotate(
      NeedsPermission,
      "source.read",
    ),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

/** Where `git` finds the source of a project. It needs the headers of every call. */
export const sourceAddress = (site: string, project: string, use: GitUse) =>
  new URL(
    apiPath + projectPath.replace(":project", encodeURIComponent(project)) + gitPath(use),
    site,
  ).href;

import { Account, call, Cloudflare, ensure, orNull } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import { Fetch } from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Later, Refused } from "./outcome.ts";
import { Platform, type Project } from "./platform.ts";

// The source of each project is a Git repository in Cloudflare Artifacts, with the project's ID as
// its name. Those of one installation are in one namespace, which comes with the first of them.
// https://developers.cloudflare.com/artifacts/

const permission = "Artifacts: Edit";
export const sourceBranch = "refs/heads/main";

const namespacePath = Effect.gen(function* () {
  const { id } = yield* Account;
  const { prefix } = yield* Platform;
  return `/accounts/${id}/artifacts/namespaces/${prefix}`;
});

const Refs = Schema.Struct({
  refs: Schema.Array(Schema.Struct({ name: Schema.String, hash: Schema.String })),
});

const findNewest = Effect.fnUntraced(function* ({ id, name }: Project) {
  const { refs } = yield* call({
    doing: `look for the source of ${name}`,
    permission,
    method: "GET",
    path: `${yield* namespacePath}/repos/${id}/refs`,
    query: { prefix: sourceBranch },
    answer: Refs,
  });
  return { commit: refs.find((ref) => ref.name === sourceBranch)?.hash ?? null };
});

/** The newest commit of a project, or `null` before the first. It makes the repository if there is none. */
export const openSource = Effect.fn("openSource")(function* (project: Project) {
  const found = yield* orNull(findNewest(project));
  if (found) return found;
  const create = call({
    doing: `make a place for the source of ${project.name}`,
    permission,
    method: "POST",
    path: `${yield* namespacePath}/repos`,
    body: { name: project.id, default_branch: "main" },
    answer: Schema.Unknown,
  });
  return yield* ensure(Effect.as(create, { commit: null }), findNewest(project), 10201);
});

export const deleteSource = Effect.fn("deleteSource")(function* ({ id, name }: Project) {
  yield* orNull(
    call({
      doing: `delete the source of ${name}`,
      permission,
      method: "DELETE",
      path: `${yield* namespacePath}/repos/${id}`,
      answer: Schema.Unknown,
    }),
  );
});

/** The IDs of all projects whose source is there. */
export const listSourceOwners = Effect.gen(function* () {
  const { list } = yield* Cloudflare;
  const found = yield* orNull(
    list({
      doing: "list the sources",
      permission,
      method: "GET",
      path: `${yield* namespacePath}/repos`,
      query: { limit: "200" },
      answer: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  );
  return (found ?? []).map(({ name }) => name);
});

/** What `git` does with a repository: `save` is a push, and `read` a clone. */
export type GitUse = "save" | "read";
const uses = {
  save: { service: "git-receive-pack", scope: "write" },
  read: { service: "git-upload-pack", scope: "read" },
} as const;

/** What the two programs need of each other's headers. */
const passedOn = ["accept", "content-encoding", "content-type", "git-protocol"];

/**
 * Passes on one request of `git`: the first with `GET`, and then its work with `POST`. No token
 * leaves this program, because one of Artifacts that can write can also read.
 */
export const askGit = Effect.fn("askGit")(function* (
  { id, name }: Project,
  use: GitUse,
  request: Request,
) {
  const { service, scope } = uses[use];
  const account = yield* Account;
  const { prefix } = yield* Platform;
  const token = yield* orNull(
    call({
      doing: `open the source of ${name}`,
      permission,
      method: "POST",
      path: `${yield* namespacePath}/tokens`,
      body: { repo: id, scope, ttl: 15 * 60 },
      answer: Schema.Struct({ plaintext: Schema.RedactedFromValue(Schema.String) }),
    }),
  );
  if (!token) return yield* new Refused({ reason: `The source of ${name} was never saved.` });
  const repository = `https://${account.id}.artifacts.cloudflare.net/git/${prefix}/${id}.git`;
  const headers = new Headers({ Authorization: `Bearer ${Redacted.value(token.plaintext)}` });
  for (const header of passedOn) {
    const value = request.headers.get(header);
    if (value !== null) headers.set(header, value);
  }
  const fetch = yield* Fetch;
  const answer = yield* Effect.tryPromise({
    try: () =>
      request.method === "GET"
        ? fetch(`${repository}/info/refs?service=${service}`, { headers })
        : fetch(`${repository}/${service}`, { method: "POST", headers, body: request.body }),
    catch: () => new Later({ reason: "Cloudflare Artifacts doesn't answer." }),
  });
  const type = answer.headers.get("content-type");
  return {
    answer: new Response(answer.body, {
      status: answer.status,
      headers: { "Cache-Control": "no-store", ...(type !== null && { "Content-Type": type }) },
    }),
  };
});

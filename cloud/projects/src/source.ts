import type { BinaryResponseBody } from "@distilled.cloud/cloudflare/Traits";
import {
  createNamespaceRepo,
  createNamespaceToken,
  deleteNamespaceRepo,
  getNamespaceRepoCommit,
  getNamespaceRepoFile,
  listNamespaceRepoRefs,
  listNamespaceRepos,
  listNamespaceRepoTrees,
} from "@distilled.cloud/cloudflare/unstable/artifacts";
import {
  commitMessageOf,
  type GitUse,
  matchesDestination,
  textOfCommit,
} from "@repo/cloud-contract";
import { Account, call, Cloudflare, ensure, orNull } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import { Fetch } from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Later, ProjectRefused } from "./outcome.ts";
import { Platform, type Project } from "./platform.ts";
import { takePush } from "./push.ts";

// The source of each project is a Git repository in Cloudflare Artifacts, with the project's ID as
// its name. Those of one installation are in one namespace, which comes with the first of them.
// https://developers.cloudflare.com/artifacts/

const permission = "Artifacts: Edit";
const branch = "refs/heads/main";

/**
 * Cloudflare makes the namespace with the first repository, but not again if somebody has deleted one
 * with this name. It then says "Namespace is not active", and the operator has to make it.
 */
const sourceNamespace = Effect.gen(function* () {
  const { id } = yield* Account;
  const { prefix } = yield* Platform;
  return { accountId: id, namespace: prefix };
});

const Refs = Schema.Struct({
  refs: Schema.Array(Schema.Struct({ name: Schema.String, hash: Schema.String })),
});

const Commit = Schema.Struct({
  treeHash: Schema.String,
  parents: Schema.Array(Schema.String),
  committedAt: Schema.Int,
  message: Schema.String,
});

const findNewest = Effect.fnUntraced(function* ({ id, name }: Project) {
  const read = { doing: `look for the source of ${name}`, permission } as const;
  const repository = { ...(yield* sourceNamespace), name: id };
  const { refs } = yield* call({
    ...read,
    operation: listNamespaceRepoRefs({ ...repository, prefix: branch }),
    answer: Refs,
  });
  const commit = refs.find((ref) => ref.name === branch)?.hash;
  if (commit === undefined) return { newest: null };
  const { treeHash, parents, committedAt, message } = yield* call({
    ...read,
    operation: getNamespaceRepoCommit({ ...repository, hash: commit }),
    answer: Commit,
  });
  const [parent = null] = parents;
  const text = textOfCommit({ tree: treeHash, parent, seconds: committedAt, message });
  return { newest: { commit, text } };
});

/**
 * The newest commit of a project, or `null` before the first. It makes the repository if there is
 * none. The text is only right for a commit of `pakshi deploy`, and its hash says whether it is.
 */
export const openSource = Effect.fn("openSource")(function* (project: Project) {
  const found = yield* orNull(findNewest(project));
  if (found) return found;
  const create = call({
    doing: `make a place for the source of ${project.name}`,
    permission,
    operation: createNamespaceRepo({
      ...(yield* sourceNamespace),
      name: project.id,
      defaultBranch: "main",
    }),
    answer: Schema.Unknown,
  });
  return yield* ensure(Effect.as(create, { newest: null }), findNewest(project), 10201);
});

// Distilled decodes binary response bodies as streams, even for the generated File union.
const FileResponse = Schema.Struct({
  result: Schema.declare((body): body is BinaryResponseBody => Stream.isStream(body)),
});

/** Read the exact revision. Another preview may already have moved main. */
export const checkSource = Effect.fn("checkSource")(function* (
  { id, name }: Project,
  {
    build,
    commit,
    origin,
  }: { readonly build: string; readonly commit: string; readonly origin: string },
) {
  const repository = { ...(yield* sourceNamespace), name: id };
  const read = { doing: `check the source of ${name}`, permission } as const;
  const saved = yield* orNull(
    call({
      ...read,
      operation: getNamespaceRepoCommit({ ...repository, hash: commit }),
      answer: Schema.Struct({ hash: Schema.String, message: Schema.String }),
    }),
  );
  if (saved?.hash !== commit || saved.message !== commitMessageOf(build))
    return yield* new ProjectRefused({ reason: "The saved source doesn't match this build." });
  const { open } = yield* Cloudflare;
  const file = yield* orNull(
    open({
      ...read,
      operation: getNamespaceRepoFile({ ...repository, ref: commit, path: "pakshi.json" }).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(FileResponse)),
      ),
    }),
  );
  const destination =
    file &&
    (yield* Stream.mkString(Stream.decodeText(file)).pipe(
      Effect.mapError(
        () => new Later({ reason: "Cloudflare Artifacts didn't finish sending pakshi.json." }),
      ),
    ));
  if (!destination || !matchesDestination(destination, { site: origin, name }))
    return yield* new ProjectRefused({
      reason: "The saved source needs a pakshi.json for this project and console.",
    });
  return {};
});

export const deleteSource = Effect.fn("deleteSource")(function* ({ id, name }: Project) {
  yield* orNull(
    call({
      doing: `delete the source of ${name}`,
      permission,
      operation: deleteNamespaceRepo({ ...(yield* sourceNamespace), name: id }),
      answer: Schema.Unknown,
    }),
  );
});

const Tree = Schema.Struct({
  truncated: Schema.Boolean,
  entries: Schema.Array(
    Schema.Struct({ path: Schema.String, hash: Schema.String, type: Schema.String }),
  ),
});
/** As many as Cloudflare gives at once. A website with more files has a story without its files. */
const mostFiles = 1000;

/** The hash of each file of a commit, or `null` if there are too many to compare. */
const readFiles = Effect.fnUntraced(function* ({ id, name }: Project, commit: string) {
  const { truncated, entries } = yield* call({
    doing: `look for what has changed in ${name}`,
    permission,
    operation: listNamespaceRepoTrees({
      ...(yield* sourceNamespace),
      name: id,
      ref: commit,
      recursive: "true",
      limit: mostFiles,
    }),
    answer: Tree,
  });
  if (truncated) return null;
  return new Map(
    entries.flatMap(({ path, hash, type }) => (type === "tree" ? [] : [[path, hash] as const])),
  );
});

export interface ChangedFile {
  readonly path: string;
  readonly change: "added" | "changed" | "deleted";
}

/** Which files are different in the later of two commits, or why nobody can say. */
export const findChanges = Effect.fn("findChanges")(function* (
  project: Project,
  { before, after }: { readonly before: string; readonly after: string },
) {
  const found = yield* orNull(
    Effect.all([readFiles(project, before), readFiles(project, after)], { concurrency: 2 }),
  );
  if (!found) return { files: null, why: "no_source" } as const;
  const [earlier, later] = found;
  if (!earlier || !later) return { files: null, why: "too_many" } as const;
  const files = [...new Set([...earlier.keys(), ...later.keys()])]
    .toSorted()
    .flatMap((path): readonly ChangedFile[] => {
      if (!earlier.has(path)) return [{ path, change: "added" }];
      if (!later.has(path)) return [{ path, change: "deleted" }];
      return earlier.get(path) === later.get(path) ? [] : [{ path, change: "changed" }];
    });
  return { files, why: null };
});

/** The IDs of all projects whose source is there. */
export const listSourceOwners = Effect.gen(function* () {
  const { list } = yield* Cloudflare;
  const source = yield* sourceNamespace;
  const found = yield* orNull(
    list({
      doing: "list the sources",
      permission,
      operation: (cursor) => listNamespaceRepos({ ...source, limit: 200, cursor }),
      answer: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  );
  return (found ?? []).map(({ name }) => name);
});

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
  const { body } = request;
  const push =
    use === "save" && body ? yield* Effect.promise(() => takePush(body, branch)) : undefined;
  if (push === null)
    return yield* new ProjectRefused({
      reason: "A push can only save one commit, in the branch main.",
    });
  const source = yield* sourceNamespace;
  const token = yield* orNull(
    call({
      doing: `open the source of ${name}`,
      permission,
      operation: createNamespaceToken({ ...source, repo: id, scope, ttl: 15 * 60 }),
      answer: Schema.Struct({ plaintext: Schema.Redacted(Schema.String) }),
    }),
  );
  if (!token)
    return yield* new ProjectRefused({
      reason:
        use === "read"
          ? `The source of ${name} was never saved.`
          : `The source of ${name} has no place yet. \`npx pakshi deploy\` makes one.`,
    });
  const repository = `https://${source.accountId}.artifacts.cloudflare.net/git/${source.namespace}/${encodeURIComponent(id)}.git`;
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
        : fetch(`${repository}/${service}`, { method: "POST", headers, body: push ?? body }),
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

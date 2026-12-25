import { sourceAddress } from "@repo/cloud-contract";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Schema from "effect/Schema";

import { onProject } from "../cloud/site.ts";
import { git, gitWithLogin, plainGit } from "../cloud/source/git.ts";
import type { Answer } from "../output.ts";

class FolderExists extends Schema.TaggedError<FolderExists, { readonly brand: unique symbol }>(
  "@pakshi/cli/FolderExists",
)("FolderExists", { project: Schema.String, folder: Schema.String }) {
  override get message() {
    return `The folder ${this.folder} is there already, and nothing in it was changed. Name a new one: \`npx pakshi pull ${this.project} <folder>\`.`;
  }
}

/** Makes a repository with the history until this commit, and nothing in it that leads back. */
const fetchInto = Effect.fnUntraced(
  function* (folder: string, address: string, commit: string, env: ReturnType<typeof plainGit>) {
    const here = ["-C", folder];
    yield* git([...here, "init", "--quiet", "--object-format=sha1", "--initial-branch=main"], {
      env: plainGit(),
    });
    yield* git([...here, "fetch", "--quiet", "--no-write-fetch-head", address, commit], { env });
    yield* git([...here, "reset", "--quiet", "--hard", commit], { env: plainGit() });
  },
  (work, folder) =>
    Effect.onError(work, () =>
      FileSystem.FileSystem.use((fs) => fs.remove(folder, { recursive: true })).pipe(Effect.ignore),
    ),
);

export const pull = ({
  project: name,
  folder: given,
  release: wanted,
}: {
  readonly project: string;
  readonly folder: string | null;
  readonly release: number | null;
}) =>
  onProject(
    name,
    Effect.fnUntraced(function* ({ cloud, site, login, params }) {
      const fs = yield* FileSystem.FileSystem;
      const folder = given ?? name;
      const { release, isLive, commit } = yield* cloud.source.find({
        params,
        payload: { release: wanted },
      });
      yield* fs.makeDirectory(folder).pipe(
        Effect.catchIf(
          ({ reason }) => reason._tag === "AlreadyExists",
          () => new FolderExists({ project: name, folder }),
        ),
      );
      const address = sourceAddress(site, name, "read");
      yield* fetchInto(folder, address, commit, gitWithLogin(login));
      return {
        text: `The source of release ${release}, which is ${isLive ? "" : "not "}live, is in the folder ${folder}. Secrets aren't in it. Run \`npm install\` there, and then \`npm run dev\`.`,
        data: { release, isLive, commit, folder },
      } satisfies Answer;
    }),
  ).pipe(Effect.provide(FetchHttpClient.layer));

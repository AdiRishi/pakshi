import { readlink } from "node:fs/promises";
import { isAbsolute, join, posix } from "node:path";

import { matchesDestination, Refused, sourceAddress } from "@repo/cloud-contract";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Schema from "effect/Schema";

import { onProject } from "../cloud/site.ts";
import { git, gitWithLogin, plainGit } from "../cloud/source/git.ts";
import type { Answer } from "../output.ts";
import { configuredConsole } from "../project.ts";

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

/** Whether a link in the source can lead out of it. */
function leadsOut(path: string, target: string) {
  if (isAbsolute(target)) return true;
  const parts = target.split("/").filter((part) => part !== "" && part !== ".");
  const name = parts.findIndex((part) => part !== "..");
  // The way back up from another link starts wherever that one leads.
  if (name !== -1 && parts.includes("..", name)) return true;
  return posix.join(posix.dirname(path), target).split("/", 1)[0] === "..";
}

/** The links that lead out of the folder. A build would follow them, and put online what is there. */
const findLinksOut = Effect.fnUntraced(function* (folder: string) {
  const listed = yield* git(["-C", folder, "ls-files", "--stage", "-z"], { env: plainGit() });
  const links = listed.split("\0").flatMap((line) => {
    const [, path] = /^120000 [^\t]*\t(.+)$/su.exec(line) ?? [];
    return path === undefined ? [] : [path];
  });
  const targets = yield* Effect.promise(() =>
    // Without links on this computer, Git has written files, which lead nowhere.
    Promise.all(links.map((path) => readlink(join(folder, path)).catch(() => ""))),
  );
  return links.filter((path, at) => leadsOut(path, targets[at] ?? ""));
});

export const pull = Effect.fnUntraced(function* ({
  project: name,
  folder: given,
  release: wanted,
}: {
  readonly project: string;
  readonly folder: string | null;
  readonly release: number | null;
}) {
  const origin = yield* configuredConsole(name);
  return yield* onProject(
    { cloud: name, origin },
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
      const linksOut = yield* findLinksOut(folder);
      const destination = yield* git(["-C", folder, "show", "HEAD:pakshi.json"], {
        env: plainGit(),
      }).pipe(Effect.catchTag("GitFailed", () => Effect.succeed(null)));
      if (!destination || !matchesDestination(destination, { site, name }))
        return yield* new Refused({
          reason: `Downloaded ${name} from ${site} at ${commit} into ${folder}. Its pakshi.json is missing, invalid or names another destination. Confirm the origin and project with the owner before using these files.`,
        });
      const warning = linksOut.length
        ? `\n\nIt has links that lead out of the folder: ${linksOut.join(", ")}. A build follows them and can put online what is there. Look at them before you build.`
        : "";
      return {
        text: `The source of ${name} on ${site} at release ${release}, which is ${isLive ? "" : "not "}live, is in the folder ${folder}. Secrets aren't in it. Run \`npm install\` there, and then \`npm run dev\`.${warning}`,
        data: { origin: site, cloud: name, release, isLive, commit, folder, linksOut },
      } satisfies Answer;
    }),
  );
}, Effect.provide(FetchHttpClient.layer));

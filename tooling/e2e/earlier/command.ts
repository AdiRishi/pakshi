import type { SiteDefinition } from "@repo/definition";
import { deployPath } from "@repo/definition/hosting";
import { openDeploymentApi } from "@repo/deploy";
import type { Input } from "@repo/module/contract";
import { createStaffClient, type StaffCall } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

interface Door {
  readonly url: string;
  readonly key: string;
}
type Values = Input<StaffCall, "import.check">["entries"][number]["languages"][number]["values"];

/** What the command asks a Runtime for in a deployment and an import. `build-earlier.ts` keeps it as it is now. */
export const openCommand = ({ url, key }: Door) => {
  const headers = { Authorization: `Bearer ${key}` };
  const runtime = openDeploymentApi(url, headers).pipe(Effect.provide(FetchHttpClient.layer));
  const staff = createStaffClient({
    send: (path, init) => fetch(new URL(deployPath + path, url), { ...init, headers }),
  });
  return {
    deploy: (definition: SiteDefinition) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { deployment } = yield* runtime;
          const { accepts } = yield* deployment.status();
          const left = yield* deployment.leftBehind({ payload: definition });
          const { release } = yield* deployment.prepare({ payload: definition });
          const { live } = yield* deployment.activate({ payload: { release } });
          return { accepts, left, live };
        }),
      ),
    lookBeforeBackup: () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const { backup, database } = yield* runtime;
          const { rules, migrations } = yield* backup.about();
          const { unfinished } = yield* database.now();
          return { rules, migrations, unfinished, files: yield* backup.listFiles() };
        }),
      ),
    linkForAccount: (email: string) =>
      Effect.runPromise(
        Effect.flatMap(runtime, ({ deployment }) =>
          deployment.linkForAccount({ payload: { email } }),
        ),
      ),
    import: async (collection: string, values: readonly Values[]) => {
      const { languages } = await staff.call("import.open", { collection });
      const entries = values.map((one) => ({
        id: crypto.randomUUID(),
        languages: [
          {
            language: languages[0],
            values: one,
            seo: { title: null, description: null },
            oldPaths: [],
          },
        ],
      }));
      const run = crypto.randomUUID();
      const checked = await staff.call("import.check", {
        collection,
        entries,
        files: [],
        publish: true,
      });
      const saved = await staff.call("import.save", {
        run,
        collection,
        entries: entries.map((entry) => ({ entry, source: "a file" })),
      });
      const published = await staff.call("import.publish", {
        run,
        collection,
        entries: entries.map(({ id }) => ({ id, languages: [languages[0]], publishedAt: null })),
      });
      return { problems: checked.flatMap(({ problems }) => problems), saved, published };
    },
  };
};

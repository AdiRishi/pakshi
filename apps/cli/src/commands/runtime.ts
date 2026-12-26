import { createVectors, namesOf, workersAddress, writeFinishedRuntime } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import type { Answer } from "../output.ts";
import { readRuntime } from "../runtime.ts";
import { withOwnSite } from "../with-site.ts";

const folder = ".pakshi/runtime";

/** The tools that can upload it, by the file that a project has for each. */
const tools = [
  {
    files: ["alchemy.run.ts"],
    upload: `Add the Worker in ${folder} to alchemy.run.ts, as the guide "Put a site online" shows, and deploy that`,
  },
  {
    files: ["wrangler.jsonc", "wrangler.json", "wrangler.toml"],
    upload: `npx wrangler deploy --config ${folder}/wrangler/wrangler.jsonc`,
  },
];
const otherwise = `(cd ${folder} && npx cf deploy --prebuilt)`;

const findUpload = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  for (const { files, upload } of tools)
    for (const file of files) if (yield* fs.exists(file)) return upload;
  return otherwise;
});

const OnlySearch = Schema.fromJsonString(
  Schema.Struct({ search: Schema.optionalKey(Schema.Json) }),
);

/** Whether the last build has a search. Without a build, the Runtime finds words and no meanings. */
const hasSearch = FileSystem.FileSystem.use((fs) =>
  fs.readFileString(".cloudflare/output/v1/definition.json"),
).pipe(
  Effect.flatMap(Schema.decodeEffect(OnlySearch)),
  Effect.map(({ search }) => search !== undefined),
  Effect.orElseSucceed(() => false),
);

/** For a site that its owner deploys with a tool of their own. */
export const runtime = () =>
  withOwnSite(
    Effect.fnUntraced(function* ({ account, name, visitors = null, address, studio }) {
      const names = namesOf(name);
      const search = yield* hasSearch;
      if (search) yield* createVectors(names.searchIndex, names.mark);
      const settings = {
        account,
        name,
        place: visitors,
        address: address ?? (yield* workersAddress(name)),
        studioAddress: studio ?? (yield* workersAddress(names.runtime)),
        hasSearch: search,
      };
      yield* writeFinishedRuntime(folder, yield* readRuntime, settings);
      const upload = yield* findUpload;
      return {
        text: `Pakshi's Runtime is in ${folder}. Upload it now, and again after each update of Pakshi:\n${upload}\nStudio is then at ${settings.studioAddress}.`,
        data: { folder, upload, studio: settings.studioAddress, address: settings.address },
      } satisfies Answer;
    }),
    "Pakshi Cloud gives a project its Runtime by itself, so there is nothing to upload. Nothing was changed.",
  );

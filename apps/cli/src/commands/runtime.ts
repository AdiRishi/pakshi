import { placeOf } from "@repo/definition/hosting";
import {
  checkLiveFormat,
  createVectors,
  namesOf,
  withModules,
  workersAddress,
  writeFinishedRuntime,
} from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { buildSite } from "../build.ts";
import type { Answer } from "../output.ts";
import { saveProject } from "../project.ts";
import { readRuntime } from "../runtime.ts";
import { withOwnSite } from "../with-site.ts";

const folder = ".pakshi/runtime";

const uploads = `(cd ${folder} && npx cf deploy --prebuilt)
or, with Wrangler: npx wrangler deploy --config ${folder}/wrangler/wrangler.jsonc`;
const withAlchemy = `Add the Worker in ${folder} to alchemy.run.ts, with the bindings and settings that ${folder}/wrangler/wrangler.jsonc lists, and deploy that`;

/** For a site that its owner deploys with a tool of their own. */
export const runtime = () =>
  withOwnSite(
    Effect.fnUntraced(function* (site) {
      const { account, name, visitors, address, studio } = site;
      const code = yield* readRuntime;
      // The files can be made without a sign-in, such as in a CI that only builds.
      yield* checkLiveFormat(name, code.accepts).pipe(
        Effect.catchTag("SignInNeeded", () => Effect.void),
      );
      const names = namesOf(name);
      // Before the build, which only then gives the site its real names.
      if (!site.ownTool) yield* saveProject({ ...site, ownTool: true });
      const { definition, added } = yield* buildSite({ again: true });
      const hasSearch = definition.search !== undefined;
      if (hasSearch) yield* createVectors(names.searchIndex, names.mark);
      const settings = {
        account,
        name,
        place: visitors ?? placeOf(definition.timeZone),
        address: address ?? (yield* workersAddress(name)),
        studioAddress: studio ?? (yield* workersAddress(names.runtime)),
        hasSearch,
      };
      yield* writeFinishedRuntime(folder, withModules(code, added), settings);
      const fs = yield* FileSystem.FileSystem;
      const upload = (yield* fs.exists("alchemy.run.ts")) ? withAlchemy : uploads;
      return {
        text: `Pakshi's Runtime is in ${folder}. Upload it now, and again after each update of Pakshi:\n${upload}\nThen deploy the site, which is built, with your tool. Studio is then at ${settings.studioAddress}.`,
        data: { folder, upload, studio: settings.studioAddress, address: settings.address },
      } satisfies Answer;
    }),
    "Pakshi Cloud gives a project its Runtime by itself, so there is nothing to upload. Nothing was changed.",
  );

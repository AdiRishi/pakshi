import { placeOf } from "@repo/definition/hosting";
import {
  checkLiveFormat,
  createSearchInstance,
  namesOf,
  withModules,
  workersAddress,
  writeFinishedRuntime,
} from "@repo/deploy";
import { buildAddedModules, definitionOf } from "@repo/local";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { buildSite } from "../build.ts";
import { inApp, isApp } from "../existing-app.ts";
import type { Answer } from "../output.ts";
import { stageProject } from "../project.ts";
import { readRuntime } from "../runtime.ts";
import { withOwnSite } from "../with-site.ts";

const folder = ".pakshi/runtime";

const uploads = `(cd ${folder} && npx cf deploy --prebuilt)
or, with Wrangler: npx wrangler deploy --config ${folder}/wrangler/wrangler.jsonc`;
const withAlchemy = `Add the Worker in ${folder} to alchemy.run.ts, with the bindings and settings that ${folder}/wrangler/wrangler.jsonc lists, and deploy that`;

/**
 * What the Runtime has to know of a site in an app. Each framework builds in a form of its own, so this
 * reads src/site.ts and not a build.
 */
const siteInApp = inApp(async (root) => {
  const definition = await definitionOf(root);
  const { code } = await buildAddedModules(root, definition);
  return { definition, added: code };
});

/** For a site that its owner deploys with a tool of their own. */
export const runtime = () =>
  withOwnSite(
    Effect.fnUntraced(function* (site, source) {
      const { account, name, visitors, address, studio } = site;
      const code = yield* readRuntime;
      // The files can be made without a sign-in, such as in a CI that only builds.
      yield* checkLiveFormat(name, code.accepts).pipe(
        Effect.catchTag("SignInNeeded", () => Effect.void),
      );
      const names = namesOf(name);
      const staged = site.ownTool ? null : yield* stageProject({ ...site, ownTool: true }, source);
      const isInApp = yield* isApp;
      const { definition, added } = yield* isInApp
        ? siteInApp
        : buildSite({ again: true, project: staged?.directory });
      if (staged) yield* staged.check;
      const hasSearch = definition.search !== undefined;
      if (hasSearch) yield* createSearchInstance(names.searchIndex, names.mark);
      const settings = {
        account,
        name,
        place: visitors ?? placeOf(definition.timeZone),
        address: address ?? (yield* workersAddress(name)),
        studioAddress: studio ?? (yield* workersAddress(names.runtime)),
        hasSearch,
        visitsWorker: site.visitsWorker ?? null,
      };
      yield* writeFinishedRuntime(folder, withModules(code, added), settings);
      const fs = yield* FileSystem.FileSystem;
      const upload = (yield* fs.exists("alchemy.run.ts")) ? withAlchemy : uploads;
      if (staged) yield* staged.save;
      return {
        text: `Pakshi's Runtime is in ${folder}. Upload it now. Rebuild and upload it whenever you update Pakshi or change a Studio page or its dependencies.\n${upload}\n${isInApp ? "Then deploy the app as you always do" : "Then deploy the site, which is built, with your tool"}. After the first time, \`npx pakshi owner <email>\` invites the first owner to Studio. Studio is then at ${settings.studioAddress}.`,
        data: { folder, upload, studio: settings.studioAddress, address: settings.address },
      } satisfies Answer;
    }),
    "Pakshi Cloud gives a project its Runtime by itself, so there is nothing to upload. Nothing was changed.",
  ).pipe(Effect.scoped);

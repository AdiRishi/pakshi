import { listAccounts } from "@repo/deploy";
import { joinFiles } from "@repo/local";
import * as Effect from "effect/Effect";

import {
  AppRefused,
  describeGenerated,
  describeProblems,
  inApp,
  readProblems,
  readWorker,
} from "../existing-app.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";
import { forCommand } from "../with-site.ts";

/** The only account that this computer can use. With several, only the owner knows which it is. */
const onlyAccount = forCommand(listAccounts).pipe(
  Effect.map((accounts) => (accounts.length === 1 ? (accounts[0]?.id ?? null) : null)),
  Effect.orElseSucceed(() => null),
);

/** Adds Pakshi to the app in this folder. Lists file changes and the remaining setup steps. */
export const join = Effect.gen(function* () {
  yield* readManifest.pipe(
    Effect.mapError(
      () =>
        new AppRefused({
          reason:
            "Install Pakshi in the app first: npm install pakshi && npm install -D @pakshi/cli. Then run this again in the folder with its package.json.",
        }),
    ),
  );
  const app = yield* readWorker;
  const account = app.account ?? (yield* onlyAccount);
  const { created, generated } = yield* inApp((root) => joinFiles(root, app, account));
  const { problems, howToStart } = yield* readProblems(app);
  const written = generated.status === "unchanged" ? created : [...created, generated.file];
  const text = [
    ...(created.length ? [`Created ${created.join(", ")}.`] : []),
    describeGenerated(generated),
    ...(account === null
      ? [
          'Write the ID of the Cloudflare account into pakshi.json before you go online, as "account": "...". `npx cf auth whoami` shows it.',
        ]
      : []),
    problems.length
      ? `Now change this yourself:\n\n${describeProblems(problems)}\n\`npx pakshi check\` says what is still missing.`
      : "Nothing is left to change.",
    howToStart,
    "To go online, upload Pakshi's Runtime first, and then deploy the app as you always do. `npx pakshi runtime` makes it, and says how.",
  ].join("\n\n");
  return {
    text,
    data: {
      written,
      generated: { ...generated },
      problems: problems.map((problem) => ({ ...problem })),
    },
  } satisfies Answer;
});

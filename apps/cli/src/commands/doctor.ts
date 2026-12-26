import * as Effect from "effect/Effect";

import { compareBlocks } from "../blocks/compare.ts";
import { isMarked } from "../blocks/join.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";

export const doctor = Effect.gen(function* () {
  yield* readManifest;
  const { files, missing } = yield* compareBlocks;
  const news = files.filter(({ isNews }) => isNews);
  const marked = files.filter(({ mine }) => mine !== null && isMarked(mine));
  const lines = [
    ...marked.map(({ path }) => `${path} still has places marked with <<<<<<<. Decide them.`),
    ...news.map(
      ({ path, isChanged }) =>
        `Pakshi has a newer ${path}.${isChanged ? " You have changed yours, and an update joins both." : ""}`,
    ),
    ...missing.map((name) => `Pakshi has a new file for your blocks, ${name}.`),
  ];
  const hasNews = news.length + missing.length > 0;
  return {
    text: lines.length
      ? `${lines.join("\n")}${hasNews ? "\n\nRun `npx pakshi update`." : ""}`
      : "The copied blocks have everything that this version of Pakshi has.",
    data: {
      marked: marked.map(({ path }) => path),
      newer: news.map(({ path, isChanged }) => ({ path, isChanged })),
      missing,
    },
  } satisfies Answer;
});

import * as Effect from "effect/Effect";

import { compareBlocks, describeBehind } from "../blocks/compare.ts";
import { nothingCopied } from "../blocks/nothing-copied.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";

export const doctor = Effect.gen(function* () {
  yield* readManifest;
  const { files, missing } = yield* compareBlocks;
  if (!files.length) return nothingCopied;
  const pathsOf = (which: "isMarked" | "behind" | "isNews") =>
    files.filter((file) => file[which]).map(({ path }) => path);
  const [marked, behind, newer] = [pathsOf("isMarked"), pathsOf("behind"), pathsOf("isNews")];
  const gone = files.filter(({ mine }) => mine === null).map(({ path }) => path);
  const changed = new Set(files.filter(({ isChanged }) => isChanged).map(({ path }) => path));
  const lines = [
    ...marked.map((path) => `${path} still has places marked with <<<<<<<. Decide them.`),
    ...files.flatMap(({ path, behind }) => (behind ? [describeBehind(path, behind)] : [])),
    ...gone.map(
      (path) =>
        `${path} isn't there. If you moved it, write its new path into pakshi.blocks.json. If you deleted it, nothing brings it back.`,
    ),
    ...newer.map(
      (path) =>
        `Pakshi has a newer ${path}.${changed.has(path) ? " You have changed yours, and an update joins both." : ""}`,
    ),
    ...missing.map(({ path }) => `Pakshi has a new file for your blocks, ${path}.`),
  ];
  const hasNews = newer.length + missing.length > 0;
  return {
    text: lines.length
      ? `${lines.join("\n")}${hasNews ? "\n\nRun `npx pakshi update`." : ""}`
      : "The copied blocks have everything that this version of Pakshi has.",
    data: { marked, behind, gone, newer, missing: missing.map(({ path }) => path) },
  } satisfies Answer;
});

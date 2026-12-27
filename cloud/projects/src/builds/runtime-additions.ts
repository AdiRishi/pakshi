import {
  addedModulesFile,
  noAddedModules,
  studioPagesJson,
  studioPagesModule,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ProjectRefused } from "../outcome.ts";
import { Platform, type Project } from "../platform.ts";
import { readFile } from "./store.ts";

const readPages = Schema.decodeOption(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);

function onlyStudioPages(code: string) {
  if (code === noAddedModules) return true;
  const json = studioPagesJson(code);
  if (json === null) return false;
  const pages = readPages(json);
  return Option.isSome(pages) && studioPagesModule(pages.value) === code;
}

export const readRuntimeAdditions = Effect.fnUntraced(function* (project: Project, hash: string) {
  const bytes = yield* readFile(project, hash);
  // Preserve a leading BOM and reject invalid UTF-8 so the uploaded bytes match the reviewed file.
  const code = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
    catch: () => new ProjectRefused({ reason: `Rebuild ${addedModulesFile} as UTF-8.` }),
  });
  const { approvedRuntimeAdditions, prefix } = yield* Platform;
  if (approvedRuntimeAdditions?.includes(hash) || onlyStudioPages(code)) return code;
  return yield* new ProjectRefused({
    reason: `The organization has not approved ${addedModulesFile} (SHA-256 ${hash}). This hash may belong to an earlier build. Ask the operator to review .cloudflare/output/v1/${addedModulesFile} from the build that produced it and independently verify the file's SHA-256. To approve it, run \`npx @pakshi/cli host --name ${prefix} --approved-runtime-additions <hashes>\` with the full comma-separated list. Include prior approvals needed for rollout or recovery, then retry.`,
  });
});

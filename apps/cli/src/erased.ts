import { Account, AccountId, openToBackUp } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openBackupCalls } from "./cloud/runtime.ts";
import { onProject } from "./cloud/site.ts";

class WrongCloud extends Schema.TaggedError<WrongCloud, { readonly brand: unique symbol }>()(
  "WrongCloud",
  {
    message: Schema.String,
  },
) {}

/** Consult the source again even for a copy downloaded before someone asked to be erased. */
export const readErasures = Effect.fnUntraced(function* ({
  site,
  account,
}: {
  site: string;
  account: string;
}) {
  if (Option.isSome(Schema.decodeOption(AccountId)(account)))
    return yield* Effect.flatMap(openToBackUp(site), (source) => source.runtime.erased).pipe(
      Effect.provideService(Account, { id: account }),
    );
  return yield* onProject(
    site,
    Effect.fnUntraced(function* (project) {
      if (new URL(project.site).host !== account)
        return yield* new WrongCloud({
          message: `Sign in to ${account} to check which people and files were erased from ${site}.`,
        });
      const source = yield* openBackupCalls(
        project.cloud.data.openErasureDoor({ params: project.params }),
      );
      return yield* source.erased;
    }),
  );
});

export function missingFiles({
  erasedFiles,
  missing,
}: {
  erasedFiles: readonly string[];
  missing: readonly string[];
}) {
  return [
    ...(erasedFiles.length
      ? [`These files were erased and stay out of the restore: ${erasedFiles.join(", ")}.`]
      : []),
    ...(missing.length
      ? [`These files were already missing on the site: ${missing.join(", ")}.`]
      : []),
  ];
}

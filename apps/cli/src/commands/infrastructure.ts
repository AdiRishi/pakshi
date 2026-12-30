import { Account, AccountId, Cloudflare, SiteName } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { InstallationName } from "../hosted-workers.ts";
import { Applied, stateWorker } from "../infra/contract.ts";
import { inspectState, InstallationError, runStack } from "../infra/run.ts";
import type { Answer } from "../output.ts";
import { SignInLayer } from "../sign-in.ts";

export interface TargetFlags {
  readonly account: string;
  readonly host: string | null;
  readonly site: string | null;
  readonly confirm: string | null;
}

export const access = Cloudflare.layer.pipe(
  Layer.provideMerge(SignInLayer),
  Layer.provide(FetchHttpClient.layer),
);

export const installation = Effect.fnUntraced(function* (
  { account, host, site, confirm }: TargetFlags,
  previewOnly = false,
) {
  if (!Schema.is(AccountId)(account))
    return yield* new InstallationError({ message: "Give --account the Cloudflare account ID." });
  const kind = host !== null ? "host" : "site";
  const name = host ?? site;
  if (
    !name ||
    (host !== null && site !== null) ||
    !Schema.is(kind === "host" ? InstallationName : SiteName)(name)
  )
    return yield* new InstallationError({
      message: "Give either --host the installation name or --site the standalone site name.",
    });
  const worker = stateWorker(kind, name);
  if (worker.length > 54)
    return yield* new InstallationError({
      message:
        "Choose a shorter installation name with --site (up to 36 characters). Your site name stays unchanged.",
    });
  const confirmed = confirm !== null;
  if (confirmed && (previewOnly || confirm !== worker))
    return yield* new InstallationError({
      message:
        "Run the command without --confirm to preview the installation and check its state Worker name.",
    });

  const state = yield* inspectState(worker).pipe(Effect.provideService(Account, { id: account }));
  const target = `--account ${account} --${kind} ${name}`;
  return { account, kind, name, worker, confirmed, state, target } as const;
});

export const upgrade = Effect.fnUntraced(function* (flags: TargetFlags) {
  const { account, kind, name, worker, confirmed, state, target } = yield* installation(flags);
  if (state === "create")
    return yield* new InstallationError({ message: `There is no state Worker ${worker}.` });
  const command = `npx @pakshi/cli infra upgrade ${target} --confirm ${worker}`;
  if (state === "upgrade" && confirmed) {
    const result = yield* runStack({ stack: "upgrade", account, kind, name }, Applied);
    if ("error" in result)
      return yield* new InstallationError({
        message: `Could not upgrade ${worker}. Check Workers Scripts and Secrets Store access and try again.`,
      });
  }
  const preview = state === "upgrade" && !confirmed;
  return {
    text:
      state === "keep"
        ? `State Worker ${worker} is current.`
        : preview
          ? `Upgrade only the state Worker ${worker} in account ${account}. To proceed, run \`${command}\`.`
          : `Upgraded state Worker ${worker} in account ${account}.`,
    data: { account, kind, name, worker, confirmed, state, ...(preview && { command }) },
  } satisfies Answer;
}, Effect.provide(access));

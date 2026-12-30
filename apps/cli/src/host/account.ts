import { listKeys, listNamespaces } from "@distilled.cloud/cloudflare/kv";
import { listNamespaces as listArtifactNamespaces } from "@distilled.cloud/cloudflare/unstable/artifacts";
import { getLegacyScriptAndVersionSettings } from "@distilled.cloud/cloudflare/workers";
import { listDispatchNamespaces } from "@distilled.cloud/cloudflare/workers-for-platforms";
import { getWorkflow } from "@distilled.cloud/cloudflare/workflows";
import { listZones } from "@distilled.cloud/cloudflare/zones";
import { Installation } from "@repo/cloud-contract/installation";
import { Account, AccountId, addressBinding, checkOwner, Hostname, lookAtSite } from "@repo/deploy";
import { call, findBucket, listSearchInstances, orNull, requestIn } from "@repo/deploy/shared";
import { Prompt } from "effect/cli";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { namesFor, Organization } from "../hosted-workers.ts";
import { HostError } from "./questions.ts";

const Zone = Schema.Struct({
  id: AccountId,
  name: Hostname,
  account: Schema.Struct({ id: AccountId, name: Schema.optionalKey(Schema.String) }),
});

export const zonesOfToken = Effect.fnUntraced(function* (interactive: boolean) {
  const id = yield* Config.String("CLOUDFLARE_ACCOUNT_ID").pipe(Config.withDefault(null));
  const zones: (typeof Zone.Type)[] = [];
  for (let page = 1; ; page++) {
    const found = yield* call({
      doing: "find the active zone for Pakshi",
      permission: "Zone: Read",
      operation: Effect.map(
        listZones({ status: "active", page, perPage: 50, ...(id && { account: { id } }) }),
        (response) => response.result,
      ),
      answer: Schema.Array(Zone),
    });
    zones.push(...found);
    if (found.length < 50) break;
  }
  const accounts = new Map(zones.map(({ account }) => [account.id, account.name]));
  const first = zones[0];
  if (!first || (id && !accounts.has(id)))
    return yield* new HostError({
      message: "Your Cloudflare sign-in has no active zone in the selected account.",
    });
  let account = id || first.account.id;
  if (!id && accounts.size > 1) {
    if (!interactive)
      return yield* new HostError({ message: "Set CLOUDFLARE_ACCOUNT_ID to choose one account." });
    account = yield* Prompt.run(
      Prompt.Select({
        message: "Which Cloudflare account will host Pakshi?",
        choices: Array.from(accounts, ([value, name]) => ({
          title: name ?? value,
          value,
          description: value,
        })),
      }),
    );
  }
  return { account, zones: zones.filter((zone) => zone.account.id === account) };
});

export const occupied = (name: string) =>
  new HostError({
    message: `${name} is already in use. Choose another name or domain for this installation.`,
  });

const Binding = Schema.Struct({
  name: Schema.String,
  type: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  json: Schema.optionalKey(Schema.Unknown),
  outbound: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ worker: Schema.Struct({ service: Schema.String }) })),
  ),
});
export const settings = Effect.fnUntraced(function* (name: string) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `read the settings of ${name}`,
      permission: "Workers Scripts: Edit",
      operation: getLegacyScriptAndVersionSettings({ accountId: id, scriptName: name }),
      answer: Schema.Struct({ bindings: Schema.Array(Binding) }),
    }),
  );
  return found && new Map(found.bindings.map((binding) => [binding.name, binding]));
});

export const installed = Effect.fnUntraced(function* (prefix: string) {
  const worker = `${prefix}-engine`;
  const bindings = yield* settings(worker);
  if (!bindings) return null;
  const saved = yield* Schema.decodeUnknownEffect(Installation)(
    bindings.get("INSTALLATION")?.json,
  ).pipe(Effect.mapError(() => occupied(worker)));
  if (saved.prefix !== prefix || saved.edge !== namesFor(prefix).edge)
    return yield* occupied(worker);
  const values = yield* Schema.decodeUnknownEffect(Organization)(
    bindings.get("ORGANIZATION")?.json,
  ).pipe(Effect.mapError(() => occupied(worker)));
  if (bindings.get("ACCOUNT")?.text !== (yield* Account).id) return yield* occupied(worker);
  return { ...saved, values, hasToken: bindings.get("TOKEN")?.type === "secret_text" };
});

const Directory = Schema.Struct({ id: Schema.String, title: Schema.String });
export const checkWebsite = Effect.fnUntraced(function* (prefix: string, updating: boolean) {
  const website = `${prefix}-website`;
  const site = yield* lookAtSite(website);
  yield* checkOwner(site);
  if (!updating && (site.site || site.runtime)) return yield* occupied(website);
  return {
    website,
    live: !!site.site?.label,
    main: site.runtime?.live?.bindings?.find((binding) => binding.name === addressBinding)?.text,
  };
});

const edgeWorkflow = Effect.fnUntraced(function* (
  accountId: string,
  workflowName: string,
  edge: string,
  className: string,
) {
  const workflow = yield* orNull(
    call({
      doing: `check the workflow ${workflowName}`,
      permission: "Workers Scripts: Edit",
      operation: getWorkflow({ accountId, workflowName }),
      answer: Schema.Struct({ scriptName: Schema.String, className: Schema.String }),
    }),
  );
  if (workflow && (workflow.scriptName !== edge || workflow.className !== className))
    return yield* occupied(workflowName);
  return workflow;
});

export const checkAccount = Effect.fnUntraced(function* (
  prefix: string,
  saved: Effect.Success<ReturnType<typeof installed>>,
) {
  const { id } = yield* Account;
  const { edge, sites, runtimes, siteCandidates, previews, builds } = namesFor(prefix);
  const website = `${prefix}-website`;
  const { worker, spaces, bucket, workflows, backups, directories } = yield* Effect.all(
    {
      worker: settings(edge),
      spaces: call({
        doing: "check Workers for Platforms",
        permission: "Workers Scripts: Edit",
        operation: Effect.map(listDispatchNamespaces({ accountId: id }), (page) => page.result),
        answer: Schema.Array(Schema.Struct({ namespaceName: Schema.String })),
      }),
      bucket: findBucket(builds),
      backups: edgeWorkflow(id, `${prefix}-backups`, edge, "NightlyBackup"),
      workflows: edgeWorkflow(id, `${prefix}-workflows`, edge, "ProjectWorkflow"),
      directories: call({
        doing: "look for the directory of sites",
        permission: "Workers KV Storage: Edit",
        operation: Effect.map(
          listNamespaces({ accountId: id, perPage: 1000 }),
          (page) => page.result,
        ),
        answer: Schema.Array(Directory),
      }),
      search: listSearchInstances,
      logs: requestIn({ site: website, runtime: edge }, crypto.randomUUID()),
      source: call({
        doing: "check access to the source of projects",
        permission: "Artifacts: Edit",
        operation: listArtifactNamespaces({ accountId: id }),
        answer: Schema.Unknown,
      }),
    },
    { concurrency: 5 },
  );
  if (worker && (!saved || worker.get("INSTALLATION")?.text !== prefix))
    return yield* occupied(edge);
  if (backups && !saved) return yield* occupied(`${prefix}-backups`);
  if (workflows && !saved) return yield* occupied(`${prefix}-workflows`);
  const directory = directories.find((d) => d.title === `${prefix}-directory`)?.id;
  if (saved && directory !== saved.directory)
    return yield* new HostError({
      message:
        "The directory of sites is missing or has changed. Check the engine's DIRECTORY binding before updating.",
    });
  if (!saved && directory) {
    const keys = yield* call({
      doing: "check whether the directory already has sites",
      permission: "Workers KV Storage: Edit",
      operation: Effect.map(
        listKeys({ accountId: id, namespaceId: directory, limit: 10 }),
        (page) => page.result,
      ),
      answer: Schema.Array(Schema.Unknown),
    });
    if (keys.length) return yield* occupied(`${prefix}-directory`);
  }
  if (!directory) {
    if (bucket) return yield* occupied(builds);
    const conflict = spaces.find((space) =>
      [sites, runtimes, siteCandidates, previews].includes(space.namespaceName),
    );
    if (conflict) return yield* occupied(conflict.namespaceName);
  }
  return { directory, hasBuilds: bucket !== null, edge: worker };
});

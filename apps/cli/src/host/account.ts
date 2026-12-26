import { Installation } from "@repo/cloud-contract/installation";
import {
  Account,
  AccountId,
  addressBinding,
  checkOwner,
  findWorkflow,
  Hostname,
  lookAtSite,
} from "@repo/deploy";
import { at, call, findBucket, listVectors, orNull, requestIn } from "@repo/deploy/shared";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { namesFor, Organization } from "../hosted-workers.ts";
import { HostError } from "./questions.ts";

const Zone = Schema.Struct({
  id: AccountId,
  name: Hostname,
  account: Schema.Struct({ id: AccountId }),
});

export const zonesOfToken = Effect.gen(function* () {
  const id = yield* Config.String("CLOUDFLARE_ACCOUNT_ID").pipe(Config.withDefault(null));
  const zones = yield* call({
    doing: "find the active zone for Pakshi",
    permission: "Zone: Read",
    method: "GET",
    path: at`/zones`,
    query: { status: "active", per_page: "50", ...(id && { "account.id": id }) },
    answer: Schema.Array(Zone),
  });
  const account = zones[0]?.account.id;
  if (!account || (id && id !== account) || zones.some((zone) => zone.account.id !== account))
    return yield* new HostError({
      message:
        "Give the token access to one active zone in one account. Set CLOUDFLARE_ACCOUNT_ID to choose an account.",
    });
  return { account, zones };
});

export const occupied = (name: string) =>
  new HostError({
    message: `${name} is already in use. Choose another name or domain for this installation.`,
  });

const Binding = Schema.Struct({
  name: Schema.String,
  text: Schema.optionalKey(Schema.String),
  json: Schema.optionalKey(Schema.Unknown),
});
const settings = Effect.fnUntraced(function* (name: string) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `read the settings of ${name}`,
      permission: "Workers Scripts: Edit",
      method: "GET",
      path: at`/accounts/${id}/workers/scripts/${name}/settings`,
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
  return { ...saved, values };
});

const Directory = Schema.Struct({ id: Schema.String, title: Schema.String });
export const createDirectory = Effect.fnUntraced(function* (name: string) {
  const { id } = yield* Account;
  return (yield* call({
    doing: "make the directory of sites",
    permission: "Workers KV Storage: Edit",
    method: "POST",
    path: at`/accounts/${id}/storage/kv/namespaces`,
    body: { title: `${name}-directory` },
    answer: Directory,
  })).id;
});

export const checkAccount = Effect.fnUntraced(function* (
  prefix: string,
  saved: Effect.Success<ReturnType<typeof installed>>,
) {
  const { id } = yield* Account;
  const { edge, sites, runtimes, siteCandidates, previews, builds } = namesFor(prefix);
  const website = `${prefix}-website`;
  const { worker, site, spaces, bucket, workflows, backups, directories } = yield* Effect.all(
    {
      worker: settings(edge),
      site: lookAtSite(website),
      spaces: call({
        doing: "check Workers for Platforms",
        permission: "Workers Scripts: Edit",
        method: "GET",
        path: at`/accounts/${id}/workers/dispatch/namespaces`,
        answer: Schema.Array(Schema.Struct({ namespace_name: Schema.String })),
      }),
      bucket: findBucket(builds),
      backups: findWorkflow(`${prefix}-backups`),
      workflows: findWorkflow(`${prefix}-workflows`),
      directories: call({
        doing: "look for the directory of sites",
        permission: "Workers KV Storage: Edit",
        method: "GET",
        path: at`/accounts/${id}/storage/kv/namespaces`,
        query: { per_page: "1000" },
        answer: Schema.Array(Directory),
      }),
      vectors: listVectors,
      logs: requestIn({ site: website, runtime: edge }, crypto.randomUUID()),
      source: call({
        doing: "check access to the source of projects",
        permission: "Artifacts: Edit",
        method: "GET",
        path: at`/accounts/${id}/artifacts/namespaces`,
        answer: Schema.Unknown,
      }),
    },
    { concurrency: 5 },
  );
  yield* checkOwner(site);
  if (!saved && (site.site || site.runtime)) return yield* occupied(website);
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
      method: "GET",
      path: at`/accounts/${id}/storage/kv/namespaces/${directory}/keys`,
      query: { limit: "10" },
      answer: Schema.Array(Schema.Unknown),
    });
    if (keys.length) return yield* occupied(`${prefix}-directory`);
  }
  if (!directory) {
    if (bucket) return yield* occupied(builds);
    const conflict = spaces.find((space) =>
      [sites, runtimes, siteCandidates, previews].includes(space.namespace_name),
    );
    if (conflict) return yield* occupied(conflict.namespace_name);
  }
  return {
    directory,
    website,
    live: !!site.site?.label,
    main: site.runtime?.live?.bindings?.find((binding) => binding.name === addressBinding)?.text,
  };
});

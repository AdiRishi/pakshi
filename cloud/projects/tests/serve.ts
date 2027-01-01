import type { IncomingMessage } from "node:http";
import { text } from "node:stream/consumers";

import { accountId, noteState } from "@repo/testing/cloudflare";
import { doBusiness, fillShop } from "@repo/testing/cloudflare/shop-data";
import * as Schema from "effect/Schema";

import { openEngine } from "../src/index.ts";
import { bindingsDomain, bindingsOver, bringAlong } from "./bindings.ts";
import { fakeCloud, scriptOf } from "./fake-cloud.ts";
import { installation } from "./installation.ts";
import { answerPassedOn, listen } from "./listen.ts";
import { buildOf, runtimeOf } from "./project.ts";

/** What `passOn` has to pass on, so that nothing reaches the internet. */
const outside = [
  bindingsDomain,
  "cloudflare.com",
  "artifacts.cloudflare.net",
  "cloudflare-dns.com",
  installation.sitesDomain,
];

const outsidePath = "/outside";
const Outside = Schema.fromJsonString(
  Schema.Struct({
    /** TXT records that somebody sets. */
    records: Schema.optionalKey(
      Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
    ),
    /** What Cloudflare finds out about all customers' hostnames. */
    hostnames: Schema.optionalKey(Schema.String),
    /** Who works in the Studio of the project with this name from now on. */
    staff: Schema.optionalKey(
      Schema.Struct({ project: Schema.String, emails: Schema.Array(Schema.String) }),
    ),
    /** What stays at payment companies when this project goes. */
    webhooks: Schema.optionalKey(
      Schema.Struct({
        project: Schema.String,
        entries: Schema.Array(
          Schema.Struct({ provider: Schema.String, account: Schema.String, url: Schema.String }),
        ),
      }),
    ),
    /** A time from which Cloudflare still knows the records of all projects. They have changed since then. */
    history: Schema.optionalKey(Schema.DateFromString),
  }),
);

/**
 * An installation with a Runtime, for code in another process, such as a Worker or the `pakshi`
 * command. `passOn` sends their requests here.
 */
export async function serveFakeCloud() {
  const account = fakeCloud();
  const runtime = runtimeOf("first");
  const settings = { installation, account: accountId, token: account.token };
  await openEngine({
    ...settings,
    ...bindingsOver(account.fetch),
    runtime: bringAlong(runtime),
    fetch: account.fetch,
  }).listRuntimes();

  /** What happens outside of Pakshi Cloud: at a DNS provider, and at a payment company. */
  const happen = async (request: IncomingMessage) => {
    const {
      records = [],
      hostnames,
      webhooks,
      staff,
      history,
    } = await Schema.decodePromise(Outside)(await text(request));
    for (const { name, value } of records) account.texts.set(name, value);
    if (hostnames) for (const found of account.hostnames.values()) found.status = hostnames;
    if (webhooks) {
      const database = account.databases.get(scriptOf.runtime(webhooks.project));
      if (!database) throw new Error("Missing project database");
      database.webhooks = webhooks.entries;
    }
    if (staff)
      for (const [key, database] of account.databases)
        if (key === scriptOf.runtime(staff.project)) database.owners = staff.emails;
    if (history)
      for (const database of account.databases.values()) {
        const { sql, past, releases } = database;
        const [definition] = releases;
        if (!definition || past.length || sql.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get())
          continue;
        fillShop(sql, account.files, 5, definition);
        noteState(database, history.getTime());
        doBusiness(sql, 1);
      }
    return new Response(null, { status: 204 });
  };
  const server = await listen(async (request) => {
    if (request.url === outsidePath) return happen(request);
    if (request.url === "/limits") return new Response(account.directory.get("limits"));
    return answerPassedOn(request, account.fetch);
  });
  return {
    account,
    bookings(project: string) {
      const database = account.databases.get(scriptOf.runtime(project));
      if (!database) throw new Error("Missing project database");
      return database.sql.prepare("SELECT person, night FROM bookings ORDER BY person").all();
    },
    address: server.address,
    domains: outside,
    /** For `standIn` of `cloud/engine`. The version of the Runtime is there from the start. */
    engine: { ...settings, version: runtime.version },
    /** The secrets of the Cloud site. */
    secrets: {
      ADMINISTRATOR: "ada@acme.example",
      SITES_DOMAIN: installation.sitesDomain,
    },
    stop: () => {
      server.stop();
      account.stop();
    },
  };
}

/** What the `pakshi` command has of a build whose home page says `page`, as text for another process. */
export function packedBuild(page: string, change?: Parameters<typeof buildOf>[1]) {
  const { manifest, files } = buildOf(page, change);
  return {
    manifest: JSON.stringify(manifest),
    files: Object.fromEntries(
      [...files].map(([hash, bytes]) => [hash, Buffer.from(bytes).toString("base64")]),
    ),
  };
}

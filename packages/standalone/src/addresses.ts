import * as Schema from "effect/Schema";

import type { Host } from "./host.ts";
import type { Query } from "./store.ts";

/** Where visitors find the site. Payments return to the main address and links in email use it. */
export interface Addresses {
  readonly main: string;
  readonly others: readonly string[];
}

const readAddresses = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ origin: Schema.String, main: Schema.Int })),
);

export const originOf = (hostname: string) => "https://" + hostname;

/**
 * Tells the Runtime which addresses the site has now. Cloudflare knows every hostname, also
 * one that was added or removed in the dashboard. Without its main one, the site falls back to
 * the address it was deployed on.
 */
export async function syncAddresses(
  host: Host,
  query: Query,
  hold: () => Promise<void>,
  chosen?: string,
): Promise<Addresses> {
  const attached = await host.hostnames.list();
  const origins = [...attached.map(originOf), host.site];
  const saved = readAddresses(await query("SELECT origin, main FROM runtime_addresses"));
  const wanted = chosen ?? saved.find(({ main }) => main === 1)?.origin;
  const main = wanted !== undefined && origins.includes(wanted) ? wanted : host.site;
  const list = JSON.stringify(origins);
  // Another deployment or command can have changed the list since.
  await hold();
  await query(
    `INSERT INTO runtime_addresses SELECT value, value = ?2 FROM json_each(?1) WHERE true
      ON CONFLICT DO UPDATE SET main = excluded.main`,
    list,
    main,
  );
  await query(
    "DELETE FROM runtime_addresses WHERE origin NOT IN (SELECT value FROM json_each(?))",
    list,
  );
  return { main, others: origins.filter((origin) => origin !== main) };
}

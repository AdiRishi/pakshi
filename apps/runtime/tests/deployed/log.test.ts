import { StaffCallFailed } from "@repo/staff-client";
import { afterEach, expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { listing, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

afterEach(() => vi.restoreAllMocks());

/** Everything that the Runtime writes, as Cloudflare would keep it. */
function readLog() {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation(
      (...all) => void lines.push(JSON.stringify(all[0])),
    );
  return { lines, read: () => lines.map((line) => JSON.parse(line)) };
}

it("finds what broke by the ID that somebody saw, and tells nothing that was saved", async () => {
  await openSite(
    siteOf({ collections: { guests: { made: "records", fields: { name: { kind: "text" } } } } }),
  );
  const olga = await openAsOwner();
  const guest = { collection: "guests", id: "asha-rao" };
  await olga.call("records.create", { ...guest, values: { name: "Asha Rao" } });
  // What SQLite and JSON say about this has the value in it.
  await rows(`UPDATE records_guests SET more = 'asha@home.example, +230 5742 1186'`);
  const { lines, read } = readLog();

  const failed = await olga.call("records.open", guest).catch((error: Error) => error);
  if (!(failed instanceof StaffCallFailed)) throw new Error("It opened.");
  const own = read().filter(({ request }) => request === failed.request);
  expect(own).toContainEqual(
    expect.objectContaining({
      level: "error",
      operation: "records.open",
      release: 1,
      error: "SchemaError",
      at: expect.arrayContaining([expect.stringContaining("records.open")]),
    }),
  );
  expect(own).toContainEqual(
    expect.objectContaining({
      level: "info",
      what: "Request",
      door: "studio",
      method: "POST",
      operation: "records.open",
      status: 200,
      ms: expect.any(Number),
    }),
  );

  const refused = { ...listing, collection: "guests", show: "all", where: { wrong: 1 } } as const;
  await expect(olga.call("records.list", { ...refused, search: "asha" })).rejects.toThrow("wrong");
  expect(read()).toContainEqual(
    expect.objectContaining({ operation: "records.list", code: "invalid" }),
  );
  await onSite("/pakshi/files/asha-rao/secret.jpg?key=asha");
  expect(read()).toContainEqual(
    expect.objectContaining({ door: "site", route: expect.stringContaining(":id") }),
  );
  expect(lines.join("\n")).not.toMatch(/asha|rao|home\.example|5742|secret/iu);
});

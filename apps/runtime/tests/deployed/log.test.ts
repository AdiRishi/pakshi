import { inspect } from "node:util";

import { StaffCallFailed } from "@repo/staff-client";
import { afterEach, expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { listing, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

afterEach(() => vi.restoreAllMocks());

function captureLog() {
  const lines: unknown[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(...args));
  return lines;
}

it("links a failed request to its logs without exposing guest data", async () => {
  await openSite(
    siteOf({ collections: { guests: { made: "records", fields: { name: { kind: "text" } } } } }),
  );
  const olga = await openAsOwner();
  const guest = { collection: "guests", id: "asha-rao" };
  await olga.call("records.create", { ...guest, values: { name: "Asha Rao" } });
  // What SQLite and JSON say about this has the value in it.
  await rows(`UPDATE records_guests SET more = 'asha@home.example, +230 5742 1186'`);
  const lines = captureLog();

  const failed = await olga.call("records.open", guest).catch((error: Error) => error);
  if (!(failed instanceof StaffCallFailed)) throw new Error("It opened.");
  expect(failed.request).toMatch(/\S/u);
  expect(lines).toContainEqual(
    expect.objectContaining({
      request: failed.request,
      level: "error",
      operation: "records.open",
      release: 1,
      error: "SchemaError",
      at: expect.arrayContaining([expect.stringContaining("records.open")]),
    }),
  );
  expect(lines).toContainEqual(
    expect.objectContaining({
      request: failed.request,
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
  await expect(olga.call("records.list", { ...refused, search: "asha" })).rejects.toMatchObject({
    code: "invalid",
  });
  expect(lines).toContainEqual(
    expect.objectContaining({ operation: "records.list", code: "invalid" }),
  );
  await onSite("/pakshi/files/asha-rao/secret.jpg?key=asha");
  expect(lines).toContainEqual(
    expect.objectContaining({ door: "site", route: expect.stringContaining(":id") }),
  );
  expect(inspect(lines, { depth: null, maxArrayLength: null, maxStringLength: null })).not.toMatch(
    /asha|rao|home\.example|5742|secret/iu,
  );
});

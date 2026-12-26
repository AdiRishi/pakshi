import { guarded } from "@repo/module/host";
import { StaffCallFailed } from "@repo/staff-client";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import { afterEach, expect, it, vi } from "vitest";

import { rows } from "../support/database.ts";
import { listing, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

afterEach(() => vi.restoreAllMocks());

/** Everything that the Runtime writes, as Cloudflare would keep it. */
function readLog() {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation(
      (...all) => void lines.push(all.map(String).join(" ")),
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
  expect(own).toMatchObject([
    { level: "error", what: "A call failed", operation: "records.open", release: 1 },
    {
      level: "info",
      what: "Request",
      door: "studio",
      method: "POST",
      operation: "records.open",
      status: 200,
      ms: expect.any(Number),
    },
  ]);
  expect(own[0].error).toBe("SchemaError");
  expect(own[0].at[0]).toContain("records.open");

  const refused = { ...listing, collection: "guests", show: "all", where: { wrong: 1 } } as const;
  await expect(olga.call("records.list", { ...refused, search: "asha" })).rejects.toThrow("wrong");
  expect(read().at(-1)).toMatchObject({ operation: "records.list", code: "invalid" });
  await onSite("/pakshi/files/asha-rao/secret.jpg?key=asha");
  expect(read().at(-1)).toMatchObject({ door: "site", route: expect.stringContaining(":id") });
  expect(lines.join("\n")).not.toMatch(/asha|rao|home\.example|5742|secret/iu);
});

it("lets no value into a trace", async () => {
  const told: unknown[] = [];
  const recording = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      told.push(options.name);
      const [attribute, end] = [span.attribute.bind(span), span.end.bind(span)];
      span.attribute = (key, value) => {
        told.push([key, value]);
        attribute(key, value);
      };
      span.end = (at, exit) => {
        told.push(JSON.stringify(exit), String(exit._tag === "Failure" && exit.cause));
        end(at, exit);
      };
      return span;
    },
  });
  await Effect.die(new Error("There is no Asha Rao.")).pipe(
    Effect.withSpan("records.open", {
      attributes: { "http.route": "/pakshi/files/:id", "url.full": "https://a.example/?q=asha" },
    }),
    Effect.withSpan("Asha Rao"),
    Effect.provideService(Tracer.Tracer, guarded(recording)),
    Effect.runPromiseExit,
  );
  expect(told).toContainEqual(["http.route", "/pakshi/files/:id"]);
  expect(told).toContain("records.open");
  expect(JSON.stringify(told)).not.toMatch(/asha/iu);
});

import assert from "node:assert/strict";

import { rollback } from "@repo/standalone";
import type * as Schema from "effect/Schema";

import { onEachHost, bundle, calendar, records, seal } from "./host.ts";

await onEachHost(
  "a release needs the old storage keys to rename fields and can roll back without losing them",
  async (context, account) => {
    const { publish, open, operate, write } = await account(context);
    const text = { type: "text" } as const;
    const walks = (fields: Schema.JsonObject) => calendar({ walks: { publishing: true, fields } });
    const bookings = (fields: Record<string, { type: string; key?: string }>) =>
      records({ bookings: { fields } });
    const original = [walks({ meetingPoint: text }), bookings({ guest: text })];
    const first = await publish(seal("members", { modules: original }));
    await write("walks", { meetingPoint: "Clock tower" });
    await operate("data/bookings.create", {
      key: "first",
      values: { guest: "Ada" },
    });
    const list = async (path: string, query: Schema.JsonObject) =>
      (await operate(path, query)).json();
    const drafts = () => list("content/list", { collection: "walks", locale: "en" });
    const booked = () => list("data/bookings.list", {});

    const unkeyed = [walks({ startLocation: text }), bookings({ guest: text })];
    await assert.rejects(
      publish(seal("ambiguous", { modules: unkeyed })),
      /walks\.meeting_point.*key: "meeting_point"/u,
    );
    const renamed = [
      walks({
        startLocation: { ...text, key: "meetingPoint" },
        distanceKm: { type: "number" },
      }),
      bookings({ visitor: { ...text, key: "guest" } }),
    ];
    await publish(seal("renamed", { modules: renamed }));
    assert.partialDeepStrictEqual(await drafts(), {
      items: [{ data: { startLocation: "Clock tower" } }],
    });
    assert.partialDeepStrictEqual(await booked(), { items: [{ visitor: "Ada" }] });
    const restored = await rollback({ ...bundle, settings: {} }, open);
    assert.equal(restored.buildId, first.buildId);
    assert.partialDeepStrictEqual(await drafts(), {
      items: [{ data: { meetingPoint: "Clock tower" } }],
    });
    assert.partialDeepStrictEqual(await booked(), { items: [{ guest: "Ada" }] });
  },
);

import { connect } from "@repo/module/added";
import { job } from "@repo/module/contract";
import { doing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

function rosterVersion<Student>(student: Schema.Codec<Student, unknown>) {
  const publish = job("school.publish", { students: Schema.Array(student) });
  const work = [doing(publish, () => Effect.void)];
  const added = connect([{ id: "school", migrations: [], work }]);
  const version = added.modules[0]?.jobs[0]?.payloadVersion;
  assert.isDefined(version);
  return version;
}

it("distinguishes a new confirmation field from a change in field order or description", () => {
  const student = { name: Schema.String, room: Schema.String };
  const original = rosterVersion(Schema.Struct(student));
  const reordered = Schema.Struct({
    room: Schema.String,
    name: Schema.String.annotate({ description: "Pupil" }),
  });
  const changed = Schema.Struct({ ...student, confirmed: Schema.optionalKey(Schema.Boolean) });

  expect(rosterVersion(reordered)).toBe(original);
  expect(rosterVersion(changed)).not.toBe(original);
});

it("prevents an installed module from claiming another module's job", () => {
  const work = [doing(job("data.tidy", {}), () => Effect.void)];
  expect(() => connect([{ id: "acme-rooms", migrations: [], work }])).toThrow(
    /data\.tidy.*acme-rooms/u,
  );
});

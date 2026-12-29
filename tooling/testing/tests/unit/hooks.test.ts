import { contract, hook } from "@repo/module/contract";
import { answerTo, Modules } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

const members = contract("members", {
  operations: {},
  hooks: {
    left: hook({ says: "Forget a member.", input: { name: Schema.String }, output: Schema.Void }),
  },
});

const joins = (id: string, after: string) => ({
  id,
  migrations: [],
  answers: [answerTo(members, "left", () => Effect.void, { after: [after] })],
});

it("names a missing hook dependency at startup", () => {
  expect(() => Modules.layer([joins("records", "payment")], { areAll: true })).toThrow(
    /records.*members\.left.*payment/u,
  );
});

it("rejects a cycle between modules answering the same hook", () => {
  expect(() =>
    Modules.layer([joins("records", "payments"), joins("payments", "records")], { areAll: true }),
  ).toThrow(/(?=.*members\.left)(?=.*records)(?=.*payments)/u);
});

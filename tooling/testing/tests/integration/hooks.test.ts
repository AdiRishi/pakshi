import { contract, hook, operation, type OperationsOf } from "@repo/module/contract";
import {
  answerTo,
  Database,
  defineModule,
  type Module,
  rowsOf,
  Refusal,
  tell,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vitest";

import { openModules } from "../../src/modules.ts";
import { definition } from "./site.ts";

const members = contract("members", {
  operations: {
    history: operation({
      says: "Lists the changes made when members left.",
      input: {},
      output: Schema.Array(Schema.String),
      reads: true,
    }),
    leave: operation({
      says: "Takes a member off the list, with all that others keep of them.",
      input: { name: Schema.String },
      output: Schema.Array(Schema.String),
    }),
  },
  hooks: {
    left: hook({
      says: "Somebody leaves. Forget them, and say what you did.",
      input: { name: Schema.String },
      output: Schema.String,
    }),
  },
});

interface Left {
  readonly name: string;
}
const write = (text: string) =>
  Effect.flatMap(Database, ({ sql }) => sql`INSERT INTO done (what) VALUES (${text})`);

const leave = Effect.fnUntraced(function* ({ name }: Left) {
  yield* write(`${name} left`);
  return yield* tell(members, "left", { name });
});
const readChanges = rowsOf(Schema.Struct({ what: Schema.String }));
const membersModule = defineModule(members, {
  migrations: [["CREATE TABLE done (what TEXT NOT NULL) STRICT"]],
  handlers: {
    leave,
    history: Effect.fnUntraced(function* () {
      const { sql } = yield* Database;
      const changes = yield* readChanges(sql`SELECT what FROM done ORDER BY rowid`);
      return changes.map(({ what }) => what);
    }),
  },
});

type Handler = (left: Left) => Effect.Effect<string, Refusal, Database>;
const joins = (id: string, handler: Handler, after: readonly string[] = []): Module<Database> => ({
  id,
  migrations: [],
  answers: [answerTo(members, "left", handler, { after })],
});
const forgets =
  (what: string): Handler =>
  ({ name }) =>
    Effect.orDie(Effect.as(write(`${what} of ${name}`), what));

async function openChoir(...others: readonly Module<Database>[]) {
  const choir = await openModules({
    modules: [membersModule, ...others],
    layer: Layer.empty,
    definition,
  });
  const call = choir.asking<OperationsOf<typeof members>>();
  return {
    leave: () => call("members.leave", { name: "Asha" }),
    history: () => call("members.history", {}),
    ask: choir.ask,
  };
}

it("removes payment data before dependent records and retains independent access cleanup", async () => {
  const choir = await openChoir(
    joins("records", forgets("records"), ["payments", "not-in-this-test"]),
    joins("access", forgets("access")),
    joins("payments", forgets("payments")),
  );
  const answers = await choir.leave();
  expect(answers.toSorted()).toEqual(["access", "payments", "records"]);
  expect(answers.indexOf("payments")).toBeLessThan(answers.indexOf("records"));
  const history = await choir.history();
  expect(history.toSorted()).toEqual([
    "Asha left",
    "access of Asha",
    "payments of Asha",
    "records of Asha",
  ]);
  expect(history.indexOf("payments of Asha")).toBeLessThan(history.indexOf("records of Asha"));
});

it("refuses a hook answer that expects a different member identifier", async () => {
  const byId = contract("members", {
    operations: {},
    hooks: {
      left: hook({ says: "Forget a member.", input: { id: Schema.Int }, output: Schema.String }),
    },
  });
  const choir = await openChoir({
    id: "register",
    migrations: [],
    answers: [answerTo(byId, "left", ({ id }) => Effect.succeed(`Removed ${id}`))],
  });
  expect(await choir.ask("members.leave", { name: "Asha" })).toMatchObject({
    refused: { code: "invalid", message: expect.stringMatching(/\bid\b/u) },
  });
  expect(await choir.history()).toEqual([]);
});

it("keeps membership and records when the shop refuses to remove a member", async () => {
  const choir = await openChoir(
    joins("records", forgets("records")),
    joins("shop", ({ name }) =>
      Effect.andThen(
        Effect.orDie(write("half of the shop")),
        new Refusal({ code: "in_use", message: `${name} still waits for a parcel.` }),
      ),
    ),
  );
  expect(await choir.ask("members.leave", { name: "Asha" })).toMatchObject({
    refused: { code: "in_use", message: expect.stringContaining("parcel") },
  });
  expect(await choir.history()).toEqual([]);
});

it.each([
  { failure: "waits", handler: () => Effect.never, hasWaited: true },
  {
    failure: "breaks",
    handler: () => Effect.die(new TypeError("order is undefined")),
    hasWaited: false,
  },
])(
  "identifies the shop and rolls back cleanup when its hook $failure",
  async ({ handler, hasWaited }) => {
    const choir = await openChoir(joins("records", forgets("records")), joins("shop", handler));
    await expect(choir.leave()).rejects.toMatchObject({
      module: "shop",
      doing: "members.left",
      hasWaited,
    });
    expect(await choir.history()).toEqual([]);
  },
);

it("logs the failing hook without exposing the member's name", async () => {
  const choir = await openChoir(
    joins("shop", ({ name }) => Effect.die(new TypeError(`${name} has no order`))),
  );
  using log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const answer = await choir.ask("members.leave", { name: "Asha" });
  expect(answer).toHaveProperty("failed");
  expect(log.mock.calls.flat()).toContainEqual(
    expect.objectContaining({
      error: expect.stringContaining("TypeError"),
      module: "shop",
      doing: "members.left",
    }),
  );
  expect(JSON.stringify([answer, log.mock.calls])).not.toContain("Asha");
});

import { type SiteDefinition, siteFormat } from "@repo/definition";
import { contract, hook, operation, type OperationsOf } from "@repo/module/contract";
import {
  answerTo,
  Database,
  defineModule,
  type Module,
  Modules,
  Refusal,
  tell,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vitest";

import { openModules } from "../../src/modules.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const members = contract("members", {
  operations: {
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
const membersModule = defineModule(members, {
  migrations: [["CREATE TABLE done (what TEXT NOT NULL) STRICT"]],
  handlers: { leave },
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

const openChoir = (...others: readonly Module<Database>[]) =>
  openModules({ modules: [membersModule, ...others], layer: Layer.empty, definition });

it("lets modules join in one after the other, those that others wait for first", async () => {
  const choir = await openChoir(
    joins("records", forgets("records"), ["payments", "not-in-this-test"]),
    joins("access", forgets("access")),
    joins("payments", forgets("payments")),
  );
  const answers = ["payments", "records", "access"];
  expect(await choir.ask("members.leave", { name: "Asha" })).toEqual({ ok: answers });
  expect(await choir.rows("SELECT what FROM done")).toEqual(
    ["Asha left", ...answers.map((one) => `${one} of Asha`)].map((what) => ({ what })),
  );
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
});

it("saves nothing at all if one module refuses", async () => {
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
    refused: { code: "in_use", message: "Asha still waits for a parcel." },
  });
  expect(await choir.rows("SELECT what FROM done")).toEqual([]);
});

it("names the module that waited or broke at a hook, and saves nothing", async () => {
  const leaving = async (handler: Handler) => {
    const choir = await openChoir(joins("records", forgets("records")), joins("shop", handler));
    const left = choir.asking<OperationsOf<typeof members>>()("members.leave", { name: "Asha" });
    await expect(left).rejects.toMatchObject({ module: "shop", doing: "members.left" });
    expect(await choir.rows("SELECT what FROM done")).toEqual([]);
    return left.catch((error: Error) => error.message);
  };
  const pause = Effect.promise(() => scheduler.wait(5));
  expect(await leaving(() => Effect.as(pause, "late"))).toContain(
    "shop had to wait in members.left",
  );
  expect(await leaving(() => Effect.die(new TypeError("order is undefined")))).toBe(
    "shop failed in members.left.",
  );
});

it("says in the log which module broke, and nothing that somebody wrote", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const choir = await openChoir(
    joins("shop", ({ name }) => Effect.die(new TypeError(`${name} has no order`))),
  );
  await choir.ask("members.leave", { name: "Asha" });
  expect(log.mock.calls).toMatchObject([
    [{ error: "ModuleFailed < TypeError", module: "shop", doing: "members.left" }],
  ]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("Asha");
  log.mockRestore();
});

it("stops the Runtime from starting if the order can't be right", () => {
  const start = (...modules: readonly Module<Database>[]) =>
    Modules.layer(modules, { areAll: true });
  const nothing = forgets("nothing");
  expect(() => start(joins("records", nothing, ["payment"]))).toThrow(
    'records answers members.left after "payment", and there is no such module.',
  );
  expect(() =>
    start(joins("records", nothing, ["payments"]), joins("payments", nothing, ["records"])),
  ).toThrow("these modules each come after the other: records, payments.");
});

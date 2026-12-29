import { Database, rowsOf } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openModules } from "../../src/modules.ts";
import { definition } from "./site.ts";

const readEntries = rowsOf(Schema.Struct({ name: Schema.String }));
class Register extends Context.Service<
  Register,
  { readonly entries: Effect.Effect<readonly string[]> }
>()("Register") {}

const read = Register.use(({ entries }) => entries);

const register = (name: string, closed: string[]) =>
  Layer.effect(
    Register,
    Effect.gen(function* () {
      const { sql } = yield* Database;
      yield* sql`CREATE TABLE register (name TEXT) STRICT`;
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          yield* Effect.orDie(sql`DROP TABLE register`);
          closed.push(name);
        }),
      );
      yield* sql`INSERT INTO register VALUES (${name})`;
      return {
        entries: Effect.map(Effect.orDie(readEntries(sql`SELECT name FROM register`)), (rows) =>
          rows.map((row) => row.name),
        ),
      };
    }),
  );

it.concurrent("keeps both registers open across releases and closes each at test completion", async ({
  onTestFinished,
}) => {
  const closed: string[] = [];
  onTestFinished(() => expect(closed.toSorted()).toEqual(["Asha", "Ben"]));
  const open = (name: string) =>
    openModules({ modules: [], layer: register(name, closed), definition });
  const [first, second] = await Promise.all([open("Asha"), open("Ben")]);
  await first.release({ ...definition, name: "A new term" });

  expect(await first.run(read)).toEqual(["Asha"]);
  expect(await second.run(read)).toEqual(["Ben"]);
  expect(closed).toEqual([]);
});

it.concurrent("closes a register immediately when a site migration fails", async ({
  onTestFinished,
}) => {
  const closed: string[] = [];
  onTestFinished(() => expect(closed).toEqual(["Chen", "Mira"]));
  const other = await openModules({ definition, modules: [], layer: register("Mira", closed) });
  await expect(
    openModules({
      definition,
      layer: register("Chen", closed),
      modules: [{ id: "classes", migrations: [["DROP TABLE missing"]] }],
    }),
  ).rejects.toMatchObject({ _tag: "MigrationFailed" });
  expect(closed).toEqual(["Chen"]);
  expect(await other.run(read)).toEqual(["Mira"]);
});

it.concurrent("releases a register when setup is interrupted before activation", async ({
  onTestFinished,
}) => {
  const closed: string[] = [];
  onTestFinished(() => expect(closed).toEqual(["Dee"]));
  await expect(
    openModules({
      definition,
      layer: register("Dee", closed),
      modules: [{ id: "classes", migrations: [], prepare: () => Effect.interrupt }],
    }),
  ).rejects.toThrow(/interrupt/u);
  expect(closed).toEqual(["Dee"]);
});

it.concurrent("closes each replay's register before the next round even after an error", async ({
  onTestFinished,
}) => {
  const closed: string[] = [];
  onTestFinished(() => expect(closed).toEqual(["first", "second"]));
  const replay = async (name: string) => {
    await using site = await openModules({
      definition,
      modules: [],
      layer: register(name, closed),
    });
    expect(await site.run(read)).toEqual([name]);
    if (name === "first") throw new Error("Replay stopped");
  };
  await expect(replay("first")).rejects.toThrow("Replay stopped");
  expect(closed).toEqual(["first"]);
  await replay("second");
  expect(closed).toEqual(["first", "second"]);
});

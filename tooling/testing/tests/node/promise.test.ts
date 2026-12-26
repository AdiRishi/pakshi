import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { keepPromise, type Part } from "@repo/testing/promise";
import * as Schema from "effect/Schema";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

const Booking = Schema.Struct({
  day: Schema.String,
  children: Schema.optionalKey(Schema.Int),
  room: Schema.optionalKey(Schema.Literals(["hall", "garden"])),
});
const Change = Schema.Union([
  Schema.Struct({ change: Schema.Literal("move"), id: Schema.String, to: Schema.String }),
  Schema.Struct({ change: Schema.Literal("cancel"), id: Schema.String, why: Schema.String }),
]);
const State = Schema.Struct({ state: Schema.Literals(["open", "full"]), left: Schema.Int });
const before = {
  book: { input: Booking, output: State },
  cancel: { input: Schema.Struct({ id: Schema.String }), output: Schema.Void },
  change: { input: Schema.Struct({ changes: Schema.Array(Change) }) },
} satisfies { readonly [name: string]: Part };

/** A contract that is written down as it was in version 1. */
async function openContract() {
  const folder = await mkdtemp(join(tmpdir(), "promise-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const file = join(folder, "site.json");
  await writeFile(file, `{ "number": 0, "why": "", "parts": {} }`);
  const keep = (
    parts: { readonly [name: string]: Part },
    { reasons = ["The first one."], released = 1 } = {},
  ) =>
    keepPromise({
      file,
      asks: "site",
      answers: "Runtime",
      reasons,
      oldest: reasons.length,
      released,
      numbers: "format.ts",
      parts,
    });
  const write = async (...asked: Parameters<typeof keep>) => {
    vi.stubEnv("WRITE_PROMISE", "1");
    await keep(...asked);
    vi.unstubAllEnvs();
  };
  await write(before);
  return { file, keep, write };
}

it("lets nobody break an older site without a higher number, and says what breaks", async () => {
  const { file, keep, write } = await openContract();
  const after = {
    book: {
      input: Schema.Struct({
        day: Schema.String,
        children: Schema.Int,
        room: Schema.optionalKey(Schema.Literals(["hall"])),
        parent: Schema.String,
      }),
      output: Schema.Struct({ state: Schema.Literals(["open", "full", "closed"]) }),
    },
    change: {
      input: Schema.Struct({
        changes: Schema.Array(
          Schema.Union([
            Schema.Struct({ change: Schema.Literal("move"), id: Schema.String, to: Schema.String }),
            Schema.Struct({ change: Schema.Literal("cancel"), id: Schema.String }),
          ]),
        ),
      }),
    },
  };
  const broken = [
    "book, input children: this Runtime needs it, and an older site can leave it out.",
    "book, input parent: this Runtime needs it, and an older site doesn't have it.",
    `book, input room: an older site can send "garden", and this Runtime doesn't know it.`,
    "book, answer left: an older site needs it, and this Runtime doesn't have it.",
    `book, answer state: this Runtime can send "closed", and an older site doesn't know it.`,
    "cancel: an older site asks for it, and this Runtime doesn't have it.",
    "change, input changes[].why: an older site can send it, and this Runtime refuses it.",
  ];
  const written = await readFile(file, "utf8");
  const refused = `This change breaks a site from before it:\n- ${broken.join("\n- ")}\n`;
  await expect(keep(after)).rejects.toThrow(refused);
  await expect(write(after)).rejects.toThrow(refused);
  expect(await readFile(file, "utf8")).toBe(written);

  vi.unstubAllEnvs();
  const more = { reasons: ["The first one.", "A booking names the parent."] };
  await write(after, more);
  await keep(after, more);
});

it("takes another sentence about a number that no release has yet", async () => {
  const { keep, write } = await openContract();
  const after = { book: before.book, change: before.change };
  await expect(write(after, { released: 0 })).rejects.toThrow("add a sentence to the last reason");
  const other = { released: 0, reasons: ["Nobody can cancel."] };
  await expect(write(after, other)).rejects.toThrow("add a sentence to the last reason");
  const more = { released: 0, reasons: ["The first one. Nobody can cancel."] };
  await write(after, more);
  await keep(after, more);
});

it("looks into a record whose names have a limit, and into a shape that has itself inside", async () => {
  interface Field {
    readonly kind: string;
    readonly fields?: { readonly [name: string]: Field };
  }
  const Name = Schema.NonEmptyString;
  const definition = (...kinds: readonly [string, ...string[]]) => {
    const Any: Schema.Codec<Field> = Schema.Struct({
      kind: Schema.Literals(kinds),
      fields: Schema.optionalKey(
        Schema.Record(
          Name,
          Schema.suspend((): Schema.Codec<Field> => Any),
        ),
      ),
    });
    const Collections = Schema.Record(Name, Schema.Struct({ fields: Schema.Record(Name, Any) }));
    return { "a definition": { input: Schema.Struct({ collections: Collections }) } };
  };
  const { keep, write } = await openContract();
  await write({ ...before, ...definition("text", "number") });
  await expect(keep({ ...before, ...definition("text", "number", "link") })).rejects.toThrow(
    `- a definition, input collections.*.fields.*.kind: a new site can send "link", and an older Runtime doesn't know it.`,
  );
  await expect(keep({ ...before, ...definition("text") })).rejects.toThrow(
    `This change breaks a site from before it:\n- a definition, input collections.*.fields.*.kind: an older site can send "number"`,
  );
});

it("only asks to write down what breaks nobody", async () => {
  const { keep, write } = await openContract();
  const after = {
    ...before,
    book: {
      input: Schema.Struct({ ...Booking.fields, note: Schema.optionalKey(Schema.String) }),
      output: Schema.Struct({ ...State.fields, since: Schema.String }),
    },
    move: { input: Schema.Struct({ id: Schema.String }) },
  };
  await expect(keep(after)).rejects.toThrow(
    "This is what a new site can't do with an older Runtime:\n- book, input note: a new site can send it, and an older Runtime refuses it.\n- book, answer since: a new site needs it, and an older Runtime doesn't have it.\n- move: a new site asks for it, and an older Runtime doesn't have it.\n",
  );
  await write(after);
  await keep(after);
});

it("rejects an import that stops accepting null descriptions but allows new help text", async () => {
  const { keep, write } = await openContract();
  const product = (description: Schema.Top) => ({
    ...before,
    import: { input: Schema.Struct({ description }) },
  });
  const description = Schema.NullOr(Schema.String);
  await write(product(description.annotate({ description: "Product summary" })));
  await keep(product(description.annotate({ description: "Short product summary" })));
  await expect(keep(product(Schema.String))).rejects.toThrow("import, input description");
});

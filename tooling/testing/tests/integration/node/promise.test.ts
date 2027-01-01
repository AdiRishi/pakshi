import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { keepPromise, type Part } from "@repo/testing/promise";
import * as Schema from "effect/Schema";
import { expect, it, type TestContext } from "vitest";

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
async function openContract({ onTestFinished }: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "promise-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const file = join(folder, "site.json");
  await writeFile(file, `{ "number": 0, "why": "", "parts": {} }`);
  const contract =
    (write: boolean) =>
    (
      parts: { readonly [name: string]: Part },
      { reasons = ["The first one."], released = 1 } = {},
    ) =>
      keepPromise({
        file,
        write,
        asks: "site",
        answers: "Runtime",
        reasons,
        oldest: reasons.length,
        released,
        numbers: "format.ts",
        parts,
      });
  const write = contract(true);
  await write(before);
  return { file, keep: contract(false), write };
}

it("reports broken calls and preserves the released contract until a version bump", async (context) => {
  const { file, keep, write } = await openContract(context);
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
  const written = await readFile(file, "utf8");
  for (const check of [keep, write]) {
    const result = check(after);
    for (const path of [
      "book, input children",
      "book, input parent",
      "book, input room",
      "book, answer left",
      "book, answer state",
      "cancel:",
      "change, input changes[].why",
    ])
      await expect(result).rejects.toThrow(path);
    expect(await readFile(file, "utf8")).toBe(written);
  }

  const more = { reasons: ["The first one.", "A booking names the parent."] };
  await write(after, more);
  await keep(after, more);
});

it("requires the author to extend the reason for an unreleased breaking change", async (context) => {
  const { keep, write } = await openContract(context);
  const after = { book: before.book, change: before.change };
  await expect(write(after, { released: 0 })).rejects.toThrow(/last reason/u);
  const other = { released: 0, reasons: ["Nobody can cancel."] };
  await expect(write(after, other)).rejects.toThrow(/last reason/u);
  const more = { released: 0, reasons: ["The first one. Nobody can cancel."] };
  await write(after, more);
  await keep(after, more);
});

it("identifies unsupported kinds in recursive fields for both older sites and older Runtimes", async (context) => {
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
  const { keep, write } = await openContract(context);
  await write({ ...before, ...definition("text", "number") });
  await expect(keep({ ...before, ...definition("text", "number", "link") })).rejects.toThrow(
    /collections\.\*\.fields\.\*\.kind:.*"link".*older Runtime/u,
  );
  await expect(keep({ ...before, ...definition("text") })).rejects.toThrow(
    /collections\.\*\.fields\.\*\.kind:.*older site.*"number"/u,
  );
});

it("warns about new calls and fields missing on older Runtimes but allows a same-version update", async (context) => {
  const { keep, write } = await openContract(context);
  const after = {
    ...before,
    book: {
      input: Schema.Struct({ ...Booking.fields, note: Schema.optionalKey(Schema.String) }),
      output: Schema.Struct({ ...State.fields, since: Schema.String }),
    },
    move: { input: Schema.Struct({ id: Schema.String }) },
  };
  const check = keep(after);
  await expect(check).rejects.toThrow("WRITE_PROMISE=1");
  await expect(check).rejects.toThrow("book, input note");
  await expect(check).rejects.toThrow("book, answer since");
  await expect(check).rejects.toThrow("move:");
  await write(after);
  await keep(after);
});

it("rejects an import that stops accepting null descriptions but allows new help text", async (context) => {
  const { keep, write } = await openContract(context);
  const product = (description: Schema.Top) => ({
    ...before,
    import: { input: Schema.Struct({ description }) },
  });
  const description = Schema.NullOr(Schema.String);
  await write(product(description.annotate({ description: "Product summary" })));
  await keep(product(description.annotate({ description: "Short product summary" })));
  await expect(keep(product(Schema.String))).rejects.toThrow("import, input description");
});

it("reports a field that changes to another kind of a union elsewhere in the same call", async (context) => {
  const { keep, write } = await openContract(context);
  const Photo = Schema.Struct({ kind: Schema.Literal("photo"), file: Schema.String }).annotate({
    identifier: "Photo",
  });
  const Video = Schema.Struct({ kind: Schema.Literal("video"), file: Schema.String }).annotate({
    identifier: "Video",
  });
  const page = (cover: Schema.Top) => ({
    ...before,
    page: {
      input: Schema.Struct({ body: Schema.Array(Schema.Union([Video, Photo])), cover }),
    },
  });
  await write(page(Photo));
  await expect(keep(page(Video))).rejects.toThrow(
    /breaks a site from before it:\n- page, input cover\.kind:.*"photo"/u,
  );
});

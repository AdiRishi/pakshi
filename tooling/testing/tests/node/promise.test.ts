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
const State = Schema.Struct({ state: Schema.Literals(["open", "full"]), left: Schema.Int });
const before = {
  book: { input: Booking, output: State },
  cancel: { input: Schema.Struct({ id: Schema.String }), output: Schema.Void },
} satisfies { readonly [name: string]: Part };

/** A contract that is written down as it was in version 1. */
async function openContract() {
  const folder = await mkdtemp(join(tmpdir(), "promise-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const file = join(folder, "site.json");
  await writeFile(file, `{ "number": 0, "parts": {} }`);
  const keep = (parts: { readonly [name: string]: Part }, version = 1) =>
    keepPromise({
      file,
      asks: "site",
      answers: "Runtime",
      number: { now: version, oldest: version },
      raise: "raise the number.",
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
  };
  const broken = [
    "book, input children: this Runtime needs it, and an older site can leave it out.",
    "book, input parent: this Runtime needs it, and an older site doesn't have it.",
    `book, input room: an older site can send "garden", and this Runtime doesn't know it.`,
    "book, answer left: an older site needs it, and this Runtime doesn't have it.",
    `book, answer state: this Runtime can send "closed", and an older site doesn't know it.`,
    "cancel: an older site asks for it, and this Runtime doesn't have it.",
  ];
  const written = await readFile(file, "utf8");
  const refused = `This change breaks a site from before it:\n- ${broken.join("\n- ")}\n`;
  await expect(keep(after)).rejects.toThrow(refused);
  await expect(write(after)).rejects.toThrow(refused);
  expect(await readFile(file, "utf8")).toBe(written);

  vi.unstubAllEnvs();
  await write(after, 2);
  await keep(after, 2);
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

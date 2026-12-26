import type { InputOf } from "@repo/module/contract";
import { Database, Jobs, Refusal, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { invoices } from "../contract/index.ts";
import { catchUp } from "../issuing/catch-up.ts";
import { keepJob } from "../jobs.ts";
import { findStored, printed } from "../keeping/keep.ts";
import { drawPage } from "../page/page.ts";
import { placeInWords } from "../page/words.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findListed } from "./list.ts";
import { findNamed, urlOf } from "./named.ts";

type Input<Name extends keyof (typeof invoices)["operations"]> = InputOf<typeof invoices, Name>;

export const documentsAbout = Effect.fnUntraced(function* ({ source, sourceId }: Input<"about">) {
  const { sql } = yield* Database;
  return yield* findNamed(sql`source = ${source} AND source_id = ${sourceId}`);
});

export const showDocument = Effect.fnUntraced(function* ({ id }: Input<"get">) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (!stored) return yield* staffRefusal("not_found", forStaff.said("gone"));
  const { content, registration, registering } = stored;
  const { secret, source, sourceId, document } = content;
  const { kind, number } = document;
  const isRegistering = registering === 1;
  return {
    id,
    kind,
    number,
    url: yield* urlOf(secret),
    source,
    sourceId,
    document,
    place: placeInWords(document.place, yield* staffReader),
    html: yield* drawPage(document, registration),
    registration,
    isRegistering,
    related: yield* findListed(sql`source = ${source} AND source_id = ${sourceId} AND id <> ${id}`),
  };
});

/** A number can have a "/", and a file can't. */
export const fileName = (number: string, end: "html" | "pdf") =>
  `${number.replaceAll(/[^\p{L}\d.-]+/gu, "-")}.${end}`;

/** Nobody waits for a document that can't be printed now. The email then has the link alone. */
export const forEmail = Effect.fnUntraced(function* ({ once }: Input<"attach">) {
  yield* catchUp;
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`once = ${once}`);
  if (!stored) return null;
  const { secret, document } = stored.content;
  const { kind, number } = document;
  const named = { id: stored.id, kind, number, url: yield* urlOf(secret) };
  if (stored.registering === 1) return { ...named, file: null };
  const file = yield* printed(stored).pipe(
    Effect.map((key) => ({ name: fileName(number, "pdf"), type: "application/pdf", key })),
    Effect.catchTag("PrintFailed", (error) =>
      Effect.as(Effect.logWarning("An email goes out without its document", error), null),
    ),
  );
  return { ...named, file };
});

/** What an authority gave belongs on the document, so the file is made with it. */
export const saveRegistration = Effect.fnUntraced(function* ({
  id,
  number,
  code,
}: Input<"registered">) {
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (!stored)
    return yield* new Refusal({ code: "not_found", message: `There is no document ${id}.` });
  // The buyer can have the file already, and an authority says the same when it is asked again.
  if (stored.registration) return;
  yield* sql`UPDATE invoices_documents SET registration = ${JSON.stringify({ number, code })},
    registering = 0, copy_bytes = NULL, pdf_bytes = NULL WHERE id = ${id}`;
  yield* yield* (yield* Jobs).save(
    keepJob,
    { id, number: stored.content.document.number },
    { key: id },
  );
});

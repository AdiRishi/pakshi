import { foldText } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { Call, checkLimit, checkRows, Database, readPage, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { files } from "../contract/index.ts";
import { Addresses } from "../serving/addresses.ts";
import { keepFormer, restorable } from "../storing/clean-up.ts";
import { prepareFiles } from "../storing/folded.ts";
import { columns, findFormer, findRow, findRows, isUsed, Row, seenBy, showing } from "./rows.ts";

type Wanted = InputOf<typeof files, "list">;
type Opening = InputOf<typeof files, "open">;

const kinds = {
  all: "1",
  picture: "f.width > 0",
  recording: "(f.type GLOB 'audio/*' OR f.type GLOB 'video/*')",
  document: "f.width = 0 AND NOT (f.type GLOB 'audio/*' OR f.type GLOB 'video/*')",
};
const shows = {
  all: "1",
  unused: `NOT ${isUsed}`,
  undescribed: `f.width > 0 AND EXISTS (SELECT 1 FROM json_each(?) l
    WHERE NOT EXISTS (SELECT 1 FROM json_each(f.alt) a WHERE a.key = l.value))`,
};
const hasWords = `(instr(f.folded ->> '$.name', ?) OR EXISTS (
  SELECT 1 FROM json_each(f.folded, '$.alt') a WHERE instr(a.value, ?)))`;
const orders = {
  newest: { value: "f.added_at", direction: "desc" },
  oldest: { value: "f.added_at", direction: "asc" },
  largest: { value: "f.bytes", direction: "desc" },
  smallest: { value: "f.bytes", direction: "asc" },
} as const;

interface Condition {
  readonly text: string;
  readonly values?: readonly string[];
}

const checkFiles = checkRows(Row);
const readSize = rowsOf(Schema.Struct({ files: Schema.Int, bytes: Schema.Int }));

export const list = Effect.fn("files.list")(function* ({
  sight,
  search,
  kind,
  show,
  types,
  maxBytes,
  orderBy,
  ...page
}: Wanted) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const words = search?.trim();
  const folded = words && foldText(words);
  // The previous Runtime can still accept edits between preparation and activation.
  if (folded) yield* prepareFiles();
  const conditions: readonly Condition[] = [
    { text: "f.in_library" },
    seenBy(sight),
    { text: kinds[kind] },
    { text: shows[show], ...(show === "undescribed" && { values: [JSON.stringify(languages)] }) },
    ...(types
      ? [{ text: "f.type IN (SELECT value FROM json_each(?))", values: [JSON.stringify(types)] }]
      : []),
    ...(maxBytes === undefined ? [] : [{ text: `f.bytes <= ${Math.floor(maxBytes)}` }]),
    ...(folded ? [{ text: hasWords, values: [folded, folded] }] : []),
  ];
  const { rows, ...found } = yield* readPage({
    columns,
    from: "files f",
    where: {
      text: conditions.map(({ text }) => text).join(" AND "),
      values: conditions.flatMap(({ values = [] }) => values),
    },
    order: [
      { ...orders[orderBy], is: "number" },
      { ...orders[orderBy], value: "f.id", is: "text" },
    ],
    limit: yield* checkLimit(page.limit),
    cursor: page.cursor,
    total: page.total,
    list: ["media", words ?? null, kind, show, orderBy, types ?? null, maxBytes ?? null],
  });
  const [size = { files: 0, bytes: 0 }] = yield* readSize(sql`SELECT
    (SELECT count(*) FROM files WHERE in_library) AS files,
    (SELECT coalesce(sum(bytes), 0) FROM files WHERE in_library)
      + (SELECT coalesce(sum(bytes), 0) FROM files_former WHERE ${yield* restorable(sql)}) AS bytes`);
  const present = yield* showing;
  return { ...found, items: (yield* checkFiles(rows)).map(present), size };
});

export const lookup = Effect.fn("files.lookup")(function* ({
  ids,
  sight,
}: InputOf<typeof files, "lookup">) {
  return (yield* findRows(ids, sight)).map(yield* showing);
});

export const open = Effect.fn("files.open")(function* ({ id, sight }: Opening) {
  const addresses = yield* Addresses;
  const row = yield* findRow(id, sight);
  const call = yield* Call;
  const former = yield* Effect.forEach(
    yield* findFormer(id),
    Effect.fnUntraced(function* (one) {
      return {
        id: one.object,
        url: yield* addresses.makePrivate({ id: one.public_id, name: one.name }, call),
        name: one.name,
        type: one.type,
        bytes: one.bytes,
        width: one.width,
        height: one.height,
        until: one.replaced_at + keepFormer,
      };
    }),
  );
  return { medium: (yield* showing)(row), former };
});

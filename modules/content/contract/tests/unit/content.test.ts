import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import {
  checkContent,
  ContentOptions,
  Query,
  Schedule,
  Write,
  type ContentOptions as Options,
} from "../../src/index.ts";

type Fields = Options["collections"][string]["fields"];

function walks(fields: Fields): Options {
  return {
    locales: ["en", "fr"],
    defaultLocale: "en",
    collections: { walks: { publishing: true, fields } },
  };
}
const check = (options: Options) =>
  checkContent(Schema.decodeUnknownSync(ContentOptions)(options), false);

it("rejects a field that would be overwritten when expanding an entry reference", () => {
  const options = walks({
    related: { type: "reference", collection: "walks", many: true },
    relatedIds: { type: "text" },
  });
  expect(() => check(options)).toThrow(/relatedIds/u);
});

it("rejects two locale identifiers that name the same translation", () => {
  const options = { ...walks({ title: { type: "text" } }), locales: ["en", "fr-FR", "fr-fr"] };
  expect(() => check(options)).toThrow(/languages.*the same/u);
});

it("names the module that image fields need, however deep they are", () => {
  const image = { type: "media" } as const;
  const body = { type: "blocks", blocks: { stop: { photo: image } } } as const;
  expect(() => check(walks({ body }))).toThrow(/walks has an image field.*media\(\)/u);
  const note = { type: "text", internal: true } as const;
  expect(() => check(walks({ note }))).toThrow("walks.note cannot be internal");
});

it("keeps the name of the preview call free", () => {
  const { collections, ...rest } = walks({ title: { type: "text" } });
  expect(() => check({ ...rest, collections: { preview: collections.walks! } })).toThrow(
    /Rename the collection "preview"/u,
  );
});

it("refuses partial edit tokens instead of treating stale edits as new records", () => {
  const draft = { locale: "fr", data: { title: "Promenade" } };
  const write = Schema.is(Write);
  expect(write(draft)).toBe(true);
  expect(write({ ...draft, id: "harbour" })).toBe(false);
  expect(write({ ...draft, version: "earlier" })).toBe(false);
  expect(write({ ...draft, id: "harbour", version: "earlier" })).toBe(true);
});

it("rejects missing filter values before a query can silently broaden", () => {
  const valid = Schema.is(Query);
  expect(valid({ where: { leader: undefined } })).toBe(false);
  expect(valid({ where: { startsAt: { gte: undefined } } })).toBe(false);
  expect(valid({ where: { startsAt: { gte: "2027-02-28T08:30:00.000Z" } } })).toBe(true);
});

it("refuses a publication time that text cannot sort", () => {
  const at = Date.UTC(9999, 11, 31);
  const schedule = { id: "pier", locale: "en", version: "v1", at };
  expect(Schema.is(Schedule)(schedule)).toBe(true);
  expect(Schema.is(Schedule)({ ...schedule, at: at + 366 * 24 * 60 * 60 * 1000 })).toBe(false);
});

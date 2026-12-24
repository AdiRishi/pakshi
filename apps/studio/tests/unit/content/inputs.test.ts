import type { Fields, Values } from "@pakshi/staff";
import { describe, expect, it } from "vitest";

import {
  decode,
  encode,
  findProblems,
  imageFields,
  imagesIn,
  readRejections,
  sameInputs,
} from "../../../src/content/inputs.ts";

const fields = {
  title: { type: "text", localized: true, required: true },
  distance: { type: "number" },
  dogsWelcome: { type: "boolean" },
  leader: { type: "reference", collection: "leaders" },
  helpers: { type: "reference", collection: "leaders", many: true },
  summary: { type: "richText" },
  access: {
    type: "group",
    fields: { train: { type: "text", required: true }, stepFree: { type: "boolean" } },
  },
  body: {
    type: "blocks",
    blocks: { stop: { name: { type: "text", required: true }, height: { type: "number" } } },
  },
} satisfies Fields;

const walk: Values = {
  title: "Harbour Loop",
  distance: 8.5,
  dogsWelcome: true,
  leader: "maya",
  helpers: ["tom", "ana"],
  summary: {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "An easy morning." }] }],
  },
  access: { train: "Harbour Street", stepFree: false },
  body: [{ id: "market", type: "stop", data: { name: "Fish market", height: 3 } }],
};

function edited(name: keyof typeof fields, value: string) {
  const inputs = decode(fields, walk);
  const input = inputs[name];
  if (input?.type !== "text" && input?.type !== "number") throw new Error("Not a typed field.");
  return { ...inputs, [name]: { ...input, value } };
}

describe("saving an entry", () => {
  it("sends back every value the author left alone", () => {
    expect(encode(decode(fields, walk))).toEqual(walk);
  });

  it("omits a cleared field instead of saving an empty value", () => {
    expect(encode(edited("title", "  "))).not.toHaveProperty("title");
  });

  it("omits a group nobody filled in, so its required fields don't block publishing", () => {
    const inputs = decode(fields, { title: "Harbour Loop" });
    expect(encode(inputs)).not.toHaveProperty("access");
    expect(findProblems(inputs, true).size).toBe(0);
  });

  it("accepts the decimal comma French authors type", () => {
    expect(encode(edited("distance", "4,5"))["distance"]).toBe(4.5);
  });

  it("keeps the content of a block type the site has since removed", () => {
    const body = [{ id: "area", type: "map", data: { zoom: 4 } }];
    expect(encode(decode(fields, { body }))["body"]).toEqual(body);
  });

  it("keeps formatted text that the editor can't show", () => {
    const summary = { type: "doc", content: [{ type: "table", content: [] }] };
    expect(encode(decode(fields, { summary }))["summary"]).toEqual(summary);
  });
});

it("doesn't count an untouched checkbox as a change", () => {
  expect(sameInputs(decode(fields, {}), decode(fields, { dogsWelcome: false }))).toBe(true);
});

describe("finding problems", () => {
  const incomplete = decode(fields, { body: [{ type: "stop", data: {} }] });

  it("lets an incomplete draft be saved", () => {
    expect(findProblems(incomplete, false).size).toBe(0);
  });

  it("names each missing answer by its place in the entry before publishing", () => {
    expect([...findProblems(incomplete, true)]).toEqual([
      ["title", "required"],
      ["body.0.data.name", "required"],
    ]);
  });

  it("stops a draft with text in a number field, which would otherwise be lost", () => {
    expect([...findProblems(edited("distance", "about 8"), false)]).toEqual([
      ["distance", "number"],
    ]);
  });
});

describe("images in an entry", () => {
  const illustrated = {
    photo: { type: "media" },
    cover: { type: "group", fields: { image: { type: "media", required: true } } },
    body: { type: "blocks", blocks: { photo: { image: { type: "media", required: true } } } },
  } satisfies Fields;

  it("finds the ones inside groups and blocks, so a review can name them", () => {
    const inputs = decode(illustrated, {
      photo: "harbour",
      cover: { image: "ferry" },
      body: [{ type: "photo", data: { image: "pier" } }],
    });
    expect(Object.values(inputs).flatMap(imagesIn)).toEqual(["harbour", "ferry", "pier"]);
  });

  it("keeps the second picture in place when the first is cleared", () => {
    const fields = {
      cover: { type: "group", fields: { front: { type: "media" }, back: { type: "media" } } },
    } satisfies Fields;
    const pictures = (cover: Values) => imageFields(decode(fields, { cover }).cover!);
    const before = pictures({ front: "ferry", back: "pier" });
    const after = pictures({ back: "pier" });
    expect([...before].filter(([path, id]) => after.get(path) !== id).map(([, id]) => id)).toEqual([
      "ferry",
    ]);
  });

  it("explains that a chosen image has gone", () => {
    expect([...readRejections({ "body.0.data.image": "media" })]).toEqual([
      ["body.0.data.image", "media"],
    ]);
  });
});

import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf, type Studio } from "../support/studio.ts";

it("keeps the amounts in the sections and texts of a page from writers who see none", async () => {
  const ticket: Fields = { name: { kind: "text" }, cost: { kind: "money", currency: "GBP" } };
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" } },
      roles: { writer: { label: "Writer", can: ["shows.edit"] } },
      collections: {
        shows: {
          made: "content",
          fields: {
            title: { kind: "text" },
            sections: { kind: "blocks", types: { ticket } },
            story: { kind: "richText", blocks: { ticket } },
          },
        },
      },
    }),
  );
  const olga = await openAsOwner();
  const show = { collection: "shows", id: "hamlet" };
  const page = (name: string, cost: Json) => ({
    sections: [{ id: "s", type: "ticket", name, cost }],
    story: {
      $text: {
        document: {
          type: "doc",
          content: [{ type: "block", attrs: { id: "b", block: "ticket", values: { name, cost } } }],
        },
        plain: "",
      },
    },
  });
  const save = (studio: Studio, values: Record<string, Json>, revision: string | null) =>
    studio.call("content.save_draft", { ...show, language: "en", values, seo: null, revision });
  const cost = { $money: [2500, "GBP"] };
  await save(olga, { title: "Hamlet", ...page("Stalls", cost) }, null);

  const wim = await openAsColleague(olga, "Wim", "writer");
  const opened = await wim.call("content.open", show);
  const revision = opened.state?.revision ?? null;
  const hidden = { $money: null };
  expect(opened.languages[0]?.values).toMatchObject(page("Stalls", hidden));
  const { story, sections } = page("Stalls", { $money: [1, "GBP"] });
  for (const cheaper of [{ story }, { sections }])
    await expect(save(wim, cheaper, revision)).rejects.toMatchObject({ code: "not_allowed" });
  await save(wim, page("Front stalls", hidden), revision);
  expect((await olga.call("content.open", show)).languages[0]?.values).toMatchObject(
    page("Front stalls", cost),
  );
});

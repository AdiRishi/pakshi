import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const studio = siteOf({
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: { level: { kind: "number", private: true, optional: true } },
  },
  collections: {
    courses: { made: "content", fields: { title: { kind: "text" } } },
    lessons: { made: "records", owned: true, fields: { topic: { kind: "text" } } },
  },
});

/** The site's own code makes an account, as an import would. */
async function addPerson(person: { email: string; name: string; level: number }) {
  const visitor = { session: null, guest: null, preview: null, address: null };
  const message = {
    call: "accounts.add",
    input: { person, invite: false },
    visitor,
    extension: null,
    run: null,
    pressedBy: null,
  };
  const answer = await exports
    .default({ props: { door: "site", release: 1 } })
    .fetch(new Request("https://runtime/call", { method: "POST", body: JSON.stringify(message) }));
  return (await answer.json<{ ok: { id: string } }>()).ok.id;
}

it("shows people to a helper, and leaves giving access to those who handle money", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hana = await openAsColleague(olga, "Hana", "helper");
  const emil = await openAsColleague(olga, "Emil", "editor");
  const accountId = await addPerson({ email: "asha@home.example", name: "Asha Rao", level: 3 });
  await addPerson({ email: "ravi@home.example", name: "Ravi", level: 1 });

  const found = await hana.call("accounts.list", { search: "rao home", cursor: null });
  expect(found.items).toMatchObject([{ id: accountId, name: "Asha Rao" }]);
  expect(await hana.call("accounts.open", { id: accountId })).toMatchObject({
    email: "asha@home.example",
    values: { level: 3 },
  });
  await expect(emil.call("accounts.list", { search: null, cursor: null })).rejects.toMatchObject({
    code: "not_allowed",
  });

  const course = { collection: "courses", id: "yoga" };
  const { revision } = await olga.call("content.save_draft", {
    ...course,
    language: "en",
    values: { title: "Yoga" },
    seo: null,
    revision: null,
  });
  await olga.call("content.publish", { ...course, languages: ["en"], revision });
  const gift = { accountId, opens: { courses: "yoga" } };
  await expect(hana.call("access.give", { ...gift, until: null })).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await olga.call("entries.find", { collection: "courses", search: "yo" })).toEqual([
    { id: "yoga", title: "Yoga" },
  ]);
  await olga.call("access.give", { ...gift, until: null });
  expect(await hana.call("access.list", { accountId })).toMatchObject([
    { collection: "courses", opens: "yoga", because: "gift", until: null },
  ]);
  await olga.call("access.end", gift);
  expect(await hana.call("access.list", { accountId })).toEqual([]);

  // A record of a person that staff add belongs to them, and goes with them.
  await hana.call("records.create", {
    collection: "lessons",
    id: "first",
    values: { topic: "Breathing", accountId },
  });
  await hana.call("accounts.delete", { id: accountId });
  const { record } = await hana.call("records.open", { collection: "lessons", id: "first" });
  expect(record.deletedAt).not.toBeNull();
  expect((await hana.call("accounts.list", { search: null, cursor: null })).items).toHaveLength(1);
});

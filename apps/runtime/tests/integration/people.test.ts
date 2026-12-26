import type { StaffRights } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const studio = siteOf({
  roles: {
    desk: { label: "Front desk", can: ["people.read", "lessons.edit"] },
    helper: { label: "Helper", can: ["people.edit"] },
  },
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    fields: {
      level: { kind: "number", private: true, optional: true },
      role: {
        kind: "select",
        options: ["Member", "Leader"],
        default: "Member",
        changeNeeds: "staff.edit",
      },
    },
  },
  collections: {
    courses: { made: "content", fields: { title: { kind: "text" } } },
    lessons: { made: "records", owned: true, fields: { topic: { kind: "text" } } },
  },
});

/** The site's own code makes an account, as an import would. */
async function addPerson(person: { email: string; name: string; level: number }) {
  const answer = await askAsSite("accounts.add", { person, invite: false }, null);
  return (await answer.json<{ ok: { id: string } }>()).ok.id;
}

async function askAsSite(call: string, input: Json, pressedBy: StaffRights | null) {
  const message = {
    actor: "business",
    call,
    input,
    visitor: null,
    extension: null,
    run: null,
    pressedBy,
  };
  return exports
    .default({ props: { door: "site", release: 1 } })
    .fetch(new Request("https://runtime/call", { method: "POST", body: JSON.stringify(message) }));
}

it("shows people to the front desk, and leaves changing them to those who may", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hana = await openAsColleague(olga, "Hana", "desk");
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
  await expect(hana.call("accounts.delete", { id: accountId })).rejects.toMatchObject({
    code: "not_allowed",
  });
  await olga.call("accounts.delete", { id: accountId });
  const { record } = await hana.call("records.open", { collection: "lessons", id: "first" });
  expect(record.deletedAt).not.toBeNull();
  expect((await hana.call("accounts.list", { search: null, cursor: null })).items).toHaveLength(1);
});

it("lets only the staff that a field names change it, also through a button of the site", async () => {
  await openSite(studio);
  const olga = await openAsOwner("Olga");
  const hana = await openAsColleague(olga, "Hana", "helper");
  const id = await addPerson({ email: "asha@home.example", name: "Asha Rao", level: 3 });
  const change = async (staff: typeof olga, values: Record<string, Json>) => {
    const { version } = await staff.call("accounts.open", { id });
    return staff.call("accounts.change", { id, version, values });
  };

  const refused = { code: "not_allowed", message: expect.stringContaining('"Role"') };
  await expect(change(hana, { role: "Leader" })).rejects.toMatchObject(refused);
  const person = { email: "hana@home.example", role: "Leader" };
  await expect(hana.call("accounts.create", { person, invite: false })).rejects.toMatchObject(
    refused,
  );
  const helper = {
    permissions: ["people.edit"],
    hasAuthenticator: false,
    passedSecondStep: false,
  } as const;
  const answer = await askAsSite("accounts.update", { id, changes: { role: "Leader" } }, helper);
  expect(await answer.json()).toMatchObject({ refused });

  // What stays as it is holds nobody up.
  expect(await change(hana, { level: 4, role: "Member" })).toMatchObject({ values: { level: 4 } });
  expect(await change(olga, { role: "Leader" })).toMatchObject({ values: { role: "Leader" } });
  expect(await change(hana, { level: 5 })).toMatchObject({ values: { role: "Leader" } });
});

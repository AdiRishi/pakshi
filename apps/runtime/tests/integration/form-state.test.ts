import { expect, it } from "vitest";

import { onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("keeps a field of a form for staff, whatever a visitor sends", async () => {
  await openSite(
    siteOf({
      collections: {
        questions: {
          made: "form",
          fields: {
            message: { kind: "text" },
            answered: { kind: "boolean", visitor: "hidden", default: false },
          },
          todo: { answered: false },
        },
      },
    }),
  );
  const send = async (inputs: { [name: string]: string }) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(inputs)) body.set(name, value);
    body.set("pakshi.waited", "60000");
    const headers = { Accept: "application/json" };
    return (await onSite("/pakshi/forms/questions", { method: "POST", body, headers })).json();
  };
  const olga = await openAsOwner();
  const list = async (where: { answered?: boolean }) => {
    const { items } = await olga.call("records.list", {
      collection: "questions",
      show: "all",
      search: null,
      where,
      orderBy: [],
      limit: 10,
      cursor: null,
    });
    return items;
  };

  const form = await onSite("/pakshi/forms/questions");
  expect(await form.json()).toMatchObject({ inputs: { message: { required: true } } });
  expect(await send({ message: "Are there nuts in it?", answered: "true" })).toMatchObject({
    errors: { answered: expect.any(String) },
  });
  expect(await list({})).toEqual([]);

  expect(await send({ message: "Are there nuts in it?" })).toMatchObject({ sent: true });
  const [question] = await list({ answered: false });
  if (!question) throw new Error("The question isn't there.");
  const change = (values: { [name: string]: string | boolean }) =>
    olga.call("records.change", {
      collection: "questions",
      id: question.id,
      version: question.version,
      values,
    });
  await expect(change({ message: "No question" })).rejects.toMatchObject({ code: "invalid" });
  await change({ answered: true });
  expect(await list({ answered: true })).toMatchObject([{ isWaiting: false }]);
});
